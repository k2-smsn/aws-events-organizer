import {
  AdminDeleteUserCommand,
  AdminGetUserCommand,
  AdminListGroupsForUserCommand,
  CognitoIdentityProviderClient,
} from "@aws-sdk/client-cognito-identity-provider";
import {
  BatchWriteCommand,
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  type QueryCommandInput,
} from "@aws-sdk/lib-dynamodb";
import {
  DEMO_ACCOUNT_REASON,
  isDemoAccount,
  memberDeleteItems,
  membershipRefusal,
  parseEmailParam,
  paymentRefusal,
  ticketDelete,
  ticketStep,
  tombstonePut,
  userIndexQuery,
  userPartitionQuery,
} from "../lib/account/account-deletion";
import { isDeletedProfile } from "../lib/account/account-guard";
import type { LogActor } from "../lib/orgs/activity-log";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { ddb, isConditionFailed, isTransactionCanceled, TABLE } from "../lib/core/db";
import { releaseHold } from "../lib/tickets/hold-release";
import { json } from "../lib/core/http";
import { eventMetaKey, MEMBER_PREFIX, memberKey, paymentKey, TICKET_PREFIX, ticketKey, userProfileKey } from "../lib/core/keys";
import { myPaymentsQuery } from "../lib/payments/my-payments";
import { readOrgName } from "../lib/orgs/org-name";
import { syncSoldOut } from "../lib/events/sold-out";
import { cancelFreeItems } from "../lib/tickets/ticket-cancel";
import { readUserName } from "../lib/account/user-name";

type Item = Record<string, unknown>;

// Created outside the handler so warm invocations reuse it.
const cognito = new CognitoIdentityProviderClient({});
const USER_POOL_ID = process.env.USER_POOL_ID as string; // set by Terraform

const CHANGED = "Something changed while deleting the account. Please try again.";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Who is deleted: the id used in every key, the Cognito username (for this pool, the sub; email is only the sign-in name) and,
// on the admin's route, the email it was found by.
type Target = { userId: string; username: string; isAdmin: boolean; email?: string };

const isNotFound = (err: unknown) => err instanceof Error && err.name === "UserNotFoundException";

// Every page of a query.
const readAll = async (make: (startKey?: Record<string, unknown>) => QueryCommandInput): Promise<Item[]> => {
  const items: Item[] = [];
  let startKey: Record<string, unknown> | undefined;
  do {
    const page = await ddb.send(new QueryCommand(make(startKey)));
    items.push(...((page.Items ?? []) as Item[]));
    startKey = page.LastEvaluatedKey;
  } while (startKey);
  return items;
};

const getItem = async (Key: Record<string, string>) => (await ddb.send(new GetCommand({ TableName: TABLE, Key, ConsistentRead: true }))).Item;

// The admin's route: the user behind an email, and whether they are an admin.
const findUser = async (email: string): Promise<Target | null> => {
  try {
    const user = await cognito.send(new AdminGetUserCommand({ UserPoolId: USER_POOL_ID, Username: email }));
    const userId = user.UserAttributes?.find((a) => a.Name === "sub")?.Value;
    if (!userId || !user.Username) throw new Error("Cognito user has no sub or username");
    const groups = await cognito.send(new AdminListGroupsForUserCommand({ UserPoolId: USER_POOL_ID, Username: user.Username }));
    return { userId, username: user.Username, email, isAdmin: (groups.Groups ?? []).some((g) => g.GroupName === "admin") };
  } catch (err) {
    if (isNotFound(err)) return null;
    throw err;
  }
};

