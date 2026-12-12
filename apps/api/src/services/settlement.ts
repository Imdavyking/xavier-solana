import type { Merchant, Payment } from "@prisma/client";
import { SendTransactionError } from "@solana/web3.js";
import { db } from "../lib/db.js";
import { connection } from "../lib/solana.js";
import {
  PermanentSettlementError,
  RetryableSettlementError,
  awaitTransfer,
  buildTransfer,
  checkTransfer,
  type Outcome,
} from "./transfer.js";

/**
 * Settlement: the treasury sends USDC to the merchant's payout wallet in one Solana transaction.
 * The treasury is the fee payer, so neither the buyer nor the merchant needs SOL.
 *
 * The merchant must be paid exactly once. A Solana transaction is valid only until its blockhash expires, so we
 *   1. build and sign the transfer,
 *   2. record its signature and expiry on the payment BEFORE broadcasting,
 *   3. broadcast, then watch that signature.
 * If we crash or lose the network at any point after step 2, the signature tells us whether the transfer landed,
 * and once the expiry has passed we know it never can, so a second transfer is safe.
 */

/** Paid payments are retried this long before being marked FAILED for manual handling. */
const RETRY_WINDOW_MS = 48 * 3600_000;

type FullPayment = Payment & { merchant: Merchant };

const markFailed = (id: string, reason: string) =>
  db.payment.updateMany({
    where: { id, status: "SETTLING" },
    data: { status: "FAILED", failureReason: reason },
  });

/** The buyer has paid, so keep retrying (the reconciler picks PAID payments up again) until the window closes. */
async function retryOrFail(p: FullPayment, err: Error) {
  if (
    err instanceof RetryableSettlementError &&
    Date.now() - p.createdAt.getTime() < RETRY_WINDOW_MS
  ) {
    console.error(`[settle ${p.id}] will retry: ${err.message}`);
    await db.payment.updateMany({
      where: { id: p.id, status: "SETTLING" },
      data: {
        status: "PAID",
        txHash: null,
        lastValidBlockHeight: null,
        failureReason: err.message,
      },
    });
    return;
  }
  await markFailed(p.id, err.message);
}

async function applyOutcome(p: FullPayment, signature: string, out: Outcome) {
  if (out === "success") {
    await db.payment.updateMany({
      where: { id: p.id, status: "SETTLING" },
      data: { status: "SETTLED", txHash: signature, failureReason: null },
    });
  } else if (out === "failed") {
    await markFailed(p.id, "TRANSFER_FAILED"); // keeps txHash for the audit trail
  } else if (out === "expired") {
    await retryOrFail(p, new RetryableSettlementError("TRANSFER_EXPIRED"));
  }
  // "pending": leave it SETTLING; the reconciler checks again.
}

export async function settlePayment(paymentId: string) {
  // Atomic claim: only one worker can move PAID → SETTLING.
  const claimed = await db.payment.updateMany({
    where: { id: paymentId, status: "PAID" },
    data: { status: "SETTLING" },
  });
  if (claimed.count !== 1) return;

  const p = await db.payment.findUniqueOrThrow({
    where: { id: paymentId },
    include: { merchant: true },
  });

  let built: Awaited<ReturnType<typeof buildTransfer>>;
  try {
    built = await buildTransfer({
      paymentId: p.id,
      payoutAddress: p.merchant.payoutAddress,
      amountUsdc: p.amountUsdc,
    });
  } catch (err) {
    console.error(`[settle ${p.id}] could not build transfer`, err);
    // Anything but a known-permanent problem (RPC hiccup, low balance) is worth retrying: the buyer already paid.
    await retryOrFail(
      p,
      err instanceof PermanentSettlementError
        ? err
        : new RetryableSettlementError(
            err instanceof RetryableSettlementError
              ? err.message
              : "SOLANA_RPC_UNAVAILABLE",
          ),
    );
    return;
  }

  // Record the signature before broadcasting (see the note at the top of this file).
  await db.payment.update({
    where: { id: p.id },
    data: {
      txHash: built.signature,
      lastValidBlockHeight: built.lastValidBlockHeight,
      failureReason: null,
    },
  });

  try {
    await connection.sendRawTransaction(built.tx.serialize(), {
      maxRetries: 5,
    });
  } catch (err) {
    if (err instanceof SendTransactionError) {
      // The RPC's preflight simulation rejected it, so it was never broadcast (usually: treasury out of SOL).
      console.error(`[settle ${p.id}] transfer rejected`, err.message);
      await retryOrFail(p, new RetryableSettlementError("TREASURY_TX_REJECTED"));
      return;
    }
    // Network error: it may or may not have gone out. The reconciler decides from the signature.
    console.error(`[settle ${p.id}] send outcome unknown`, err);
    return;
  }

  const out = await awaitTransfer(
    built.signature,
    built.lastValidBlockHeight,
    45_000,
  );
  await applyOutcome(p, built.signature, out);
  // TODO: enqueue merchant email notification
}

/** Finish what crashes or slow networks left behind. Safe to run on multiple instances (claims are atomic). */
export async function reconcile() {
  const now = Date.now();

  // PAID but never picked up (process died after the webhook ack), or waiting out a retry.
  const stuckPaid = await db.payment.findMany({
    where: { status: "PAID", updatedAt: { lt: new Date(now - 30_000) } },
    select: { id: true },
    take: 50,
  });
  for (const { id } of stuckPaid) await settlePayment(id);

  // Claimed, but we died before a signed transfer was recorded: nothing was ever sent, so start over.
  await db.payment.updateMany({
    where: {
      status: "SETTLING",
      txHash: null,
      updatedAt: { lt: new Date(now - 120_000) },
    },
    data: { status: "PAID" },
  });

  // Transfers we couldn't confirm in time (slow network, or we crashed after broadcasting).
  const unconfirmed = await db.payment.findMany({
    where: {
      status: "SETTLING",
      txHash: { not: null },
      lastValidBlockHeight: { not: null },
      updatedAt: { lt: new Date(now - 60_000) },
    },
    include: { merchant: true },
    take: 50,
  });
  for (const p of unconfirmed) {
    const signature = p.txHash as string;
    const out = await checkTransfer(
      signature,
      p.lastValidBlockHeight as number,
    ).catch(() => "pending" as const);
    await applyOutcome(p, signature, out);
  }
}

export function startSettlementWorker(intervalMs = 15_000) {
  let running = false;
  setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await reconcile();
    } catch (err) {
      console.error("[reconcile]", err);
    } finally {
      running = false;
    }
  }, intervalMs).unref();
}
