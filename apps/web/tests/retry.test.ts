import { describe, expect, it } from "vitest";
import { shouldRetryRead } from "../src/lib/retry";

describe("shouldRetryRead", () => {
  it("asks again twice on network or server trouble", () => {
    for (const status of [null, 500, 503]) {
      expect([0, 1, 2].map((n) => shouldRetryRead(n, status))).toEqual([true, true, false]);
    }
  });

  it("asks again three times on 429, while the shared limit refills", () => {
    expect([0, 1, 2, 3].map((n) => shouldRetryRead(n, 429))).toEqual([true, true, true, false]);
  });

  it("never asks again on other 4xx answers", () => {
    for (const status of [400, 401, 403, 404, 409]) expect(shouldRetryRead(0, status)).toBe(false);
  });
});
