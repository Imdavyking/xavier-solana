import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import { FIAT_BY_COUNTRY } from "../lib/region.js";
import { treasury } from "../lib/solana.js";
import { toMinor, usdcRate } from "../services/fx.js";
import { hasLiquidity } from "../services/liquidity.js";

const querySchema = z.object({
  amount: z
    .string()
    .regex(/^\d+(\.\d{1,6})?$/)
    .refine((v) => Number(v) > 0),
  currency: z.literal("usdc"),
  country: z
    .string()
    .length(2)
    .transform((s) => s.toUpperCase()),
});

export const quote = new Hono();

// Public, read-only price preview for the SDK pay button. Uses the same rate + rounding as /checkout,
// so the button price matches the confirmation sheet unless the (60s-cached) FX rate moves in between.
quote.get("/", zValidator("query", querySchema), async (c) => {
  const { amount, country } = c.req.valid("query");
  const region = FIAT_BY_COUNTRY[country];
  if (!region) return c.json({ error: { code: "unsupported_region" } }, 422);

  let rate: number;
  try {
    rate = await usdcRate(region.currency);
  } catch (err) {
    console.error("[quote] fx unavailable", err);
    return c.json({ error: { code: "fx_unavailable" } }, 503);
  }

  // Still return the price when we can't settle right now; `available: false` tells the SDK to show it but disable
  // the button. /checkout independently refuses (503 insufficient_liquidity) so nobody is charged.
  const available = await hasLiquidity(amount);

  c.header("Cache-Control", "public, max-age=30");
  return c.json({
    fiat: {
      currency: region.currency,
      amountMinor: toMinor(amount, rate, region.currency),
    },
    available,
    // Only present when unavailable — the address to send USDC to so the treasury can cover this quote.
    ...(available ? {} : { fundingAddress: treasury.publicKey.toBase58() }),
  });
});
