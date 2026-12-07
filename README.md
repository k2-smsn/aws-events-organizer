# Org Events

[![CI](https://github.com/k2-smsn/aws-events-organizer/actions/workflows/ci.yml/badge.svg)](https://github.com/k2-smsn/aws-events-organizer/actions/workflows/ci.yml)

A student org events and membership manager on AWS: orgs with Directors and custom roles, memberships with fees, events with
ticket tiers and a capacity, PayMongo payments and refunds, QR tickets checked in at the door, and an activity log.

## Try the demo

Site: https://d208apv2vuevhk.cloudfront.net

Every account uses the password **Password123**. There is no sign-up: use one of these.

| Account | Who it is |
| --- | --- |
| admin@example.com | Global admin: creates orgs, picks Directors, deactivates orgs |
| director@example.com | Ben, Director of both demo orgs: members, roles, events, settings |
| officer@example.com | Carla, Events Officer of the Baguio Coding Guild: events and check-in |
| student@example.com | Dan, a member with a ticket for today's Open Lab |
| student2@example.com | Ella, a new student: apply, claim free tickets, pay for paid ones |

Paid tickets and membership fees use PayMongo in test mode: no real money moves.

The demo resets itself at 00:00 and 12:00 Philippine time, so anything you change is undone at the next reset. If someone
deletes a demo account, the whole demo resets within 15 minutes.
