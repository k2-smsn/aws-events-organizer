import { describe, expect, it } from "vitest";
import { describeRefund, errorMessage, formatPhp, formatPrice, visibilityLabel } from "../src/lib/format";

describe("formatPhp", () => {
  it("money in a message always has PHP and two decimals", () => {
    expect(formatPhp(25000)).toBe("PHP 250.00");
    expect(formatPhp(2050)).toBe("PHP 20.50");
  });
});

describe("formatPrice", () => {
  it("0 is Free", () => expect(formatPrice(0)).toBe("Free"));
  it("whole pesos have no decimals", () => expect(formatPrice(15000)).toBe("\u20B1150"));
  it("centavos keep two decimals", () => expect(formatPrice(15050)).toBe("\u20B1150.50"));
  it("thousands are grouped", () => expect(formatPrice(250000)).toBe("\u20B12,500"));
});

describe("describeRefund", () => {
  it("none or missing = no refunds", () => {
    expect(describeRefund({ type: "none" })).toBe("No refunds");
    expect(describeRefund(undefined)).toBe("No refunds");
  });
  it("0 days = until the event starts", () => expect(describeRefund({ type: "until-days-before", days: 0 })).toBe("Refundable until the event starts"));
  it("1 day is singular", () => expect(describeRefund({ type: "until-days-before", days: 1 })).toBe("Refundable until 1 day before the event"));
  it("7 days is plural", () => expect(describeRefund({ type: "until-days-before", days: 7 })).toBe("Refundable until 7 days before the event"));
});

describe("visibilityLabel", () => {
  it("names each visibility", () => {
    expect(visibilityLabel("public")).toBe("Open to everyone");
    expect(visibilityLabel("members")).toBe("Members only");
    expect(visibilityLabel("both")).toBe("Open to everyone, member prices for members");
  });
});

describe("errorMessage", () => {
  it("uses an Error's message", () => expect(errorMessage(new Error("Nope"))).toBe("Nope"));
  it("falls back for anything else", () => expect(errorMessage("x", "Fallback")).toBe("Fallback"));
});
