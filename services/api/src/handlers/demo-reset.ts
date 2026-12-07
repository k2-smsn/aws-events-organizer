import { deleteOtherUsers, ensurePersonas, personaProblem, releaseLock, setPassword, takeLock, wipeMedia, wipeTable, writeSeed } from "../lib/account/demo-reset";
import { PERSONAS, seedItems } from "../lib/account/demo-seed";
import { getSecret } from "../lib/core/secrets";

// Step 12j: the demo reset. No route: EventBridge Scheduler calls it with {"mode":"reset"} at 00:00 and 12:00 Philippine time
// and with {"mode":"guard"} every 15 minutes; scripts/reset-demo.ps1 calls it with {"mode":"reset"} by hand.
//   reset: the demo accounts are made whole (kept if they exist, so their ids stay), every other Cognito user is deleted, the
//          table and the media files are wiped, and the seed is written.
//   guard: when every demo account is whole, only the shared password is put back (a visitor may have changed it); when one is
//          missing or changed (deleted with Delete account or through Cognito directly), a full reset runs.
// A lock item keeps two runs from overlapping: a run that finds it taken does nothing (the next turn comes soon).
//   Example: at 10:00 Dan deletes his account. At 10:05 the guard finds student@example.com missing and resets: Dan is back,
//   with his ticket for the Open Lab, and everything else visitors changed is gone.

type Mode = "reset" | "guard";
export type ResetResult =
  | { mode: Mode; skipped: "locked" }
  | { mode: Mode; reset: false }
  | { mode: Mode; reset: true; reason: string; usersDeleted: number; itemsDeleted: number; filesDeleted: number; itemsWritten: number };

const env = () => ({
  poolId: process.env.USER_POOL_ID as string,
  bucket: process.env.MEDIA_BUCKET as string,
  passwordParam: process.env.DEMO_PASSWORD_PARAM as string,
});

export const handler = async (event: { mode?: unknown }): Promise<ResetResult> => {
  const mode = event?.mode;
  if (mode !== "reset" && mode !== "guard") throw new Error('mode must be "reset" or "guard"');
  const { poolId, bucket, passwordParam } = env();
  const now = new Date().toISOString();

  if (!(await takeLock(now))) {
    console.log(JSON.stringify({ mode, skipped: "locked" }));
    return { mode, skipped: "locked" };
  }
  try {
    const password = await getSecret(passwordParam);
    let reason = "scheduled or manual reset";
    if (mode === "guard") {
      const problem = await personaProblem(poolId);
      if (!problem) {
        for (const p of PERSONAS) await setPassword(poolId, p.email, password);
        return { mode, reset: false };
      }
      reason = problem;
    }

    const ids = await ensurePersonas(poolId, password);
    const usersDeleted = await deleteOtherUsers(poolId, Object.values(ids));
    const itemsDeleted = await wipeTable();
    const filesDeleted = await wipeMedia(bucket);
    const items = seedItems(now, ids);
    await writeSeed(items);
    const result: ResetResult = { mode, reset: true, reason, usersDeleted, itemsDeleted, filesDeleted, itemsWritten: items.length };
    console.log(JSON.stringify(result));
    return result;
  } finally {
    await releaseLock();
  }
};
