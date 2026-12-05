import { QueryCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { cancellationCodes, ddb, isTransactionCanceled } from "./db";
import { MEMBER_PREFIX, orgPk } from "./keys";
import { endedTermsQuery, EXPIRY_ITEM, expiryNoteItems } from "./membership-expiry-items";
import { readOrgName } from "./org-name";

// One run writes at most this many notes (and refusals). Anything left is picked up by the next hourly run, because a noted
// member leaves the index.
export const MAX_TERMS_PER_RUN = 200;
const TERM_PAGE = 100;

export type ExpiryCounts = {
  terms: number; // ended terms tried
  notified: number; // notes written
  skipped: number; // refused by the condition: paid again, refunded or noted since the query
  failed: number; // any other error (logged; the next run tries again)
  capped: boolean; // true when the run stopped at MAX_TERMS_PER_RUN
};

// Gives every member whose paid term has ended a "membership expired" note, once per term. Safe to run twice at once and to
// run again: the transaction of each member is conditional (see expiryNoteItems).
export const runMembershipExpiry = async (now: string): Promise<ExpiryCounts> => {
  const counts: ExpiryCounts = { terms: 0, notified: 0, skipped: 0, failed: 0, capped: false };
  const orgNames = new Map<string, string | undefined>(); // one best-effort read per org and run

  let startKey: Record<string, unknown> | undefined;
  do {
    const page = await ddb.send(new QueryCommand(endedTermsQuery(now, TERM_PAGE, startKey)));
    startKey = page.LastEvaluatedKey;
    for (const member of page.Items ?? []) {
      if (counts.terms >= MAX_TERMS_PER_RUN) {
        counts.capped = true;
        return counts;
      }
      counts.terms++;
      const orgId = (member.PK as string).slice(orgPk("").length);
      const userId = (member.SK as string).slice(MEMBER_PREFIX.length);
      if (!orgNames.has(orgId)) orgNames.set(orgId, await readOrgName(orgId));
      const orgName = orgNames.get(orgId);
      try {
        await ddb.send(
          new TransactWriteCommand({
            TransactItems: expiryNoteItems({ orgId, userId, termEndsAt: member.GSI3SK as string, now, ...(orgName && { orgName }) }),
          })
        );
        counts.notified++;
      } catch (err) {
        if (isTransactionCanceled(err) && cancellationCodes(err)[EXPIRY_ITEM.member] === "ConditionalCheckFailed") {
          counts.skipped++;
        } else {
          counts.failed++; // one bad member must not stop the others
          console.error("expiry note failed", orgId, userId, err);
        }
      }
    }
  } while (startKey);

  return counts;
};
