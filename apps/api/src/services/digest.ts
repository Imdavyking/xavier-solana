import { revenueRows } from "./reporting.js";

export interface WeeklyDigest {
  since: Date;
  until: Date;
  count: number;
  totalUsdc: number;
  totalUsd: number;
  byMethod: Record<string, { count: number; totalUsdc: number }>;
  biggest: { reference: string; amountUsdc: number; usdValue: number } | null;
  summary: string;
}

/** Everything a merchant would want in a Monday-morning "how was last week" message. */
export async function weeklyDigest(
  merchantId: string,
  now = new Date(),
): Promise<WeeklyDigest> {
  const until = now;
  const since = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const rows = await revenueRows(merchantId, since, until);

  const byMethod: WeeklyDigest["byMethod"] = {};
  let totalUsdc = 0;
  let totalUsd = 0;
  let biggest: WeeklyDigest["biggest"] = null;

  for (const r of rows) {
    const amountUsdc = Number(r.amountUsdc);
    totalUsdc += amountUsdc;
    totalUsd += r.usdValue;
    const method = r.payMethod ?? "unknown";
    byMethod[method] ??= { count: 0, totalUsdc: 0 };
    byMethod[method].count += 1;
    byMethod[method].totalUsdc += amountUsdc;
    if (!biggest || amountUsdc > biggest.amountUsdc) {
      biggest = { reference: r.reference, amountUsdc, usdValue: r.usdValue };
    }
  }

  return {
    since,
    until,
    count: rows.length,
    totalUsdc,
    totalUsd,
    byMethod,
    biggest,
    summary: summarize({ count: rows.length, totalUsdc, totalUsd, byMethod, biggest }),
  };
}

function summarize(d: Pick<WeeklyDigest, "count" | "totalUsdc" | "totalUsd" | "byMethod" | "biggest">): string {
  if (d.count === 0) return "No settled payments in the last 7 days.";
  const methodLine = Object.entries(d.byMethod)
    .sort((a, b) => b[1].totalUsdc - a[1].totalUsdc)
    .map(([method, m]) => `${method}: ${m.count} (${m.totalUsdc.toFixed(2)} USDC)`)
    .join(", ");
  const lines = [
    `${d.count} payment${d.count === 1 ? "" : "s"} settled this week, totaling ${d.totalUsdc.toFixed(2)} USDC (~$${d.totalUsd.toFixed(2)}).`,
    `By method — ${methodLine}.`,
  ];
  if (d.biggest) {
    lines.push(
      `Biggest payment: ${d.biggest.reference} at ${d.biggest.amountUsdc.toFixed(2)} USDC.`,
    );
  }
  return lines.join("\n");
}
