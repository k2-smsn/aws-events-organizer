import { describe, expect, it } from "vitest";
import { feeRefundConfirmText, paymentStatusLabel, paymentStatusTone, paymentTitle, safeCheckoutUrl } from "../src/lib/payments";

describe("payment status", () => {
  it("labels and colours each state", () => {
    expect([paymentStatusLabel("paid"), paymentStatusTone("paid")]).toEqual(["Paid", "success"]);
    expect([paymentStatusLabel("refund_pending"), paymentStatusTone("refund_pending")]).toEqual(["Refund on its way", "warning"]);
    expect([paymentStatusLabel("refunded"), paymentStatusTone("refunded")]).toEqual(["Refunded", "neutral"]);
  });
});

describe("paymentTitle", () => {
  it("says what the payment was for, and leaves out a name that could not be read", () => {
    expect(paymentTitle({ kind: "ticket", title: "Gala" })).toBe("Ticket: Gala");
    expect(paymentTitle({ kind: "membership", title: "Chess Club" })).toBe("Membership fee: Chess Club");
    expect(paymentTitle({ kind: "membership", title: null })).toBe("Membership fee");
  });
});

describe("feeRefundConfirmText", () => {
  it("names the amount as PHP 250.00 and the org, and says the membership ends at once", () => {
    expect(feeRefundConfirmText({ amountCents: 25000, title: "Chess Club" })).toBe(
      "Refund your membership fee of PHP 250.00 for Chess Club? Your membership ends at once (member prices stop), and the money goes back to the payment method you used. It can take a few days to arrive.",
    );
    expect(feeRefundConfirmText({ amountCents: 2000, title: null })).toMatch(/^Refund your membership fee of PHP 20\.00\? /);
  });
});

describe("safeCheckoutUrl", () => {
  it("lets an https payment page through", () => {
    expect(safeCheckoutUrl("https://checkout.paymongo.com/cs_abc123")).toBe("https://checkout.paymongo.com/cs_abc123");
  });

  it("refuses http, javascript, a broken address and anything that is not text", () => {
    expect(safeCheckoutUrl("http://checkout.paymongo.com/cs_abc123")).toBeNull();
    expect(safeCheckoutUrl("javascript:alert(1)")).toBeNull();
    expect(safeCheckoutUrl("not a url")).toBeNull();
    expect(safeCheckoutUrl("")).toBeNull();
    expect(safeCheckoutUrl(undefined)).toBeNull();
  });
});
