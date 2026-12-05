import { describe, expect, it } from "vitest";
import { formatPhp, parsePesos, pesosInput } from "../src/lib/money";

describe("parsePesos", () => {
  it("whole pesos", () => expect(parsePesos("150")).toBe(15000));
  it("one decimal is tens of centavos", () => expect(parsePesos("150.5")).toBe(15050));
  it("two decimals", () => expect(parsePesos("150.05")).toBe(15005));
  it("commas and spaces are ignored", () => expect(parsePesos(" 1,500.00 ")).toBe(150000));
  it("zero is allowed", () => expect(parsePesos("0")).toBe(0));
  it("refuses empty, negative, letters and three decimals", () => {
    for (const bad of ["", "-5", "abc", "1.005", "1e3", "12345678"]) expect(parsePesos(bad)).toBeNull();
  });
});

describe("pesosInput", () => {
  it("shows two decimals", () => expect(pesosInput(15000)).toBe("150.00"));
  it("zero stays visible", () => expect(pesosInput(0)).toBe("0.00"));
  it("null is empty", () => expect(pesosInput(null)).toBe(""));
});

describe("formatPhp", () => {
  it("writes PHP with two decimals and grouping", () => expect(formatPhp(150000)).toBe("PHP 1,500.00"));
  it("small amounts", () => expect(formatPhp(2000)).toBe("PHP 20.00"));
});
