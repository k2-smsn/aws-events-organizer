// The fixed list of permissions a Director can put on a custom role.
// Role and promotion management is NOT in this list: it is Director-only and cannot be granted.
export const PERMISSIONS = [
  "members.review", // approve or reject membership applications
  "members.view", // see the org's member list
  "dashboard.view", // see attendance and membership dashboards
  "org.settings.edit", // edit org settings such as the application window
  "events.manage", // create and edit the org's events
  "events.checkin", // scan tickets at the door
] as const;

export type Permission = (typeof PERMISSIONS)[number];

// True if the value is one of the permissions above (used to ignore stray values read from the database).
export const isPermission = (value: unknown): value is Permission =>
  typeof value === "string" && (PERMISSIONS as readonly string[]).includes(value);

// The built-in role. It is never stored as a role item: code treats it as holding ALL permissions.
export const DIRECTOR_ROLE_ID = "director";