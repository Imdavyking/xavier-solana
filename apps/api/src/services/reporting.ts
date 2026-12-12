import type { Payment } from "@prisma/client";
import { db } from "../lib/db.js";
import { minorDigits } from "../lib/units.js";
import { historicalUsdcUsd } from "./fx.js";

export interface RevenueRow {
  id: string;
  reference: string;
  createdAt: Date;
  payMethod: string | null;
  payToken: string | null;
  amountUsdc: string;
  fiatCurrency: string | null;
  fiatAmountMinor: number | null;
  usdValue: number;
  txHash: string | null;
}

/**
 * Every settled payment for a merchant, each with a USD value. Rows created before `usdValue` existed
 * (or where the best-effort token-pay enrichment never landed one) are backfilled here, once, from
 * CoinGecko's historical USDC price for that day — and the backfilled value is saved back so this is
 * a one-time cost per row, not a cost of every report.
 */
export async function revenueRows(
  merchantId: string,
  since?: Date,
  until?: Date,
): Promise<RevenueRow[]> {
  const rows = await db.payment.findMany({
    where: {
      merchantId,
      status: "SETTLED",
      ...(since || until
        ? { createdAt: { ...(since ? { gte: since } : {}), ...(until ? { lte: until } : {}) } }
        : {}),
    },
    orderBy: { createdAt: "desc" },
    take: 10_000,
  });

  const out: RevenueRow[] = [];
  for (const p of rows) {
    out.push({
      id: p.id,
      reference: p.merchantRef ?? p.id,
      createdAt: p.createdAt,
      payMethod: p.payMethod,
      payToken: p.payToken,
      amountUsdc: p.amountUsdc,
      fiatCurrency: p.fiatCurrency,
      fiatAmountMinor: p.fiatAmountMinor,
      usdValue: await resolveUsdValue(p),
      txHash: p.txHash,
    });
  }
  return out;
}

/** Fills in and persists `usdValue` for a legacy row that predates it. Every current write path sets it. */
async function resolveUsdValue(p: Payment): Promise<number> {
  if (p.usdValue != null) return p.usdValue;
  let usdValue: number;
  try {
    const usdcUsd = await historicalUsdcUsd(p.createdAt);
    usdValue = Number(p.amountUsdc) * usdcUsd;
  } catch (err) {
    // CoinGecko's daily snapshot is unavailable (rate-limited, or too old); fall back to par value
    // rather than failing the whole report over one row.
    console.error(`[reporting ${p.id}] historical price unavailable, using par value`, err);
    usdValue = Number(p.amountUsdc);
  }
  await db.payment.update({ where: { id: p.id }, data: { usdValue } }).catch((err) => {
    console.error(`[reporting ${p.id}] couldn't persist backfilled usdValue`, err);
  });
  return usdValue;
}

export function toCsv(rows: RevenueRow[]): string {
  const header = [
    "date",
    "reference",
    "pay_method",
    "pay_token",
    "amount_usdc",
    "fiat_currency",
    "fiat_amount",
    "usd_value",
    "tx_hash",
  ];
  const lines = rows.map((r) =>
    [
      r.createdAt.toISOString(),
      r.reference,
      r.payMethod ?? "",
      r.payToken ?? "",
      r.amountUsdc,
      r.fiatCurrency ?? "",
      r.fiatAmountMinor != null && r.fiatCurrency
        ? formatMinor(r.fiatAmountMinor, r.fiatCurrency)
        : "",
      r.usdValue.toFixed(2),
      r.txHash ?? "",
    ]
      .map(csvCell)
      .join(","),
  );
  return [header.join(","), ...lines].join("\n") + "\n";
}

function csvCell(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function formatMinor(minor: number, currency: string): string {
  const digits = minorDigits(currency);
  return (minor / 10 ** digits).toFixed(digits);
}
