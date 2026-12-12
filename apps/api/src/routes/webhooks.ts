import { Hono } from "hono";
import { env } from "../lib/env.js";
import { db } from "../lib/db.js";
import { verifySignature } from "../services/paystack.js";
import { settlePayment } from "../services/settlement.js";
import { verifyStripeSignature } from "../services/stripe.js";

export const webhooks = new Hono();

// ---- TEMPORARY debugging aid ------------------------------------------------------------------------
// In-memory (not persisted, not shared across instances) log of recent webhook deliveries, so you can
// inspect what actually arrived even when the hosting platform's own log viewer isn't cooperating.
// Remove this whole block (and the GET /_debug route below) before going live: it's unauthenticated
// unless WEBHOOK_DEBUG_KEY is set, and even then it echoes payment references/amounts.
interface DebugEntry {
  at: string;
  provider: "paystack" | "stripe";
  signatureOk: boolean;
  note: string;
}
const debugLog: DebugEntry[] = [];
function record(entry: Omit<DebugEntry, "at">) {
  debugLog.unshift({ at: new Date().toISOString(), ...entry });
  debugLog.length = Math.min(debugLog.length, 50);
}

webhooks.get("/_debug", (c) => {
  if (env.WEBHOOK_DEBUG_KEY && c.req.query("key") !== env.WEBHOOK_DEBUG_KEY) {
    return c.json({ error: { code: "not_authorized" } }, 401);
  }
  return c.json({ count: debugLog.length, entries: debugLog });
});
// ------------------------------------------------------------------------------------------------------

webhooks.post("/paystack", async (c) => {
  const raw = await c.req.text();
  const sigOk = verifySignature(raw, c.req.header("x-paystack-signature"));
  console.log(
    `[webhook paystack] received, signature ${sigOk ? "ok" : "INVALID"}, ` +
      `body: ${raw.slice(0, 500)}`,
  );
  if (!sigOk) {
    record({
      provider: "paystack",
      signatureOk: false,
      note: `invalid signature; body: ${raw.slice(0, 300)}`,
    });
    return c.json({ error: { code: "invalid_signature" } }, 401);
  }
  const evt = JSON.parse(raw) as {
    event: string;
    data: { reference: string; amount: number; currency: string };
  };
  if (evt.event !== "charge.success") {
    console.log(`[webhook paystack] ignoring event "${evt.event}"`);
    record({
      provider: "paystack",
      signatureOk: true,
      note: `ignored event "${evt.event}"`,
    });
    return c.json({ ok: true });
  }

  console.log(
    `[webhook paystack] charge.success for reference=${evt.data.reference} ` +
      `amount=${evt.data.amount} currency=${evt.data.currency}`,
  );
  const outcome = await confirmFiatPayment(
    evt.data.reference,
    evt.data.amount,
    evt.data.currency,
  );
  record({
    provider: "paystack",
    signatureOk: true,
    note: `charge.success reference=${evt.data.reference} amount=${evt.data.amount} ${evt.data.currency} -> ${outcome}`,
  });
  return c.json({ ok: true });
});

webhooks.post("/stripe", async (c) => {
  const raw = await c.req.text();
  const sigOk = verifyStripeSignature(raw, c.req.header("stripe-signature"));
  if (!sigOk) {
    record({
      provider: "stripe",
      signatureOk: false,
      note: `invalid signature; body: ${raw.slice(0, 300)}`,
    });
    return c.json({ error: { code: "invalid_signature" } }, 401);
  }
  const evt = JSON.parse(raw) as {
    type: string;
    data: {
      object: {
        amount_received: number;
        currency: string;
        metadata?: { paymentId?: string };
      };
    };
  };
  if (evt.type !== "payment_intent.succeeded") {
    record({
      provider: "stripe",
      signatureOk: true,
      note: `ignored event "${evt.type}"`,
    });
    return c.json({ ok: true });
  }

  const intent = evt.data.object;
  let outcome = "no paymentId in metadata";
  if (intent.metadata?.paymentId) {
    outcome = await confirmFiatPayment(
      intent.metadata.paymentId,
      intent.amount_received,
      intent.currency.toUpperCase(),
    );
  }
  record({
    provider: "stripe",
    signatureOk: true,
    note: `payment_intent.succeeded paymentId=${intent.metadata?.paymentId ?? "?"} amount=${intent.amount_received} ${intent.currency} -> ${outcome}`,
  });
  return c.json({ ok: true });
});

/** Shared by both providers: check the charge against the locked quote, then settle. Returns a short
 *  human-readable outcome string purely for logging/the debug route — never used for control flow. */
async function confirmFiatPayment(
  paymentId: string,
  amountMinor: number,
  currency: string,
): Promise<string> {
  const payment = await db.payment.findUnique({ where: { id: paymentId } });
  if (!payment) {
    const msg = `no payment found for id=${paymentId}`;
    console.error(`[webhook] ${msg}`);
    return msg;
  }
  if (payment.fiatAmountMinor == null) {
    const msg = `payment ${paymentId} has no locked fiat quote`;
    console.error(`[webhook] ${msg}`);
    return msg;
  }

  // Never trust the event blindly: amount and currency must match the locked quote.
  if (
    amountMinor < payment.fiatAmountMinor ||
    currency !== payment.fiatCurrency
  ) {
    const msg =
      `${paymentId} amount/currency mismatch: event=${amountMinor} ${currency}, ` +
      `expected>=${payment.fiatAmountMinor} ${payment.fiatCurrency}`;
    console.error(`[webhook] ${msg}`);
    await db.payment.updateMany({
      where: { id: payment.id, status: "AWAITING_PAYMENT" },
      data: { status: "FAILED", failureReason: "AMOUNT_MISMATCH" },
    });
    return msg;
  }

  const moved = await db.payment.updateMany({
    where: { id: payment.id, status: "AWAITING_PAYMENT" },
    // A fiat quote is pegged to USDC, so the USD value the buyer paid is simply the USDC amount owed
    // (payMethod itself was already stamped "paystack"/"stripe" when the checkout quote was created).
    data: { status: "PAID", usdValue: Number(payment.amountUsdc) },
  });
  if (moved.count === 1) {
    console.log(`[webhook] ${paymentId} -> PAID, settling`);
    void settlePayment(payment.id); // ack fast, settle async
    return "PAID, settling";
  }
  const msg = `not moved (current status=${payment.status}, likely already handled)`;
  console.log(`[webhook] ${paymentId} ${msg}`);
  return msg;
}
