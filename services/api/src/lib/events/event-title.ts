import { readAttribute } from "../core/read-attribute";
import { eventMetaKey } from "../core/keys";

// The event's title for a note. Best effort: the money or ticket change is more important than the wording of its note, so a
// failed or empty read gives undefined (the note then says "the event") instead of failing the work.
export const readEventTitle = (eventId: string): Promise<string | undefined> => readAttribute(eventMetaKey(eventId), "title", "event title", eventId);
