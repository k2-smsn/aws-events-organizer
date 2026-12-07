// The fixed list of permissions a Director can put on a custom role.
// Role and promotion management is NOT in this list: it is Director-only and cannot be granted.
// Seeing the member roster is NOT in this list either: every approved member can do that.
export const PERMISSIONS = [
  "members.review", // approve/reject applications and see applicants' details
  "dashboard.view", // see attendance and membership dashboards
  "org.settings.edit", // edit org settings such as the application window
  "events.manage", // create and edit the org's events
  "events.checkin", // scan tickets at the door
  "events.recall", // recall a published event and refund everyone (separate from events.manage)
  "logs.view", // read the org's activity log: who did what (12b)
] as const;

export type Permission = (typeof PERMISSIONS)[number];

// What the role-management page shows next to each checkbox.
// Record<Permission, ...> makes the compiler refuse to build if a permission is ever
// added to the list above without a label here.
export const PERMISSION_INFO: Record<Permission, { label: string; description: string }> = {
  "members.review": {
    label: "Review applications",
    description: "Approve or reject membership applications and see applicants' details",
  },
  "dashboard.view": { label: "View dashboards", description: "See attendance and membership dashboards" },
  "org.settings.edit": {
    label: "Edit org settings",
    description: "Change org settings such as the application window",
  },
  "events.manage": { label: "Manage events", description: "Create and edit the org's events" },
  "events.checkin": { label: "Check in attendees", description: "Scan tickets at the door" },
  "events.recall": { label: "Recall events", description: "Recall a published event and refund everyone who paid" },
  "logs.view": { label: "View activity log", description: "See who did what in the org: decisions, role changes, settings and event edits" },
};

// True if the value is one of the permissions above (used to ignore stray values read from the database).
export const isPermission = (value: unknown): value is Permission =>
  typeof value === "string" && (PERMISSIONS as readonly string[]).includes(value);

// The built-in role. It is never stored as a role item: code treats it as holding ALL permissions.
export const DIRECTOR_ROLE_ID = "director";

// The title shown for the built-in role.
export const DIRECTOR_ROLE_TITLE = "Director";

// Shown when someone tries to change the Director's role. Only an admin can, by reassigning the Director.
export const DIRECTOR_LOCKED_MESSAGE = "The Director's role can only be changed by an admin reassigning the Director";

// What a member may do, given their roleId and the permissions array stored on their custom role item.
// Pure: the caller does the database read. The Director holds everything; a missing role item
// (deleted role) or unknown permission strings grant nothing.
export const resolvePermissions = (roleId: string | null, storedPermissions: unknown): Permission[] => {
  if (roleId === DIRECTOR_ROLE_ID) return [...PERMISSIONS];
  return Array.isArray(storedPermissions) ? storedPermissions.filter(isPermission) : [];
};