# Org Events

[![CI](https://github.com/k2-smsn/aws-events-organizer/actions/workflows/ci.yml/badge.svg)](https://github.com/k2-smsn/aws-events-organizer/actions/workflows/ci.yml)

A student org events and membership manager built on AWS serverless services. Orgs have a Director and custom officer
roles; students apply for membership (with an optional fee), claim or buy event tickets from tiers with a fixed capacity,
and show a signed QR code at the door. Payments and refunds run through PayMongo, and every officer change is written to
an activity log.

**Live demo:** https://d208apv2vuevhk.cloudfront.net

## Contents

- [Try the demo](#try-the-demo)
- [Features](#features)
- [Architecture](#architecture)
- [How a paid ticket works](#how-a-paid-ticket-works)
- [Design decisions](#design-decisions)
- [Testing](#testing)
- [Monitoring](#monitoring)
- [Cost controls](#cost-controls)
- [Known limitations](#known-limitations)
- [Project structure](#project-structure)
- [Local development](#local-development)

## Try the demo

Every account uses the password **Password123**. There is no public sign-up: use one of these.

| Account | Who it is |
| --- | --- |
| admin@example.com | Global admin: creates orgs, picks Directors, deactivates orgs |
| director@example.com | Ben, Director of both demo orgs: members, roles, events, settings |
| officer@example.com | Carla, Events Officer of the Baguio Coding Guild: events and check-in |
| student@example.com | Dan, a member with a ticket for today's Open Lab |
| student2@example.com | Ella, a new student whose membership application is waiting for Ben |

Suggested walkthrough:

1. **Ella** opens an event, claims a free ticket or buys a paid one, and finds it under My tickets.
2. **Ben** opens the Baguio Coding Guild, approves Ella's application, and checks the Activity and Money tabs.
3. **Carla** creates a draft event with ticket tiers and a cover image, then publishes it.
4. **Dan** opens My tickets to show his QR code; **Carla** scans it from the Scan page (a second scan is refused).

Payments use PayMongo in **test mode**: no real money moves. On the PayMongo checkout page, pay by card with
`4343 4343 4343 4345`, any future expiry date and any 3-digit CVC. Ella can then cancel the paid ticket from My
tickets while the event's refund policy allows it, and the refund is sent automatically.

The demo resets itself at 00:00 and 12:00 Philippine time, so every change is undone at the next reset. If a demo
account goes missing, the whole demo resets within 15 minutes.

## Features

- **Orgs and roles**: one Director per org, custom roles built from seven permissions (review members, view the
  dashboard, edit settings, manage events, check in, recall events, read logs).
- **Memberships**: apply, approve or reject, remove; optional fees per membership term; a "membership ended" notice
  when a term runs out; members refund their own fee within 28 days.
- **Events and tickets**: ticket tiers with a capacity, public or members-only visibility, free claims, paid tickets
  held for 15 minutes during checkout, cancellation, and recall of a whole event with automatic refunds.
- **Payments**: PayMongo hosted checkout (card, GCash, Maya, GrabPay), a signed webhook, full refunds through a queue,
  a payment history, and a limit of 2 payment starts per student per event per day.
- **Check-in**: signed QR tickets and a camera scan page for officers; each ticket can be used once.
- **Officer tools**: attendance dashboard with the ticket-holder list, an activity log of every officer change, and a
  money ledger of what the org earned and refunded.
- **Inbox**: in-app notifications for ticket, refund and membership changes, plus a reminder 24 hours before an event.
- **Images**: org logos and event covers uploaded straight from the browser to S3 and checked by content.
- **Accounts**: self-service account deletion, with refusals when money is still owed either way.
- **Light and dark mode**, responsive layout with a bottom tab bar on phones.

## Architecture

### Requests

The browser talks to four things: the web app, the image CDN, Cognito for sign-in, and the API.

```mermaid
flowchart TB
  browser(["Browser: the React app"])

  subgraph aws["AWS, ap-southeast-2"]
    web["CloudFront + S3<br/>the web app"]
    media["CloudFront + S3<br/>logos and covers"]
    cognito["Cognito<br/>sign-in (SRP)"]
    api["API Gateway<br/>HTTP API, checks the JWT"]
    lambdas["Route Lambdas<br/>one per route, each with its own IAM role"]
    db[("DynamoDB<br/>one table, 3 indexes")]
    ssm["SSM Parameter Store<br/>secrets"]
  end

  paymongo["PayMongo<br/>checkout and refunds"]

  browser -->|loads the app| web
  browser -->|images, signed uploads| media
  browser -->|signs in| cognito
  browser -->|access token| api
  api --> lambdas
  lambdas --> db
  lambdas --> ssm
  lambdas -->|starts checkouts| paymongo
  paymongo -.->|signed webhook| api
```

### Background work

Work that should not make a student wait runs outside the request, and every piece writes back to the same table.

```mermaid
flowchart LR
  db[("DynamoDB<br/>table")]

  subgraph stream["Stream readers (exactly two)"]
    recall["process-recall<br/>cancels the tickets of a recalled event"]
    holds["release-expired-holds<br/>puts an expired hold back on sale"]
  end

  subgraph refunds["Refunds"]
    sweeper["enqueue-refunds<br/>every 2 minutes"]
    queue[["SQS queue<br/>+ dead-letter queue"]]
    refund["process-refund"]
  end

  subgraph jobs["Other scheduled jobs"]
    direction LR
    reminders["send-event-reminders, hourly"]
    ended["notify-expired-memberships, hourly"]
    reset["demo-reset, 00:00 and 12:00 PH time"]
  end

  paymongo["PayMongo"]

  db -->|item changes| recall
  db -->|TTL deletes| holds
  db -->|payments waiting<br/>for a refund| sweeper
  sweeper --> queue --> refund -->|sends the refund| paymongo
  jobs -->|reminders, notes,<br/>the demo data| db
```

### Cost safety and alarms

```mermaid
flowchart LR
  metrics["CloudFront traffic<br/>over 500 MB in a minute"]
  budget["AWS Budget<br/>USD 1.00 a month reached"]
  switch{{"cost-switch<br/>checks every minute"}}
  api["API Gateway<br/>throttled to 0"]
  cdn["Both CloudFront<br/>distributions disabled"]

  alarms["4 CloudWatch alarms<br/>switch, recall, refund, webhook"]
  topic["SNS topic"]
  owner(["Email to the owner"])

  metrics --> switch
  budget --> switch
  switch --> api
  switch --> cdn
  switch -->|first switch-off| topic
  alarms -->|turns red| topic
  topic --> owner
```

- **Frontend**: a React single-page app on S3 behind CloudFront. Images live in a separate private bucket with its own
  CloudFront distribution, so the app bucket never accepts uploads.
- **Auth**: Cognito with SRP sign-in, so the password is never sent. No public password flow is enabled; test scripts
  sign in with the admin flow, which needs AWS credentials. API Gateway checks the access token before any Lambda runs;
  each Lambda then checks the caller's org permissions against the database.
- **API**: one small Lambda per route (Node.js 24, bundled with esbuild), each with its own IAM role that allows only
  the table actions and resources it uses.
- **Data**: one DynamoDB table with three global secondary indexes, TTL for expiring items, and a stream.
- **Background work**: exactly two stream readers (event recalls and expired payment holds). All other asynchronous
  work runs on EventBridge Scheduler: refunds go through an SQS queue with a dead-letter queue; reminders and
  membership notices are hourly sweeps.
- **Cost safety**: the API is throttled to 5 requests a second. If CloudFront traffic spikes or the monthly budget is
  reached, a switch throttles the API to zero and disables both CloudFront distributions. Four alarms email the owner
  when recalls, refunds, the webhook or the switch itself fail.
- **Infrastructure**: everything is defined in Terraform (one file per Lambda). Region: ap-southeast-2 (Sydney).

## How a paid ticket works

```mermaid
sequenceDiagram
  actor Ana as Student
  participant App as Web app
  participant API as API (Lambdas)
  participant DB as DynamoDB
  participant PM as PayMongo

  Ana->>App: Buy a PHP 150.00 ticket
  App->>API: Start checkout
  API->>DB: One transaction: hold 1 ticket (15 min),<br/>create the payment, count the daily limit
  API->>PM: Create a checkout session
  API-->>App: Checkout URL
  App->>PM: Ana pays
  PM->>API: Webhook "payment paid" (signed)
  API->>DB: One transaction: confirm the ticket,<br/>mark the payment paid, inbox note, ledger line
  App->>API: My tickets
  API-->>App: Confirmed ticket with QR code
```

What happens in each case, for a student Ana buying a PHP 150.00 ticket:

- **She pays within 15 minutes.** The webhook finds her hold, confirms the ticket and writes her inbox note in the
  same transaction. She gets her ticket.
- **She pays after the hold ran out.** The ticket went back on sale when the hold expired, so the webhook marks the
  payment for a refund instead. The 2-minute sweeper queues it and the refund worker sends it to PayMongo. She gets
  a full PHP 150.00 refund automatically and a note in her inbox.
- **The last ticket is gone.** Holding a ticket is a conditional update on the tier's counter, so the database
  refuses the hold and she is never sent to PayMongo.
- **She tries a third payment for the same event that day.** The start-checkout transaction refuses it: at most 2
  payment starts per student per event per day.
- **The event is recalled after she paid.** The recall marks every paid ticket for a refund. She gets her
  PHP 150.00 back automatically and a note explaining why.

## Design decisions

- **Side effects in the same transaction.** The inbox note, the activity log entry and the money ledger line are
  extra items in the transaction that makes the change. They exist exactly when the change happened: no lost or
  phantom notifications, and no separate job to keep them in sync.
- **Capacity enforced by the database.** Tier counters are changed with conditional writes, so two students can never
  get the last ticket, however many Lambdas run at once (see [Testing](#testing)).
- **Two stream readers, no more.** New asynchronous work uses SQS or a scheduled sweeper instead of another stream
  reader, which keeps the stream's behaviour easy to reason about.
- **Refunds that survive failures.** A refund is claimed before it is sent, the worker first asks PayMongo whether a
  refund already exists (so a retry never refunds twice), and claims stuck for 10 minutes are retried. After 10
  failed attempts the payment is flagged for a person.
- **Least-privilege Lambdas.** One Lambda and one IAM role per route; transactions are granted only the item actions
  they contain.
- **Direct browser uploads.** The API hands out a short-lived, size-limited S3 POST form; the browser uploads the
  file straight to S3, and a second call checks the image by content before publishing it.
- **No email.** Notifications are in-app only (the inbox polls every 2 minutes while the tab is visible). This keeps
  the project inside the AWS Free plan without a verified sending domain.
- **No public sign-up.** The demo has fixed accounts and resets itself, so visitors can try every role without
  creating data that stays.

## Testing

| Layer | What runs |
| --- | --- |
| API | 1,000+ Vitest unit tests: rules, DynamoDB expression builders, handlers with a mocked client |
| Web app | 230+ Vitest tests for UI rules |
| End to end | 28 Playwright tests that sign in as the demo accounts against the dev server or the live site; a throwaway student claims, cancels and deletes her own account |
| CI | GitHub Actions on every push: typecheck, tests and build for both apps, plus `terraform fmt` and `validate` |
| Concurrency | `scripts/race-last-ticket.ps1`: five students claim the last two tickets at the same moment against the live API |

The race script creates a published event with one free tier of capacity 2, signs in five throwaway students and
sends their five claims at once. The first live run returned exactly two tickets and three refusals (PASS), with the
claims handled by five Lambda instances in parallel. The script removes everything it created.

CI has no AWS credentials: it cannot read or change the live stack. Terraform state is kept locally.

## Monitoring

Four CloudWatch alarms email the owner when they turn red:

| Alarm | What it catches |
| --- | --- |
| cost-switch-failing | The cost switch Lambda failed 3 minutes in a row, so a traffic flood would go unchecked |
| recall-failed | An event recall failed part-way, so some tickets may not be cancelled or refunded |
| refund-stuck | A refund gave up (10 failed attempts, or PayMongo does not know the payment), a message reached the dead-letter queue, or the refund sweeper failed |
| webhook-error | The PayMongo webhook logged an error, so a payment may not have been recorded |

Left out on purpose:

- **Event reminders, membership notices and the hold cleaner.** No money moves there, and a missed run is caught up by
  the next one (expired holds are also released lazily on the next read).
- **The demo reset.** It only matters for the demo.

Known gaps for production use:

- A failed recall does not retry itself; the alarm tells a person to rerun it.
- An alarm sends one email when it turns red, not a reminder while it stays red.

## Cost controls

The project runs on the AWS Free plan, with three safeguards:

- **Throttling**: the API stage allows 5 requests per second (burst 20), shared by all users.
- **Flood switch**: the `cost-switch` Lambda checks both CloudFront distributions every minute. If any minute exceeds
  500 MB downloaded, it throttles the API to zero, disables both distributions and emails the owner.
- **Budget**: an AWS Budget of USD 1.00 a month emails at USD 0.50 and triggers the same switch at USD 1.00.

The stack is turned back on deliberately with `terraform apply`.

## Known limitations

- A refund that fails 10 times needs a person to retry it.
- Check-in needs a connection; there is no offline mode at the door.
- A QR code is static: it works until its first scan.
- Notifications are in-app only (no email or push).

## Project structure

```
apps/web/            React SPA (Vite, React 19, TypeScript, Tailwind CSS, React Router, TanStack Query, Amplify Auth)
  src/lib/           Pure UI rules, one test file each
  src/hooks/         React hooks
  e2e/               Playwright end-to-end tests
services/api/        Lambda handlers (Node.js 24, TypeScript, esbuild)
  src/handlers/      One file per Lambda
  src/lib/<area>/    Shared code by area: core, account, orgs, membership, events, tickets, payments,
                     notifications, images, ops; all DynamoDB keys are built in core/keys.ts
  tests/             Vitest tests: lib/<area> mirrors src/lib, handlers/ calls the handlers
infra/modules/lambda Terraform module: one Lambda with its role, policy, logs and API routes
infra/envs/dev/      Terraform: one <area>_<name>.tf file per Lambda, plus core_ files for the table, API, auth and web
scripts/             PowerShell: web deploy, manual demo reset, last-ticket race
.github/workflows/ CI checks
```

## Local development

Requirements: Node.js 24. Deploying also needs Terraform, the AWS CLI and an AWS account.

```sh
# API: typecheck, unit tests, bundle every handler into dist/
cd services/api
npm ci
npm run typecheck
npm test
npm run build

# Web app: unit tests and production build
cd apps/web
npm ci
npm test
npm run build
```

Running the web app (`npm run dev`) or the Playwright tests needs a deployed stack: the app reads the Cognito and API
ids from `VITE_*` environment variables, and the tests read them from `terraform output`.

Deploying your own copy needs your own AWS account and a PayMongo account in test mode. Secrets (PayMongo keys, the
QR signing key, the demo password) are stored as SSM SecureString parameters by hand and are never in Terraform or
this repository. Terraform state is local.
