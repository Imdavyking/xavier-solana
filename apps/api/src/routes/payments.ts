import { zValidator } from "@hono/zod-validator";
import { Transaction } from "@solana/web3.js";
import bs58 from "bs58";
import { Hono } from "hono";
import { z } from "zod";
import { requireKey, type AuthEnv } from "../lib/auth.js";
import { db } from "../lib/db.js";
import { env } from "../lib/env.js";
import { FIAT_BY_COUNTRY } from "../lib/region.js";
import {
  SOLANA_CHAIN_ID,
  USDC_DECIMALS,
  connection,
  isSolanaAddress,
  treasury,
  usdcMint,
} from "../lib/solana.js";
import { parseUnits } from "../lib/units.js";
import { onchainTokenPriceUsd, toMinor, usdcRate } from "../services/fx.js";
import {
  QUOTE_TTL_MS,
  buildSwapTransaction,
  getQuote,
  verifySignedSwap,
} from "../services/jupiter.js";
import { hasLiquidity } from "../services/liquidity.js";
import { initializeTransaction } from "../services/paystack.js";
import { settlePayment } from "../services/settlement.js";
import { checkTokenSafety } from "../services/tokenSafety.js";
import { upsertPaymentIntent } from "../services/stripe.js";
import { awaitTransfer } from "../services/transfer.js";

const createSchema = z.object({
  currency: z.literal("usdc"),
  amount: z
    .string()
    .regex(/^\d+(\.\d{1,6})?$/)
    .refine((v) => Number(v) > 0),
  reference: z.string().max(128).optional(),
  metadata: z.record(z.string()).optional(),
});

const checkoutSchema = z.object({
  /** The buyer's Web3Auth Solana address. Identifies the buyer; they never need to hold SOL or USDC. */
  payerAddress: z.string().refine(isSolanaAddress, "invalid_solana_address"),
  email: z.string().email(),
  country: z
    .string()
    .length(2)
    .transform((s) => s.toUpperCase()),
});

export const payments = new Hono<AuthEnv>();

// Merchant-authenticated: create a payment. Secret key = server-side (recommended);
// publishable key only if the merchant opted into client-set amounts.
payments.post("/", requireKey, zValidator("json", createSchema), async (c) => {
  const merchant = c.get("merchant");
  if (c.get("keyType") === "pk" && !merchant.allowClientAmounts) {
    return c.json({ error: { code: "client_amounts_disabled" } }, 403);
  }
  if (!merchant.payoutAddress)
    return c.json({ error: { code: "payout_address_required" } }, 403);
  // Merchants who set an Arbitrum (0x...) address before the move to Solana must enter a Solana one.
  if (!isSolanaAddress(merchant.payoutAddress))
    return c.json({ error: { code: "payout_address_invalid" } }, 403);
  const body = c.req.valid("json");
  try {
    const payment = await db.payment.create({
      data: {
        merchantId: merchant.id,
        merchantRef: body.reference,
        amountUsdc: body.amount,
        metadata: body.metadata,
      },
    });
    return c.json(
      {
        id: payment.id,
        status: payment.status,
        amount: payment.amountUsdc,
        currency: "usdc",
      },
      201,
    );
  } catch {
    return c.json({ error: { code: "duplicate_reference" } }, 409);
  }
});

// Public (payment id is an unguessable capability): SDK config + status polling.
payments.get("/config", (c) =>
  c.json({
    web3authClientId: env.WEB3AUTH_CLIENT_ID,
    supportedCountries: Object.keys(FIAT_BY_COUNTRY),
    solana: {
      cluster: env.SOLANA_CLUSTER,
      chainId: SOLANA_CHAIN_ID[env.SOLANA_CLUSTER],
    },
    // "Pay with any token" needs a Jupiter API key, and Jupiter only ever routes mainnet liquidity — there's
    // no devnet quote/swap support, so the option stays hidden on devnet regardless of the key being set.
    tokenPayEnabled:
      Boolean(env.JUPITER_API_KEY) && env.SOLANA_CLUSTER === "mainnet-beta",
  }),
);

payments.get("/:id", async (c) => {
  const p = await db.payment.findUnique({
    where: { id: c.req.param("id") },
    include: { merchant: { select: { name: true } } },
  });
  if (!p) return c.json({ error: { code: "not_found" } }, 404);
  return c.json({
    id: p.id,
    status: p.status,
    amount: p.amountUsdc,
    currency: "usdc",
    merchant: p.merchant.name,
    txHash: p.txHash,
    fiat: p.fiatAmountMinor
      ? { currency: p.fiatCurrency, amountMinor: p.fiatAmountMinor }
      : null,
  });
});