// Deletes every key of the user's own partition except the profile (already a tombstone), 25 per call.
const deletePartition = async (userId: string): Promise<number> => {
  const keys = (await readAll((k) => userPartitionQuery(userId, k)))
    .filter((i) => i.SK !== "PROFILE")
    .map((i) => ({ PK: i.PK as string, SK: i.SK as string }));
  for (let start = 0; start < keys.length; start += 25) {
    let requests: unknown[] = keys.slice(start, start + 25).map((Key) => ({ DeleteRequest: { Key } }));
    for (let attempt = 1; requests.length > 0; attempt++) {
      if (attempt > 5) throw new Error("could not delete the user's items (unprocessed)");
      const res = await ddb.send(new BatchWriteCommand({ RequestItems: { [TABLE]: requests as never } }));
      requests = (res.UnprocessedItems?.[TABLE] ?? []) as unknown[];
      if (requests.length > 0) await sleep(50 * attempt);
    }
  }
  return keys.length;
};

// The deletion itself, the same for both routes. Every step can run again: a call that stopped halfway is finished by the next.
const deleteAccount = async (target: Target, actor: (profile: Item | undefined) => Promise<LogActor>) => {
  const { userId } = target;
  const now = new Date().toISOString();

  // 1. What the user has. The index lists are only a guide: each ticket and membership is read again from the table.
  const [profile, listed, payments] = await Promise.all([
    getItem(userProfileKey(userId)),
    readAll((k) => userIndexQuery(userId, k)),
    readAll((k) => myPaymentsQuery({ userId, limit: 100, ...(k && { startKey: k as Record<string, string> }) })),
  ]);
  const ticketRefs = listed.filter((i) => String(i.SK).startsWith(TICKET_PREFIX));
  const memberRefs = listed.filter((i) => String(i.SK).startsWith(MEMBER_PREFIX));

  const eventIds = [...new Set(ticketRefs.map((t) => t.eventId as string))];
  const [eventList, tickets, members] = await Promise.all([
    Promise.all(eventIds.map((id) => getItem(eventMetaKey(id)))),
    Promise.all(ticketRefs.map((t) => getItem(ticketKey(t.eventId as string, userId)))),
    Promise.all(memberRefs.map((m) => getItem(memberKey(m.orgId as string, userId)))),
  ]);
  const events = new Map(eventIds.map((id, i) => [id, eventList[i]]));
  const liveTickets = tickets.filter((t): t is Item => t !== undefined);
  const liveMembers = members.filter((m): m is Item => m !== undefined);

  // 2. Refusals: a shared demo account, money that can still move, or a Director.
  const reasons: string[] = [];
  if (isDemoAccount(target.email ?? profile?.email)) reasons.push(DEMO_ACCOUNT_REASON);
  const steps = liveTickets.map((ticket) => ({ ticket, step: ticketStep(ticket, events.get(ticket.eventId as string), now) }));
  for (const { step } of steps) if (step.action === "refuse") reasons.push(step.reason);
  for (const member of liveMembers) {
    const feeId = member.status === "approved" && typeof member.lastPaymentId === "string" ? member.lastPaymentId : undefined;
    const fee = feeId ? await getItem(paymentKey(feeId)) : undefined;
    const refusal = membershipRefusal(member, fee, now);
    // Only a refusal needs the org's name (best effort).
    if (refusal) reasons.push(refusal((await readOrgName(member.orgId as string)) ?? "an org"));
  }
  for (const payment of payments) {
    const reason = paymentRefusal(payment);
    if (reason) reasons.push(reason);
  }
  if (reasons.length > 0) return json(409, { error: reasons[0], reasons });

  // 3. The tombstone first: from now on the guard (lib/account-guard.ts) refuses new claims and applications.
  const logActor = await actor(isDeletedProfile(profile) ? undefined : profile);
  try {
    await ddb.send(new PutCommand(tombstonePut({ userId, by: logActor.id, now })));
  } catch (err) {
    if (!isConditionFailed(err)) throw err; // already a tombstone: a retry
  }

  // 4. Tickets, one at a time (each touches its own event's counters).
  const done = { ticketsReleased: 0, ticketsCancelled: 0, ticketsDeleted: 0, membershipsDeleted: 0, itemsDeleted: 0 };
  for (const { ticket, step } of steps) {
    const eventId = ticket.eventId as string;
    const tierId = ticket.tierId as string;
    if (step.action === "release") {
      const outcome = await releaseHold(eventId, { userId, tierId, holdExpiresAt: ticket.holdExpiresAt as string });
      if (outcome !== "released") return json(409, { error: CHANGED });
      done.ticketsReleased++;
    } else if (step.action === "cancel") {
      const ev = events.get(eventId)!;
      try {
        // Its "ticket cancelled" note is deleted with the rest of the partition below.
        await ddb.send(new TransactWriteCommand({ TransactItems: cancelFreeItems({ eventId, userId, tierId, eventTitle: ev.title as string, now }) }));
      } catch (err) {
        if (isTransactionCanceled(err)) return json(409, { error: CHANGED });
        throw err;
      }
      done.ticketsCancelled++;
      // The cancelled ticket itself goes too, like every other ticket of the account.
      await ddb.send(new DeleteCommand(ticketDelete({ eventId, userId, status: "cancelled" })));
      if (ev.soldOut === true) {
        try {
          await syncSoldOut(eventId);
        } catch (err) {
          console.error("syncSoldOut failed", err); // best effort, as in cancel-ticket
        }
      }
    } else {
      try {
        await ddb.send(new DeleteCommand(ticketDelete({ eventId, userId, status: ticket.status as string })));
      } catch (err) {
        if (isConditionFailed(err)) return json(409, { error: CHANGED });
        throw err;
      }
      done.ticketsDeleted++;
    }
  }

  // 5. Memberships, each with its org's log entry.
  for (const member of liveMembers) {
    try {
      await ddb.send(new TransactWriteCommand({ TransactItems: memberDeleteItems({ member, actor: logActor, now }) }));
    } catch (err) {
      if (isTransactionCanceled(err)) return json(409, { error: CHANGED });
      throw err;
    }
    done.membershipsDeleted++;
  }

  // 6. The rest of the user's partition (notes, payment-limit counters), then 7. the Cognito user, LAST: until here the user
  // can still sign in and try again.
  done.itemsDeleted = await deletePartition(userId);
  try {
    await cognito.send(new AdminDeleteUserCommand({ UserPoolId: USER_POOL_ID, Username: target.username }));
  } catch (err) {
    if (!isNotFound(err)) throw err; // already gone: a retry
  }
  return json(200, { userId, deleted: true, ...done });
};

