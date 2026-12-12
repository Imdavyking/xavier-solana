import { db } from "../lib/db.js";
import { USDC_DECIMALS } from "../lib/solana.js";
import { parseUnits } from "../lib/units.js";
import { readTreasuryBalance } from "./transfer.js";

const BALANCE_TTL_MS = 10_000;
/** How long an unpaid checkout keeps USDC reserved (covers the Paystack/Stripe window; abandoned checkouts then release it). */
const CHECKOUT_HOLD_MS = 30 * 60_000;

let cached: { at: number; value: bigint } | null = null;

async function cachedBalance(): Promise<bigint> {
  if (!cached || Date.now() - cached.at > BALANCE_TTL_MS) {
    cached = { at: Date.now(), value: await readTreasuryBalance() };
  }
  return cached.value;
}

/** USDC already promised to other in-flight payments (paid-but-unsettled, or checkout opened recently). */
async function committed(excludeId?: string): Promise<bigint> {
  const rows = await db.payment.findMany({
    where: {
      ...(excludeId ? { id: { not: excludeId } } : {}),
      OR: [
        { status: { in: ["PAID", "SETTLING"] } },
        {
          status: "AWAITING_PAYMENT",
          updatedAt: { gt: new Date(Date.now() - CHECKOUT_HOLD_MS) },
        },
      ],
    },
    select: { amountUsdc: true },
  });
  return rows.reduce(
    (sum, r) => sum + parseUnits(r.amountUsdc, USDC_DECIMALS),
    0n,
  );
}

/**
 * Can the treasury cover `amount` on top of everything it has already promised?
 * Fails open if the chain can't be read: settlement retries (see settlement.ts) cover that case.
 * Not a hard reservation: two checkouts in the same instant can both pass.
 */
export async function hasLiquidity(
  amount: string,
  excludeId?: string,
): Promise<boolean> {
  try {
    const [balance, owed] = await Promise.all([
      cachedBalance(),
      committed(excludeId),
    ]);
    return balance - owed >= parseUnits(amount, USDC_DECIMALS);
  } catch (err) {
    console.error("[liquidity] check failed, allowing", err);
    return true;
  }
}
