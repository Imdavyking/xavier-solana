import { env } from "./env.js";

export type Provider = "paystack" | "stripe";
type Region = { currency: string; provider: Provider };

/** Countries Xavier can charge in, and the fiat currency / provider used for each. */
export const FIAT_BY_COUNTRY: Record<string, Region> = {
  NG: { currency: "NGN", provider: "paystack" },
};

// US is only offered once all three Stripe keys are set.
if (
  env.STRIPE_SECRET_KEY &&
  env.STRIPE_PUBLISHABLE_KEY &&
  env.STRIPE_WEBHOOK_SECRET
) {
  FIAT_BY_COUNTRY.US = { currency: "USD", provider: "stripe" };
}
