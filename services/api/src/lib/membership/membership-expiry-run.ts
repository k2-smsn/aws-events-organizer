import { QueryCommand, TransactWriteCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { cancellationCodes, ddb, isConditionFailed, isTransactionCanceled } from "../core/db";
import { MEMBER_PREFIX } from "../core/keys";
import { endedMembersQuery, endedTermsQuery, EXPIRY_ITEM, expiryNoteItems, termDoneUpdate } from "./membership-expiry-items";
import { feeOf } from "./membership";

// One run writes at most this many notes (and refusals). Anything left is picked up by the next hourly run: the org stays on
// the index until all its members are done, and a member who was told is skipped.
export const MAX_MEMBERS_PER_RUN = 200;
const MEMBER_PAGE = 100;

export type ExpiryCounts = {
  orgs: number; // orgs whose term has ended
  members: number; // members tried
  notified: number; // notes written
  skipped: number; // refused by a condition: refunded, removed, told already, or the org's date moved
  failed: number; // any other error (logged; the next run tries again)
  done: number; // orgs taken off the index (all their notes written)
  capped: boolean; // true when the run stopped at MAX_MEMBERS_PER_RUN
};

// Gives every member whose membership ended with a term (free or paid, see endedMembersQuery) a "membership ended" note, once
// per term. Safe to run twice at once
// and to run again: every write is conditional (see membership-expiry-items.ts).
export const runMembershipExpiry = async (now: string): Promise<ExpiryCounts> => {
  const counts: ExpiryCounts = { orgs: 0, members: 0, notified: 0, skipped: 0, failed: 0, done: 0, capped: false };

  let orgKey: Record<string, unknown> | undefined;
  do {
    const page = await ddb.send(new QueryCommand(endedTermsQuery(now, orgKey)));
    orgKey = page.LastEvaluatedKey;
    for (const org of page.Items ?? []) {
      counts.orgs++;
      await expireOrg(org, now, counts);
      if (counts.capped) return counts;
    }
  } while (orgKey);

  return counts;
};

const expireOrg = async (org: Record<string, unknown>, now: string, counts: ExpiryCounts): Promise<void> => {
  const orgId = org.orgId as string;
  const termId = org.termId as string;
  const failedBefore = counts.failed;

  // The fee as it is now decides who was a member at the end: everyone approved in a free term, the payers in a paid one.
  const paidOnly = feeOf(org) > 0;
  const orgName = typeof org.name === "string" ? org.name : undefined;
  let memberKey: Record<string, unknown> | undefined;
  do {
    const page = await ddb.send(new QueryCommand(endedMembersQuery({ orgId, termId, paidOnly, limit: MEMBER_PAGE, ...(memberKey && { startKey: memberKey }) })));
    memberKey = page.LastEvaluatedKey;
    for (const member of page.Items ?? []) {
      if (counts.members >= MAX_MEMBERS_PER_RUN) {
        counts.capped = true;
        return; // the org stays on the index: the next run continues
      }
      counts.members++;
      const userId = (member.SK as string).slice(MEMBER_PREFIX.length);
      try {
        await ddb.send(new TransactWriteCommand({ TransactItems: expiryNoteItems({ orgId, userId, termId, paidOnly, now, ...(orgName && { orgName }) }) }));
        counts.notified++;
      } catch (err) {
        const codes = isTransactionCanceled(err) ? cancellationCodes(err) : [];
        if (codes[EXPIRY_ITEM.member] === "ConditionalCheckFailed" || codes[EXPIRY_ITEM.org] === "ConditionalCheckFailed") {
          counts.skipped++;
        } else {
          counts.failed++; // one bad member must not stop the others
          console.error("expiry note failed", orgId, userId, err);
        }
      }
    }
  } while (memberKey);

  // Off the index only when nothing failed, so a failed note is tried again next hour.
  if (counts.failed > failedBefore) return;
  try {
    await ddb.send(new UpdateCommand(termDoneUpdate({ orgId, termId, now })));
    counts.done++;
  } catch (err) {
    if (!isConditionFailed(err)) throw err; // the officers set a new date meanwhile: the org stays listed under it
  }
};
