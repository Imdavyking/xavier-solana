import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../lib/env.js";

const BASE = "https://api.paystack.co";

export async function initializeTransaction(input: {
  email: string;
  amountMinor: number;
  reference: string;
  metadata?: Record<string, unknown>;
}) {
  const res = await fetch(`${BASE}/transaction/initialize`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      email: input.email,
      amount: input.amountMinor,
      currency: "NGN",
      reference: input.reference,
      metadata: input.metadata,
    }),
  });
  const json = (await res.json()) as { status: boolean; message: string; data?: { access_code: string } };
  if (!res.ok || !json.status || !json.data) throw new Error(`PAYSTACK_INIT_FAILED: ${json.message}`);
  return { accessCode: json.data.access_code };
}

export function verifySignature(rawBody: string, signature: string | undefined): boolean {
  if (!signature) return false;
  const expected = createHmac("sha512", env.PAYSTACK_SECRET_KEY).update(rawBody).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}
