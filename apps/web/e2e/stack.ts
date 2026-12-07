import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { PERSONAS as API_PERSONAS, type PersonaKey } from "../../../services/api/src/lib/account/demo-personas";

// ---- What the end-to-end tests need to know about the live stack (Step 14) ----
// Everything comes from `terraform output` (infra/envs/dev), so the tests always use the current Cognito pool and app client
// (apps/web/.env.local may be stale). The values are public: the browser sees them anyway.

export const WEB_DIR = path.resolve(import.meta.dirname, "..");
const REPO_DIR = path.resolve(WEB_DIR, "../..");
const INFRA_DIR = path.join(REPO_DIR, "infra/envs/dev");

const REGION = "ap-southeast-2";

// The aws CLI (the owner's own credentials), in the stack's region. Throws with the CLI's error text on stderr.
export const aws = (args: string[]): string =>
  execFileSync("aws", [...args, "--region", REGION], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

// Deletes a Cognito user; false if there was none (UserNotFoundException).
export const deleteCognitoUser = (userPoolId: string, email: string): boolean => {
  try {
    aws(["cognito-idp", "admin-delete-user", "--user-pool-id", userPoolId, "--username", email]);
    return true;
  } catch (err) {
    if (String((err as { stderr?: unknown }).stderr ?? err).includes("UserNotFoundException")) return false;
    throw err;
  }
};

export type Stack = { apiUrl: string; userPoolId: string; appClientId: string; webUrl: string };

// Read once by the config; the workers inherit it through E2E_STACK instead of running terraform again.
export const stackOutputs = (): Stack => {
  const cached = process.env.E2E_STACK;
  if (cached) return JSON.parse(cached) as Stack;
  const raw = execFileSync("terraform", [`-chdir=${INFRA_DIR}`, "output", "-json"], { encoding: "utf8" });
  const out = JSON.parse(raw) as Record<string, { value: string }>;
  const stack: Stack = {
    apiUrl: out.api_url.value,
    userPoolId: out.user_pool_id.value,
    appClientId: out.app_client_id.value,
    webUrl: out.web_url.value,
  };
  process.env.E2E_STACK = JSON.stringify(stack);
  return stack;
};

// The shared demo password is public on purpose and lives in README.md only: read it from there.
export const demoPassword = (): string => {
  const readme = readFileSync(path.join(REPO_DIR, "README.md"), "utf8");
  const match = /password \*\*([^*]+)\*\*/.exec(readme);
  if (!match) throw new Error("No demo password found in README.md (expected: the password **...**).");
  return match[1];
};

// The five demo accounts, by first name, with their emails read from the API's own list (demo-personas.ts has no imports on
// purpose, so this pulls in nothing else from the API).
const personaEmail = (key: PersonaKey): string => {
  const persona = API_PERSONAS.find((p) => p.key === key);
  if (!persona) throw new Error(`No demo persona "${key}" in services/api/src/lib/account/demo-personas.ts.`);
  return persona.email;
};
export const PERSONAS = {
  admin: personaEmail("admin"),
  ben: personaEmail("director"),
  carla: personaEmail("officer"),
  dan: personaEmail("student"),
  ella: personaEmail("student2"),
};
export type Persona = keyof typeof PERSONAS;

// The seeded ids (services/api/src/lib/account/demo-seed.ts DEMO_IDS): fixed, so the tests can open pages directly.
export const IDS = {
  codingOrg: "d0000000-0000-4000-8000-000000000001",
  openLab: "d0000000-0000-4000-8000-000000000031",
  workshop: "d0000000-0000-4000-8000-000000000032",
} as const;

// Saved sign-ins (git-ignored: they hold tokens). "zoe" is the throwaway student made for this run.
const AUTH_DIR = path.join(WEB_DIR, "playwright/.auth");
export const authFile = (who: Persona | "zoe"): string => path.join(AUTH_DIR, `${who}.json`);

// The throwaway student's email and password, written by global-setup and read by the sign-in setup and the teardown.
export const ZOE_FILE = path.join(AUTH_DIR, "throwaway.json");
export type Throwaway = { email: string; password: string };
export const readThrowaway = (): Throwaway => JSON.parse(readFileSync(ZOE_FILE, "utf8")) as Throwaway;
export const ensureAuthDir = () => mkdirSync(AUTH_DIR, { recursive: true });
