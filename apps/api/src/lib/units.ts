/** Decimal string ("2.5") → base units (2500000n at 6 decimals). Extra fractional digits are dropped. */
export function parseUnits(value: string, decimals: number): bigint {
  const [whole = "0", frac = ""] = value.split(".");
  return BigInt(whole + frac.padEnd(decimals, "0").slice(0, decimals));
}

/** Base units → decimal string, without trailing zeros. */
export function formatUnits(value: bigint, decimals: number): string {
  const s = value.toString().padStart(decimals + 1, "0");
  const whole = s.slice(0, s.length - decimals);
  const frac = s.slice(s.length - decimals).replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole;
}

/** Minor-unit digits of an ISO 4217 currency: 2 for USD/NGN, 0 for JPY, 3 for KWD. */
export const minorDigits = (currency: string): number =>
  new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
    .maximumFractionDigits ?? 2;
