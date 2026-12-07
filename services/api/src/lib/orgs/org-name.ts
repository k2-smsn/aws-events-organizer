import { readAttribute } from "../core/read-attribute";
import { orgMetaKey } from "../core/keys";

// The org's name for a note. Best effort, like readEventTitle: a decision is more important than the wording of its note, so a
// failed or empty read gives undefined (the note then says "the org") instead of failing the work.
export const readOrgName = (orgId: string): Promise<string | undefined> => readAttribute(orgMetaKey(orgId), "name", "org name", orgId);
