// Who may open one event's detail page (pure). Anyone else gets 404, not 403, so the response does not reveal that the event exists.
//   event managers: any status
//   a RECALLED event: only people who hold a ticket record for it (any status: a cancelled ticket still shows what happened)
//   a published event: everyone, except that a members-only event needs an active member
//   a draft: managers only
export const canOpenEvent = (p: { status: string; visibility: string; canManage: boolean; isMember: boolean; hasTicket: boolean }): boolean => {
  if (p.canManage) return true;
  if (p.status === "recalled") return p.hasTicket;
  if (p.status !== "published") return false;
  return p.visibility !== "members" || p.isMember;
};