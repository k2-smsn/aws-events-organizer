// The public demo accounts. There is no sign up, and the demo reset makes these again twice a day. The shared password is
// public on purpose (it is in the README too), so a visitor can try each role with one tap.
export const DEMO_PASSWORD = "Password123";

export const DEMO_ACCOUNTS = [
  { email: "admin@example.com", who: "Admin", does: "Creates orgs, picks Directors, deactivates orgs" },
  { email: "director@example.com", who: "Ben, Director", does: "Runs both demo orgs: members, roles, events, settings" },
  { email: "officer@example.com", who: "Carla, Events Officer", does: "Coding Guild events and check-in" },
  { email: "student@example.com", who: "Dan, member", does: "Has a ticket for today's Open Lab" },
  { email: "student2@example.com", who: "Ella, new student", does: "Apply, claim and pay" },
];
