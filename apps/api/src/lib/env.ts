import { z } from "zod";

/** Treat an empty `FOO=` line in .env the same as an unset variable. */
const optional = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((v) => (v === "" ? undefined : v), schema.optional());

export const env = z
  .object({
    PORT: z.coerce.number().default(8787),
    DATABASE_URL: z.string(),
    PAYSTACK_SECRET_KEY: z.string().startsWith("sk_"),
    // Stripe (US buyers). Leave unset to disable.
    // Guards the temporary GET /webhooks/_debug route (see routes/webhooks.ts). Unset = open, no auth at
    // all — fine while debugging locally, but set this (or remove the route) before a public deploy.
    WEBHOOK_DEBUG_KEY: optional(z.string().min(1)),
    STRIPE_SECRET_KEY: optional(z.string().startsWith("sk_")),
    STRIPE_PUBLISHABLE_KEY: optional(z.string().startsWith("pk_")),
    STRIPE_WEBHOOK_SECRET: optional(z.string().startsWith("whsec_")),
    WEB3AUTH_CLIENT_ID: z.string().min(1),

    // Solana + USDC settlement.
    SOLANA_CLUSTER: z.enum(["devnet", "mainnet-beta"]).default("devnet"),
    /** Defaults to the public RPC for the cluster. Use a dedicated RPC (Helius, Triton, ...) in production. */
    SOLANA_RPC_URL: optional(z.string().url()),
    /** Defaults to Circle's USDC mint for the cluster. */
    USDC_MINT: optional(z.string().min(32).max(44)),
    /** Treasury wallet: holds USDC (the payout float) and a little SOL for fees. Base58 secret key or a JSON byte array. */
    TREASURY_SECRET_KEY: z.string().min(1),

    // CoinGecko prices every fiat quote. With no key the keyless public API is used (about 5 calls/min: dev only).
    COINGECKO_API_KEY: optional(z.string().min(1)),
    /** "demo" for a free Demo key, "pro" for any paid plan (Analyst, Lite, ...). */
    COINGECKO_PLAN: z.enum(["demo", "pro"]).default("demo"),

    // Merchant dashboard: Google Identity Services client id + secret used to sign session cookies.
    GOOGLE_CLIENT_ID: z.string().min(1),
    SESSION_SECRET: z.string().min(32),
    PUBLIC_URL: z.string().url().default("http://localhost:8787"),
    FX_MARKUP_BPS: z.coerce.number().int().min(0).default(150),

    // "Pay with any token": buyers swap a Solana token they already hold straight into the treasury's USDC
    // account via Jupiter. Disabled (payments.ts refuses with token_pay_disabled) unless both are set.
    JUPITER_API_KEY: optional(z.string().min(1)),
    /** https://jup.ag — only used to build the "swap in your wallet" link on the safety-check response. */
    JUPITER_SWAP_BASE_URL: z.string().url().default("https://jup.ag/swap"),
    /** Minimum pool liquidity (USD) a token needs to be accepted for token-pay. Needs a paid CoinGecko plan to check. */
    TOKEN_MIN_LIQUIDITY_USD: z.coerce.number().min(0).default(10_000),
    /** Minimum pool age (hours) a token needs to be accepted for token-pay. */
    TOKEN_MIN_POOL_AGE_HOURS: z.coerce.number().min(0).default(24),
    /** Reject a token if its single largest (non-pool) holder owns more than this share of supply. */
    TOKEN_MAX_HOLDER_PCT: z.coerce.number().min(0).max(100).default(50),
  })
  .parse(process.env);
