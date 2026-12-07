// The five public demo accounts. Alone in this file, with no imports, so code that only needs to know who they are, such as
// delete-account, which refuses them, does not bundle the demo seed.

export type PersonaKey = "admin" | "director" | "officer" | "student" | "student2";
export type Persona = { key: PersonaKey; email: string; name: string; groups: readonly ("student" | "admin")[] };

export const PERSONAS: readonly Persona[] = [
  { key: "admin", email: "admin@example.com", name: "Andrea Reyes", groups: ["student", "admin"] },
  { key: "director", email: "director@example.com", name: "Ben Santos", groups: ["student"] },
  { key: "officer", email: "officer@example.com", name: "Carla Cruz", groups: ["student"] },
  { key: "student", email: "student@example.com", name: "Dan Lim", groups: ["student"] },
  { key: "student2", email: "student2@example.com", name: "Ella Garcia", groups: ["student"] },
];
