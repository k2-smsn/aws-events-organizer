import { describe, expect, it } from "vitest";
import readme from "../../../README.md?raw";
import personas from "../../../services/api/src/lib/account/demo-personas.ts?raw";
import { DEMO_ACCOUNTS, DEMO_PASSWORD } from "../src/lib/demo-accounts";

describe("the demo accounts on the sign-in page", () => {
  it("use the same password as the README", () => {
    expect(readme).toContain(`the password **${DEMO_PASSWORD}**`);
  });

  it("are the API's five demo personas", () => {
    for (const a of DEMO_ACCOUNTS) expect(personas).toContain(`"${a.email}"`);
    expect(DEMO_ACCOUNTS).toHaveLength(5);
  });
});
