// Every DynamoDB key of the single table is built here, so each key format is spelled in exactly one place.
// This file has no imports on purpose: any handler can use it without pulling Zod or the AWS SDK into its bundle.

// Two names or titles are "the same" if this gives the same text. Used by the uniqueness guard items.
export const normalizeName = (name: string): string => name.trim().replace(/\s+/g, " ").toLowerCase();

// Partition keys. Query calls use these directly.
export const userPk = (userId: string) => `USER#${userId}`;
export const orgPk = (orgId: string) => `ORG#${orgId}`;

// Sort-key prefixes for begins_with conditions inside an org partition or the GSI1 "a student's orgs" list.
export const MEMBER_PREFIX = "MEMBER#";
export const ROLE_PREFIX = "ROLE#";

// Full item keys, PK and SK.
export const userProfileKey = (userId: string) => ({ PK: userPk(userId), SK: "PROFILE" });

// A student's inbox notes live in the student's own partition (SK NOTIF#<id>). The id starts with the creation time, so a
// backwards query returns the newest first. They carry no GSI keys, so no index lists them.
export const NOTIFICATION_PREFIX = "NOTIF#";
export const notificationKey = (userId: string, id: string) => ({ PK: userPk(userId), SK: `${NOTIFICATION_PREFIX}${id}` });
export const orgMetaKey = (orgId: string) => ({ PK: orgPk(orgId), SK: "META" });
export const memberKey = (orgId: string, userId: string) => ({ PK: orgPk(orgId), SK: `${MEMBER_PREFIX}${userId}` });
export const roleKey = (orgId: string, roleId: string) => ({ PK: orgPk(orgId), SK: `${ROLE_PREFIX}${roleId}` });

// Guard items exist only to enforce uniqueness (one role title per org, one org name overall).
export const titleKey = (orgId: string, title: string) => ({
  PK: orgPk(orgId),
  SK: `ROLETITLE#${normalizeName(title)}`,
});
export const orgNameKey = (name: string) => ({ PK: `ORGNAME#${normalizeName(name)}`, SK: "GUARD" });

// The GSI2 partition that lists every org. GSI2SK is the lowercase name, so the list comes back alphabetical.
export const ORGS_PK = "ORGS";

// GSI1 attributes of a membership item: they list "a student's orgs" (USER#id / MEMBER#orgId).
export const memberGsi1 = (userId: string, orgId: string) => ({
  GSI1PK: userPk(userId),
  GSI1SK: `${MEMBER_PREFIX}${orgId}`,
});

// An event's partition holds the event itself (META), its ticket tiers (TIER#id) and, its tickets.
export const eventPk = (eventId: string) => `EVENT#${eventId}`;
export const TIER_PREFIX = "TIER#";

export const eventMetaKey = (eventId: string) => ({ PK: eventPk(eventId), SK: "META" });
export const tierKey = (eventId: string, tierId: string) => ({ PK: eventPk(eventId), SK: `${TIER_PREFIX}${tierId}` });

// GSI1 attributes of an event: they list "an org's events" by start time (ORG#id / EVENT#startsAt).
// startsAt is an ISO UTC string, so text order is time order.
export const eventGsi1 = (orgId: string, startsAt: string) => ({
  GSI1PK: orgPk(orgId),
  GSI1SK: `EVENT#${startsAt}`,
});

// GSI2 attributes of an event: they list ALL published events by start time (EVENTS / startsAt).
// Only published events carry these, so drafts never show up in the public list.
export const eventGsi2 = (startsAt: string) => ({ GSI2PK: "EVENTS", GSI2SK: startsAt });

// Tickets live in the event's partition too (SK TICKET#userId).
// unpublish and delete look for any ticket item with it.
export const TICKET_PREFIX = "TICKET#";

// GSI1 sort key of an event, for range queries such as events from now on. The same format eventGsi1 builds, and a test
// keeps the two the same.
export const eventGsi1Sk = (startsAt: string) => `EVENT#${startsAt}`;

// Held, unpaid tickets are listed per event in the sparse GSI3, HOLD#eventId / hold expiry as an ISO string.
// The expired holds of an event are a query of holdPk(eventId) with GSI3SK before now.
export const holdPk = (eventId: string) => `HOLD#${eventId}`;
export const holdGsi3 = (eventId: string, expiresAt: string) => ({ GSI3PK: holdPk(eventId), GSI3SK: expiresAt });

// An org whose membership term has an end date carries these sparse GSI3 attributes on its META item, TERMENDS / the term
// end as an ISO string. update-org sets them with the date and removes them when the date is cleared. The hourly expiry
// sweeper removes them once it has sent the membership ended notes of that term. So one query, GSI3SK up to now, finds the
// orgs whose term has just ended. The HOLD# partitions of GSI3 are separate from this one.
export const TERM_ENDS_PK = "TERMENDS";
export const termEndGsi3 = (endsAt: string) => ({ GSI3PK: TERM_ENDS_PK, GSI3SK: endsAt });


// A ticket: EVENT#eventId / TICKET#userId (one per student per event). GSI1 lists a student's tickets by event END:
// USER#userId / TICKET#endsAt, so a ticket stays upcoming while its event runs. A published event's times never change.
export const ticketKey = (eventId: string, userId: string) => ({ PK: eventPk(eventId), SK: `${TICKET_PREFIX}${userId}` });
export const ticketGsi1 = (userId: string, endsAt: string) => ({ GSI1PK: userPk(userId), GSI1SK: `${TICKET_PREFIX}${endsAt}` });