payments.post(
  "/:id/checkout",
  zValidator("json", checkoutSchema),
  async (c) => {
    const { payerAddress, email, country } = c.req.valid("json");
    const region = FIAT_BY_COUNTRY[country];
    if (!region) return c.json({ error: { code: "unsupported_region" } }, 422);

    const payment = await db.payment.findUnique({
      where: { id: c.req.param("id") },
      include: { merchant: true },
    });
    if (!payment) return c.json({ error: { code: "not_found" } }, 404);
    if (!["PENDING", "AWAITING_PAYMENT"].includes(payment.status)) {
      return c.json({ error: { code: "invalid_state" } }, 409);
    }

    // Refuse before the buyer is charged: if we can't pay the merchant, don't take the money.
    if (!(await hasLiquidity(payment.amountUsdc, payment.id))) {
      console.error(
        `[checkout ${payment.id}] refused: treasury cannot cover ${payment.amountUsdc} USDC`,
      );
      return c.json(
        {
          error: {
            code: "insufficient_liquidity",
            // The treasury's own public address — fund it with USDC on SOLANA_CLUSTER and retry.
            fundingAddress: treasury.publicKey.toBase58(),
          },
        },
        503,
      );
    }

    let rate: number;
    try {
      rate = await usdcRate(region.currency);
    } catch (err) {
      console.error(`[checkout ${payment.id}] fx unavailable`, err);
      return c.json({ error: { code: "fx_unavailable" } }, 503);
    }
    const amountMinor = toMinor(payment.amountUsdc, rate, region.currency);
    let accessCode: string | null = null;
    let stripeIntent: Awaited<ReturnType<typeof upsertPaymentIntent>> | null =
      null;
    if (region.provider === "stripe") {
      stripeIntent = await upsertPaymentIntent({
        intentId: payment.stripeIntentId,
        email,
        amountMinor,
        paymentId: payment.id,
        merchantId: payment.merchantId,
      });
    } else {
      ({ accessCode } = await initializeTransaction({
        email,
        amountMinor,
        reference: payment.id,
        metadata: { merchantId: payment.merchantId },
      }));
    }

    await db.payment.update({
      where: { id: payment.id },
      data: {
        status: "AWAITING_PAYMENT",
        fiatCurrency: region.currency,
        fiatAmountMinor: amountMinor,
        fxRate: rate,
        payerEmail: email,
        payerAddress,
        payMethod: region.provider, // "paystack" | "stripe"; confirmed once the webhook clears it
        paystackAccess: accessCode,
        stripeIntentId: stripeIntent?.intentId, // undefined keeps any earlier intent
      },
    });
    return c.json({
      accessCode,
      stripe: stripeIntent
        ? {
            clientSecret: stripeIntent.clientSecret,
            publishableKey: env.STRIPE_PUBLISHABLE_KEY,
          }
        : null,
      fiat: { currency: region.currency, amountMinor },
      provider: region.provider,
    });
  },
);

// ---- Pay with any token (Solana, via Jupiter) ------------------------------------------------------
//
// The buyer swaps a token they already hold straight into the treasury's USDC account, in one transaction
// they sign and pay the network fee for themselves. See services/jupiter.ts for why this needs no second,
// forwarding transaction, and services/tokenSafety.ts for what a token must pass before it's offered at all.

const tokenQuoteSchema = z.object({
  inputMint: z.string().refine(isSolanaAddress, "invalid_solana_address"),
  payerAddress: z.string().refine(isSolanaAddress, "invalid_solana_address"),
  slippageBps: z.coerce.number().int().min(1).max(500).default(100),
});

payments.post(
  "/:id/token-quote",
  zValidator("json", tokenQuoteSchema),
  async (c) => {
    if (!env.JUPITER_API_KEY || env.SOLANA_CLUSTER !== "mainnet-beta") {
      // Jupiter has no devnet deployment, so this never works outside mainnet-beta regardless of the key.
      return c.json({ error: { code: "token_pay_disabled" } }, 503);
    }
    const { inputMint, payerAddress, slippageBps } = c.req.valid("json");
    const payment = await db.payment.findUnique({
      where: { id: c.req.param("id") },
    });
    if (!payment) return c.json({ error: { code: "not_found" } }, 404);
    if (!["PENDING", "AWAITING_PAYMENT"].includes(payment.status)) {
      return c.json({ error: { code: "invalid_state" } }, 409);
    }
    if (!(await hasLiquidity(payment.amountUsdc, payment.id))) {
      return c.json(
        {
          error: {
            code: "insufficient_liquidity",
            fundingAddress: treasury.publicKey.toBase58(),
          },
        },
        503,
      );
    }

    const safety = await checkTokenSafety(inputMint);
    if (!safety.ok) {
      return c.json(
        { error: { code: "token_rejected", reasons: safety.reasons } },
        422,
      );
    }

    const requiredOut = parseUnits(payment.amountUsdc, USDC_DECIMALS);
    let quote: Awaited<ReturnType<typeof getQuote>>;
    let built: Awaited<ReturnType<typeof buildSwapTransaction>>;
    try {
      quote = await getQuote(inputMint, requiredOut, slippageBps);
      built = await buildSwapTransaction(payment.id, payerAddress, quote);
    } catch (err) {
      console.error(`[token-quote ${payment.id}] jupiter failed`, err);
      return c.json({ error: { code: "quote_unavailable" } }, 503);
    }

    await db.payment.update({
      where: { id: payment.id },
      data: {
        payToken: inputMint,
        payerAddress,
        payTokenQuoteBlockHeight: built.lastValidBlockHeight,
      },
    });

    return c.json({
      transaction: built.tx
        .serialize({ requireAllSignatures: false, verifySignatures: false })
        .toString("base64"),
      quote: {
        inputMint,
        estimatedInAmount: quote.inAmount,
        outAmount: quote.outAmount,
        priceImpactPct: quote.priceImpactPct,
      },
      expiresAt: Date.now() + QUOTE_TTL_MS,
    });
  },
);

