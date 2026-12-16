# Org Events

[![CI](https://github.com/k2-smsn/aws-events-organizer/actions/workflows/ci.yml/badge.svg)](https://github.com/k2-smsn/aws-events-organizer/actions/workflows/ci.yml)
![AWS](https://img.shields.io/badge/AWS-serverless-FF9900?logo=amazonwebservices&logoColor=white)
![Terraform](https://img.shields.io/badge/IaC-Terraform-7B42BC?logo=terraform&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![Node.js](https://img.shields.io/badge/Node.js-24-5FA04E?logo=nodedotjs&logoColor=white)

**A serverless events and membership manager for student organizations, built on AWS.**

Orgs have a Director and custom officer roles. Students apply for membership (with an optional fee), claim or buy
entry tickets from tiers with a fixed capacity, and show a signed QR code at the door. Payments and refunds run
through PayMongo, and every officer change lands in an activity log.

### [Open the live demo &rarr;](https://d208apv2vuevhk.cloudfront.net)

## Highlights

- **Race-safe capacity.** Ticket counters change only through conditional writes, so two students can never get the
  last ticket. Verified live with five simultaneous claims for two tickets.
- **Transactional side effects.** Inbox notes, activity log entries and money ledger lines are written inside the
  same DynamoDB transaction as the change itself: never lost, never phantom.
- **Refunds that survive failure.** Queued with a dead-letter queue, claimed before sending, checked against PayMongo
  first so a retry never refunds twice, and retried automatically when stuck.
- **Least privilege by default.** 57 Lambdas, one per route or job, each with its own narrow IAM role.
- **A cost kill switch.** A traffic flood or a USD 10.00 monthly budget throttles the API to zero and disables both
  CloudFront distributions, then emails the owner.
- **Tested at every layer.** 1,000+ API unit tests, 260+ web unit tests, 55 Playwright end-to-end tests, and CI on
  every push.

## Contents

- [Try the demo](#try-the-demo)
- [Features](#features)
- [Tech stack](#tech-stack)
- [Architecture](#architecture)
- [How a paid ticket works](#how-a-paid-ticket-works)
- [Design decisions](#design-decisions)
- [Security](#security)
- [Testing](#testing)
- [Monitoring](#monitoring)
- [Cost controls](#cost-controls)
- [Known limitations](#known-limitations)
- [Project structure](#project-structure)
- [Getting started](#getting-started)

## Try the demo

Every account uses the password **Password123**. There is no public sign-up: pick one of these.

| Account | Who it is |
| --- | --- |
| `admin@example.com` | Global admin: creates orgs, picks Directors, deactivates orgs |
| `director@example.com` | Ben, Director of both demo orgs: members, roles, events, settings |
| `officer@example.com` | Carla, Events Officer of the Baguio Coding Guild: events and check-in |
| `student@example.com` | Dan, a member with a ticket for today's Open Lab |
| `student2@example.com` | Ella, a new student whose membership application is waiting for Ben |

**A five-minute walkthrough**

1. **Ella** opens an event, claims a free ticket or buys a paid one, and finds it under My tickets.
2. **Ben** opens the Baguio Coding Guild, approves Ella's application, and checks the Activity and Money tabs.
3. **Carla** creates a draft event with ticket tiers and a cover image, then publishes it.
4. **Dan** opens My tickets to show his QR code; **Carla** scans it from the Scan page. A second scan is refused.

> [!NOTE]
> Payments use PayMongo in **test mode**: no real money moves. On the checkout page, pay by card with
> `4343 4343 4343 4345`, any future expiry date and any 3-digit CVC. Ella can then cancel the paid ticket from My
> tickets while the event's refund policy allows it, and the refund is sent automatically.

The demo resets itself at 00:00 and 12:00 Philippine time, so every change is undone at the next reset. If a demo
account goes missing, the whole demo resets within 15 minutes.

## Features

| Area | What it does |
| --- | --- |
| Orgs and roles | One Director per org; custom roles built from seven permissions (review members, view the dashboard, edit settings, manage events, check in, recall events, read logs) |
| Memberships | Apply, approve or reject, remove; membership terms with an optional fee; a "membership ended" notice when a term runs out; members refund their own fee within 28 days |
| Events and tickets | Ticket tiers with a capacity, public or members-only visibility, free claims, paid tickets held for 15 minutes during checkout, cancellation, recall of a whole event with automatic refunds |
| Payments | PayMongo hosted checkout (card, GCash, Maya, GrabPay), a signed webhook, full refunds through a queue, a payment history, at most 2 payment starts per student per event per day |
| Check-in | Signed QR tickets, a full-screen QR that keeps the screen awake, and a camera scan page for officers; each ticket works once |
| Officer tools | Attendance dashboard with the ticket-holder list, an activity log of every officer change, a money ledger of what the org earned and refunded |
| Inbox | In-app notifications for ticket, refund and membership changes, plus a reminder 24 hours before an event |
| Images | Org logos and event covers uploaded straight from the browser to S3 and checked by content |
| Accounts | Self-service account deletion, refused while money is still owed either way |
| Experience | Light and dark mode, a bottom tab bar on phones, share links, add to Google Calendar or download an `.ics` file |

## Tech stack

| Layer | Technology |
| --- | --- |
| Frontend | React 19, TypeScript, Vite, Tailwind CSS, React Router, TanStack Query |
| Auth | Amazon Cognito (SRP sign-in) via Amplify Auth, API Gateway JWT authorizer |
| API | API Gateway HTTP API, AWS Lambda (Node.js 24, bundled with esbuild), AWS SDK v3 |
| Data | DynamoDB single-table design (3 GSIs, TTL, stream) |
| Files | S3 with CloudFront (origin access control) for the app and for media |
| Async work | SQS with a dead-letter queue, EventBridge Scheduler, DynamoDB Streams |
| Payments | PayMongo (checkout sessions, webhooks, refunds) |
| Operations | CloudWatch alarms and metric filters, SNS, AWS Budgets, SSM Parameter Store |
| Infrastructure | Terraform (a reusable Lambda module, one file per Lambda) |
| Testing and CI | Vitest, Playwright, GitHub Actions |

## Architecture

- **Frontend**: a React single-page app on S3 behind CloudFront. The same distribution serves the API under `/api`,
  so the browser never makes a cross-site call or a CORS preflight. Images live in a separate private bucket with its
  own CloudFront distribution, so the app bucket never accepts uploads.
- **Auth**: Cognito with SRP sign-in, so the password is never sent. API Gateway checks the access token before any
  Lambda runs; each Lambda then checks the caller's org permissions against the database.
- **API**: one small Lambda per route, each with its own IAM role that allows only the table actions and resources it
  uses.
- **Data**: one DynamoDB table with three global secondary indexes, TTL for expiring items, and a stream.
- **Background work**: exactly two stream readers (event recalls and expired payment holds). All other asynchronous
  work runs on EventBridge Scheduler: refunds go through an SQS queue with a dead-letter queue; reminders and
  membership notices are hourly sweeps.
- **Cost safety**: the API is throttled to 5 requests a second, and a switch shuts the stack down on a traffic flood
  or when the monthly budget is reached (see [Cost controls](#cost-controls)).
- **Infrastructure**: everything is defined in Terraform. Region: ap-southeast-2 (Sydney).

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
  extra items in the transaction that makes the change. They exist exactly when the change happened, with no
  separate job to keep them in sync.
- **Capacity enforced by the database.** Tier counters change through conditional writes, so the last ticket goes to
  exactly one student however many Lambdas run at once (see [Testing](#testing)).
- **Two stream readers, no more.** New asynchronous work uses SQS or a scheduled sweeper instead of another stream
  reader, which keeps the stream's behaviour easy to reason about.
- **Idempotent refunds.** A refund is claimed before it is sent, and the worker first asks PayMongo whether a refund
  already exists. Claims stuck for 10 minutes are retried; after 10 failed attempts the payment is flagged for a
  person.
- **Direct browser uploads.** The API hands out a short-lived, size-limited S3 POST form; the browser uploads the
  file straight to S3, and a second call checks the image by content before publishing it.
- **No email.** Notifications are in-app only (the inbox polls every 2 minutes while the tab is visible). This keeps
  the project inside the AWS Free plan without a verified sending domain.
- **No public sign-up.** The demo has fixed accounts and resets itself, so visitors can try every role without
  leaving data behind.

## Security

- **Authentication**: Cognito SRP, so the password never leaves the browser. Only SRP, refresh tokens and the
  admin flow (which needs AWS credentials) are enabled. Access tokens last 5 minutes, and a pre token generation
  trigger removes the self-service scope from them, so a user cannot delete their account, change the password or
  sign everyone out straight through Cognito, around the API's rules.
- **Authorization**: API Gateway rejects a missing or invalid token before any code runs; every Lambda then checks
  the caller's role and permissions in the org it acts on.
- **Browser protections**: a strict Content-Security-Policy (scripts only from the site, calls only to the site,
  Cognito and the upload bucket), no framing by other sites, Cross-Origin-Opener-Policy, the camera allowed for this
  site only, and no CORS on the API at all. API answers are never cached (`no-store`).
- **HTTPS only**: the site and media redirect to HTTPS, the API path accepts nothing else, and both S3 buckets refuse
  any request not made over HTTPS, even a signed one. The browser only leaves for an `https://` payment page.
- **Frontend build**: the scripts the site ships carry only the public Cognito pool and app client ids, which the
  browser needs to sign in. A live test fails if the API Gateway address ever appears in them.
- **Input**: every request body is checked against a schema with lengths and ranges, text may not hold control
  characters, ids in a path are refused unless they look like real ids, and the forms carry the same limits.
- **Least privilege**: each Lambda's IAM policy names the exact actions, table indexes, queues and parameters it uses.
- **Secrets**: PayMongo keys, the QR signing key and the demo password are SSM SecureString parameters, created by
  hand. They are never in Terraform, the repository or the logs.
- **Webhooks and tickets**: PayMongo webhooks are signature-checked; QR tickets are signed, so a forged code is
  refused at the door.
- **Uploads**: the upload form allows one exact key, one content type and at most 2 MiB for 5 minutes; the image is
  then checked by its bytes, not its name.
- **CI**: GitHub Actions runs with read-only repository access and no AWS credentials.

## Testing

| Layer | What runs |
| --- | --- |
| API | 1,000+ Vitest unit tests: rules, DynamoDB expression builders, and handlers with a mocked client |
| Web app | 260+ Vitest tests for the pure UI rules |
| End to end | 55 Playwright tests that sign in as the demo accounts, against the dev server or the live site; a throwaway student applies, is approved, gets a ticket, is checked in by an officer and deletes her own account, while officers create, publish and recall an event |
| CI | GitHub Actions on every push: typecheck, tests and build for both apps, plus `terraform fmt` and `validate` |
| Concurrency | `scripts/race-last-ticket.ps1`: five students claim the last two tickets at the same moment against the live API |

The race script creates a published event with one free tier of capacity 2, signs in five throwaway students and
sends their five claims at once. The first live run returned exactly two tickets and three refusals, with the claims
handled by five Lambda instances in parallel. The script removes everything it created.

## Monitoring

Four CloudWatch alarms email the owner when they turn red:

| Alarm | What it catches |
| --- | --- |
| `cost-switch-failing` | The cost switch failed 3 minutes in a row, so a traffic flood would go unchecked |
| `recall-failed` | An event recall failed part-way, so some tickets may not be cancelled or refunded |
| `refund-stuck` | A refund gave up, a message reached the dead-letter queue, or the refund sweeper failed |
| `webhook-error` | The PayMongo webhook logged an error, so a payment may not have been recorded |

Event reminders, membership notices and the hold cleaner have no alarm on purpose: no money moves there, and a missed
run is caught up by the next one. The demo reset only matters for the demo.

## Cost controls

The project runs on the AWS Free plan, with three safeguards:

- **Throttling**: the API stage allows 5 requests per second (burst 20), shared by all users.
- **Flood switch**: the `cost-switch` Lambda checks both CloudFront distributions every minute. If any minute exceeds
  500 MB downloaded, it throttles the API to zero, disables both distributions and emails the owner.
- **Budget**: an AWS Budget of USD 10.00 a month emails at USD 5.00 and triggers the same switch at USD 10.00.

The stack is turned back on deliberately with `terraform apply`.

## Known limitations

- A refund that fails 10 times needs a person to retry it.
- A failed recall does not retry itself; the alarm tells a person to rerun it.
- An alarm sends one email when it turns red, not a reminder while it stays red.
- Check-in needs a connection; there is no offline mode at the door.
- A QR code is static: it works until its first scan.
- Notifications are in-app only (no email or push).
- The API Gateway default address still answers, so CloudFront is not the only way in. A direct call gets nothing
  extra: every route except the webhook needs a valid Cognito token, the webhook needs a valid PayMongo signature, the
  same throttle and cost switch apply, and there is no CORS. Closing it needs a custom domain or a secret header
  checked by a Lambda authorizer, both left out for a USD 10 a month demo.

## Project structure

```
apps/web/              React SPA
  src/lib/             Pure UI rules, one test file each
  src/hooks/           React hooks
  src/components/ui/   Design-system kit
  e2e/                 Playwright end-to-end tests
services/api/          Lambda handlers (TypeScript, bundled with esbuild)
  src/handlers/        One file per Lambda
  src/lib/<area>/      Shared code by area: core, account, orgs, membership, events, tickets,
                       payments, notifications, images, ops (all DynamoDB keys in core/keys.ts)
  tests/               Vitest tests: lib/<area> mirrors src/lib, handlers/ calls the handlers
infra/modules/lambda/  Terraform module: one Lambda with its role, policy, logs and API routes
infra/envs/dev/        Terraform: one <area>_<name>.tf per Lambda, plus core_*.tf for table, API, auth, web
scripts/               PowerShell: web deploy, manual demo reset, last-ticket race
.github/workflows/     CI checks
```

## Getting started

**Requirements:** Node.js 24. Deploying also needs Terraform, the AWS CLI, an AWS account and a PayMongo account in
test mode.

### Build and test

```sh
# API: typecheck, unit tests, bundle every handler into dist/
cd services/api
npm ci
npm run typecheck
npm test
npm run build

# Web app: typecheck, unit tests and production build
cd apps/web
npm ci
npm run typecheck
npm test
npm run build
```

### Run against a deployed stack

The web app and the Playwright tests need a deployed stack: the app reads the Cognito and API ids from `VITE_*`
environment variables, and the tests read them from `terraform output`.

```sh
cd apps/web
npm run dev        # local dev server
npm run e2e        # Playwright against a fresh dev server
npm run e2e:live   # Playwright against the deployed site
```

### Deploy your own copy

1. Build the API (`npm run build` in `services/api`).
2. In `infra/envs/dev`, set `alert_email` in a `terraform.tfvars` file, then run `terraform init`, `terraform plan`
   and `terraform apply`.
3. Store the secrets (PayMongo keys, the QR signing key, the demo password) as SSM SecureString parameters by hand.
   They never belong in Terraform or in this repository.
4. Build and upload the web app with `scripts/deploy-web.ps1`.

Terraform state is kept locally.
