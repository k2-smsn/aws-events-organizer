import { z } from "zod";

// Body of PUT /orgs/{orgId}/events/{eventId}/status. "recalled" is not accepted here: recall is its own action.
// Kept in its own file (Zod) so only the handler that uses it bundles it: a top-level Zod call counts as a
// side effect and would be copied into every handler that imports the file it lives in.
export const setEventStatusSchema = z.strictObject({
  status: z.enum(["draft", "published"], { message: "must be draft or published" }),
});