payments.post(
  "/:id/token-submit",
  zValidator("json", z.object({ signedTransaction: z.string().min(1) })),
  async (c) => {
    const { signedTransaction } = c.req.valid("json");
    const payment = await db.payment.findUnique({
      where: { id: c.req.param("id") },
    });
    if (!payment) return c.json({ error: { code: "not_found" } }, 404);
    if (!["PENDING", "AWAITING_PAYMENT"].includes(payment.status)) {
      return c.json({ error: { code: "invalid_state" } }, 409);
    }
    if (payment.payTokenQuoteBlockHeight == null || !payment.payToken) {
      return c.json({ error: { code: "no_active_quote" } }, 409);
    }

    let tx: Transaction;
    try {
      tx = Transaction.from(Buffer.from(signedTransaction, "base64"));
      verifySignedSwap(tx, parseUnits(payment.amountUsdc, USDC_DECIMALS));
      if (!tx.verifySignatures()) throw new Error("INVALID_SIGNATURE");
    } catch (err) {
      console.error(`[token-submit ${payment.id}] rejected`, err);
      return c.json({ error: { code: "invalid_transaction" } }, 422);
    }

    // Recorded before broadcasting, same discipline as settlement.ts: whatever happens next, we can always
    // find out what became of this exact signature rather than guessing.
    const rawSig = tx.signatures[0]?.signature;
    if (!rawSig) return c.json({ error: { code: "invalid_transaction" } }, 422);
    const signature = bs58.encode(rawSig);

    try {
      await connection.sendRawTransaction(tx.serialize());
    } catch (err) {
      console.error(`[token-submit ${payment.id}] send rejected`, err);
      // Preflight failure: nothing was broadcast, so the quote is still usable if the buyer retries unchanged.
      // An actual network error falls through to awaitTransfer below, which resolves it from the signature.
    }

    const outcome = await awaitTransfer(
      signature,
      payment.payTokenQuoteBlockHeight,
      45_000,
    );
    if (outcome !== "success") {
      return c.json({ ok: false, outcome, signature }, 202);
    }

    const payerAddress = tx.feePayer!.toBase58();
    const moved = await db.payment.updateMany({
      where: {
        id: payment.id,
        status: { in: ["PENDING", "AWAITING_PAYMENT"] },
      },
      data: {
        status: "PAID",
        payMethod: "token",
        payerAddress,
        swapSignature: signature,
        payTokenQuoteBlockHeight: null,
      },
    });
    if (moved.count === 1) {
      void settlePayment(payment.id);
      void enrichTokenPaymentValue(
        payment.id,
        signature,
        payment.payToken,
        payerAddress,
      );
    }
    return c.json({ ok: true, status: "PAID", signature });
  },
);

/**
 * Best-effort, after the fact: price what the buyer actually spent, for the revenue report. Never blocks
 * settlement — if CoinGecko or the RPC is slow or unavailable, the row just keeps usdValue = amountUsdc
 * (see schema.prisma) until a human looks at it, same as a legacy pre-usdValue row would.
 */
async function enrichTokenPaymentValue(
  paymentId: string,
  signature: string,
  mint: string,
  payerAddress: string,
) {
  try {
    const parsed = await connection.getParsedTransaction(signature, {
      maxSupportedTransactionVersion: 0,
    });
    const spent = [...(parsed?.meta?.preTokenBalances ?? [])].find(
      (b) => b.owner === payerAddress && b.mint === mint,
    );
    const spentAfter = parsed?.meta?.postTokenBalances?.find(
      (b) => b.owner === payerAddress && b.mint === mint,
    );
    const amountSpent =
      spent && spentAfter
        ? spent.uiTokenAmount.uiAmount! - spentAfter.uiTokenAmount.uiAmount!
        : null;

    const priceUsd =
      mint === usdcMint.toBase58() ? 1 : await onchainTokenPriceUsd(mint);
    const usdValue = amountSpent != null ? amountSpent * priceUsd : undefined;

    await db.payment.update({
      where: { id: paymentId },
      data: {
        payTokenAmount: amountSpent?.toString(),
        ...(usdValue != null ? { usdValue } : {}),
      },
    });
  } catch (err) {
    console.error(`[token-pay ${paymentId}] value enrichment skipped`, err);
  }
}
