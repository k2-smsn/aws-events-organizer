// ---- Money typed by officers ----
// Prices and fees are whole centavos in the API. Officers type pesos ("150", "150.50", "1,500.00").

// Typed pesos -> centavos, or null for anything that is not a plain amount (negative, letters, 3 decimals, too large).
export const parsePesos = (text: string): number | null => {
  const t = text.trim().replaceAll(",", "");
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(t)) return null;
  const [whole, frac = ""] = t.split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
};

// Centavos -> the text an input starts with ("150.00"); empty for null.
export const pesosInput = (cents: number | null): string => (cents === null ? "" : (cents / 100).toFixed(2));

// Money in messages and confirmations: "PHP 1,500.00".
export const formatPhp = (cents: number): string =>
  `PHP ${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
