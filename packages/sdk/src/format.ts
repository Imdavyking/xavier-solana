/** Formats minor units (kobo, cents) as a currency string, e.g. 3500000 NGN -> "₦35,000". Works for any ISO currency. */
export function formatMoney(
  minor: number,
  currency: string,
  locale?: string,
): string {
  // Minor units are not always hundredths: JPY has none, KWD has three.
  const digits =
    new Intl.NumberFormat("en", {
      style: "currency",
      currency,
    }).resolvedOptions().maximumFractionDigits ?? 2;
  const major = minor / 10 ** digits;
  const loc =
    currency === "NGN"
      ? "en-NG"
      : (locale ??
        (typeof navigator !== "undefined" ? navigator.language : "en"));
  return new Intl.NumberFormat(loc, {
    style: "currency",
    currency,
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: Number.isInteger(major) ? 0 : digits,
  }).format(major);
}
