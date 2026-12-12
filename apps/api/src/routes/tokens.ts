import { Hono } from "hono";
import { isSolanaAddress } from "../lib/solana.js";
import { checkTokenSafety } from "../services/tokenSafety.js";
import { env } from "../lib/env.js";

export const tokens = new Hono();

/**
 * Public, read-only pre-check: lets the SDK (or anyone) ask "would Xavier accept this token for payment?"
 * before the buyer commits to a quote. Safe to call for any mint, not just ones tied to a payment.
 */
tokens.get("/:mint/safety", async (c) => {
  const mint = c.req.param("mint");
  if (!isSolanaAddress(mint)) {
    return c.json({ error: { code: "invalid_mint" } }, 422);
  }
  const verdict = await checkTokenSafety(mint);
  return c.json({
    mint,
    tokenPayEnabled: Boolean(env.JUPITER_API_KEY),
    ...verdict,
  });
});
