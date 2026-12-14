// THE APP FRAME
// The phone's bottom bar and the account button.

export type BottomTab = "events" | "tickets" | "inbox" | "me";

// Pages reached from the Me page light up Me, so the bar always shows where the person is.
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

// The app's name, last in every browser tab title.
export const APP_NAME = "Org Events";

// The browser tab's title: the page's name, then the app's name, such as "My tickets · Org Events". A missing or blank
// name gives the app's name alone, such as while an event is still loading.
export const pageTitle = (name?: string | null): string => {
  const trimmed = name?.trim();
  return trimmed ? `${trimmed} \u00B7 ${APP_NAME}` : APP_NAME;
};

// Whether a move to a new address starts the page at the top. Back and forward (POP) keep the place the browser
// remembers, and a change of only the query, such as an org tab, keeps the place too.
export const scrollsToTop = (fromPath: string, toPath: string, kind: "POP" | "PUSH" | "REPLACE"): boolean => kind !== "POP" && fromPath !== toPath;
