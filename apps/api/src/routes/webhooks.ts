import { Hono } from "hono";
import { db } from "../lib/db.js";
import { verifySignature } from "../services/paystack.js";
import { settlePayment } from "../services/settlement.js";
import { verifyStripeSignature } from "../services/stripe.js";

export const webhooks = new Hono();

webhooks.post("/paystack", async (c) => {
  const raw = await c.req.text();
  if (!verifySignature(raw, c.req.header("x-paystack-signature"))) {
    return c.json({ error: { code: "invalid_signature" } }, 401);
  }
  const evt = JSON.parse(raw) as {
    event: string;
    data: { reference: string; amount: number; currency: string };
  };
  if (evt.event !== "charge.success") return c.json({ ok: true });

  await confirmFiatPayment(
    evt.data.reference,
    evt.data.amount,
    evt.data.currency,
  );
  return c.json({ ok: true });
});

webhooks.post("/stripe", async (c) => {
  const raw = await c.req.text();
  if (!verifyStripeSignature(raw, c.req.header("stripe-signature"))) {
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
  if (evt.type !== "payment_intent.succeeded") return c.json({ ok: true });

  const intent = evt.data.object;
  if (intent.metadata?.paymentId) {
    await confirmFiatPayment(
      intent.metadata.paymentId,
      intent.amount_received,
      intent.currency.toUpperCase(),
    );
  }
  return c.json({ ok: true });
});

/** Shared by both providers: check the charge against the locked quote, then settle. */
async function confirmFiatPayment(
  paymentId: string,
  amountMinor: number,
  currency: string,
) {
  const payment = await db.payment.findUnique({ where: { id: paymentId } });
  if (!payment || payment.fiatAmountMinor == null) return;

  // Never trust the event blindly: amount and currency must match the locked quote.
  if (
    amountMinor < payment.fiatAmountMinor ||
    currency !== payment.fiatCurrency
  ) {
    await db.payment.updateMany({
      where: { id: payment.id, status: "AWAITING_PAYMENT" },
      data: { status: "FAILED", failureReason: "AMOUNT_MISMATCH" },
    });
    return;
  }

  const moved = await db.payment.updateMany({
    where: { id: payment.id, status: "AWAITING_PAYMENT" },
    // A fiat quote is pegged to USDC, so the USD value the buyer paid is simply the USDC amount owed
    // (payMethod itself was already stamped "paystack"/"stripe" when the checkout quote was created).
    data: { status: "PAID", usdValue: Number(payment.amountUsdc) },
  });
  if (moved.count === 1) void settlePayment(payment.id); // ack fast, settle async
}
