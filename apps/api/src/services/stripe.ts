import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../lib/env.js";

const BASE = "https://api.stripe.com/v1/payment_intents";

/** Creates the PaymentIntent, or re-prices the existing one so a payment never has two chargeable intents. */
export async function upsertPaymentIntent(input: {
  intentId: string | null;
  email: string;
  amountMinor: number;
  paymentId: string;
  merchantId: string;
}) {
  const body = new URLSearchParams({
    amount: String(input.amountMinor),
    receipt_email: input.email,
    "metadata[paymentId]": input.paymentId,
    "metadata[merchantId]": input.merchantId,
  });
  const headers: Record<string, string> = {
    Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
    "Content-Type": "application/x-www-form-urlencoded",
  };
  if (!input.intentId) {
    body.set("currency", "usd");
    body.set("automatic_payment_methods[enabled]", "true");
    body.set("automatic_payment_methods[allow_redirects]", "never");
    headers["Idempotency-Key"] = `xavier-${input.paymentId}`;
  }
  const res = await fetch(input.intentId ? `${BASE}/${input.intentId}` : BASE, {
    method: "POST",
    headers,
    body,
  });
  const json = (await res.json()) as {
    id?: string;
    client_secret?: string;
    error?: { message?: string };
  };
  if (!res.ok || !json.id || !json.client_secret)
    throw new Error(`STRIPE_INTENT_FAILED: ${json.error?.message}`);
  return { intentId: json.id, clientSecret: json.client_secret };
}

export function verifyStripeSignature(
  rawBody: string,
  header: string | undefined,
): boolean {
  if (!header || !env.STRIPE_WEBHOOK_SECRET) return false;
  const parts = header.split(",").map((p) => p.split("="));
  const t = parts.find(([k]) => k === "t")?.[1];
  if (!t || !(Math.abs(Date.now() / 1000 - Number(t)) <= 300)) return false;
  const expected = Buffer.from(
    createHmac("sha256", env.STRIPE_WEBHOOK_SECRET)
      .update(`${t}.${rawBody}`)
      .digest("hex"),
  );
  return parts.some(([k, v]) => {
    if (k !== "v1" || !v) return false;
    const got = Buffer.from(v);
    return got.length === expected.length && timingSafeEqual(expected, got);
  });
}
