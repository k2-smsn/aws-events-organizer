// ---- The app frame (Step 13a): the phone's bottom bar and the account button ----

export type BottomTab = "events" | "tickets" | "inbox" | "me";

// Pages reached from the Me page light up "Me", so the bar always says where you are.
const ME_PATHS = ["/me", "/payments", "/orgs", "/scan", "/admin"];

const isUnder = (path: string, base: string) => path === base || path.startsWith(`${base}/`);

// Which bottom-bar tab is lit for a page; null for a page outside all four (a mistyped address).
export const bottomTabOf = (path: string): BottomTab | null => {
  if (path === "/" || isUnder(path, "/events")) return "events";
  if (isUnder(path, "/tickets")) return "tickets";
  if (isUnder(path, "/inbox")) return "inbox";
  if (ME_PATHS.some((base) => isUnder(path, base))) return "me";
  return null;
};

// The letter in the round account button: the first letter of the email, or "?" while it is unknown.
export const initialOf = (email: string): string => email.trim().charAt(0).toUpperCase() || "?";