// DELETE /me: the caller deletes their own account. DELETE /users/{email}: the admin deletes someone's. One Lambda, decided by
// the route key. An admin account is never deleted (the 12j reset rebuilds the admin persona).
export const handler = async (event: ApiEvent) => {
  const caller = getCaller(event);

  if (event.routeKey === "DELETE /me") {
    if (caller.groups.includes("admin")) return json(409, { error: "An admin account cannot be deleted" });
    // The access token's username claim; for this pool it is the sub (email is only the sign-in name).
    const claim = event.requestContext.authorizer.jwt.claims.username;
    const username = typeof claim === "string" && claim ? claim : caller.userId;
    return deleteAccount({ userId: caller.userId, username, isAdmin: false }, async (profile) => ({
      id: caller.userId,
      ...(typeof profile?.name === "string" && { name: profile.name }),
    }));
  }

  if (event.routeKey === "DELETE /users/{email}") {
    if (!caller.groups.includes("admin")) return json(403, { error: "Admin only" });
    const email = parseEmailParam(event.pathParameters?.email);
    if (!email) return json(400, { error: "email must be a valid email" });
    const target = await findUser(email);
    if (!target) return json(404, { error: "No user with that email" });
    if (target.isAdmin) return json(409, { error: "An admin account cannot be deleted" });
    return deleteAccount(target, async () => {
      const name = await readUserName(caller.userId); // best effort
      return { id: caller.userId, ...(name && { name }) };
    });
  }

  return json(404, { error: "Not found" });
};
