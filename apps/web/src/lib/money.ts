// MONEY TYPED BY OFFICERS
// Prices and fees are whole centavos in the API. Officers type pesos, such as 150, 150.50 or 1,500.00.

// Typed pesos as centavos, or null for anything that is not a plain amount: negative, letters, 3 decimals or too large.
export const parsePesos = (text: string): number | null => {
  const t = text.trim().replaceAll(",", "");
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(t)) return null;
  const [whole, frac = ""] = t.split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
};

// Centavos as the text an input starts with, such as 150.00, and empty for null.
export const pesosInput = (cents: number | null): string => (cents === null ? "" : (cents / 100).toFixed(2));