// Guard item written when the stream Lambda releases a hold that TTL deleted. It names ONE hold, by event, student AND the
// hold's expiry, so a later purchase by the same student is a different hold, and it makes the release run once even if
// the stream delivers the record twice. Its own ttl removes it after a few days.
export const releasedGuardKey = (eventId: string, userId: string, holdExpiresAt: string) => ({
  PK: `RELEASED#${eventId}#${userId}#${holdExpiresAt}`,
  SK: "GUARD",
});

// A recall's job item. Written in the SAME transaction as the recall, it is both the signal that wakes the ticket
// processor, because its insertion appears in the table stream, and the record of the processing, pending until done.
export const RECALL_PREFIX = "RECALL#";
export const recallJobKey = (eventId: string) => ({ PK: `${RECALL_PREFIX}${eventId}`, SK: "JOB" });

// An org's activity log, ORGLOG#orgId / <ISO time>-<8 hex>, newest last in text order. Its OWN partition, not ORG#id,
// because list-members reads the org's whole partition and the log is kept forever. No GSI keys, no status, no TTL.
export const orgLogPk = (orgId: string) => `ORGLOG#${orgId}`;
export const orgLogKey = (orgId: string, id: string) => ({ PK: orgLogPk(orgId), SK: id });

// An org's money ledger, ORGMONEY#orgId / LINE#<ISO time>-<8 hex> for each peso that came in or went back out, and
// ORGMONEY#orgId / TOTALS for the running sums. Its own partition, because list-members reads ORG#id whole. No GSI keys,
// no status, so the stream readers never see it, and no TTL.
export const orgMoneyPk = (orgId: string) => `ORGMONEY#${orgId}`;
export const MONEY_LINE_PREFIX = "LINE#";
export const moneyLineKey = (orgId: string, id: string) => ({ PK: orgMoneyPk(orgId), SK: `${MONEY_LINE_PREFIX}${id}` });
export const moneyTotalsKey = (orgId: string) => ({ PK: orgMoneyPk(orgId), SK: "TOTALS" });

// A payment: PAYMENT#paymentId / META. paymentId is also the reference_number sent to PayMongo, so a webhook can find
// its payment (and through it the ticket) from that one value. The student's ticket points back to it (ticket.paymentId).
export const PAYMENT_PREFIX = "PAYMENT#";
export const paymentKey = (paymentId: string) => ({ PK: `${PAYMENT_PREFIX}${paymentId}`, SK: "META" });

// A student's payment starts on one Philippine day (lib/payment-limit.ts): USER#userId / PAYLIMIT#EVENT#id#YYYY-MM-DD or
// PAYLIMIT#ORG#id#YYYY-MM-DD. In the user partition next to PROFILE and NOTIF#; every query there uses a prefix.
export const paymentLimitKey = (userId: string, scope: string, day: string) => ({ PK: userPk(userId), SK: `PAYLIMIT#${scope}#${day}` });

// Sparse GSI1 attributes: only a payment that is waiting for a refund carries them, so this partition lists exactly those
// (oldest first). The 2-minute sweeper (enqueue-refunds) reads it.
export const NEEDS_REFUND_PK = "PAYMENTS#needs_refund";
export const needsRefundGsi1 = (since: string, paymentId: string) => ({ GSI1PK: NEEDS_REFUND_PK, GSI1SK: `${since}#${paymentId}` });

// The same for a payment the refund worker has CLAIMED, listed by claim time, so the sweeper finds a claim whose try failed
// or whose worker died and puts it on the queue again. A refunded or refund_failed payment carries no GSI1 keys.
export const REFUNDING_PK = "PAYMENTS#refunding";
export const refundingGsi1 = (claimedAt: string, paymentId: string) => ({ GSI1PK: REFUNDING_PK, GSI1SK: `${claimedAt}#${paymentId}` });

// GSI2 attributes of a payment that knows PayMongo's payment id, pay_xxx. PayMongo's refund updates name the payment only
// by that id, so this lets the webhook find the payment from it. GSI2 also lists published events, and the PAYID# partition
// is separate from theirs.
export const PAYID_PREFIX = "PAYID#";
export const payIdGsi2 = (paymongoPaymentId: string) => ({ GSI2PK: `${PAYID_PREFIX}${paymongoPaymentId}`, GSI2SK: "PAYMENT" });

// GSI3 attributes of a payment whose money ARRIVED, MYPAY#userId / <time the money arrived>#paymentId, so a backwards query
// lists a student's payments newest first. Set by the paid webhook, also on a payment that arrived but had to be refunded
// at once, and never on a checkout that was opened and not paid. Older payments made before this index existed have none.
// GSI3 also holds the HOLD# and TERMENDS partitions, and this one is separate from theirs.
export const myPaymentsPk = (userId: string) => `MYPAY#${userId}`;
export const myPaymentGsi3 = (userId: string, at: string, paymentId: string) => ({ GSI3PK: myPaymentsPk(userId), GSI3SK: `${at}#${paymentId}` });

// The demo reset's lock. While it exists and has not run out, a second reset or guard run waits for the next turn. The wipe
// skips this one item. No status, no GSI keys.
export const demoLockKey = () => ({ PK: "DEMO#LOCK", SK: "LOCK" });
