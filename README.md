# Xavier

Accept USDC on Solana from customers who pay in their local currency. Customers log in with Web3Auth, see the price in their own currency (priced with live CoinGecko data), and pay by card or bank through **Paystack** (Nigeria, NGN) or **Stripe** (United States, USD). Xavier settles USDC to the merchant on-chain.

## Problem

Merchants who want dollar-denominated, on-chain revenue have a hard time getting it from ordinary customers:

- **Customers pay in local currency.** Most buyers hold naira or dollars in a bank account or on a card. They don't hold stablecoins, and asking them to buy some first loses the sale.
- **Wallets and gas are a wall.** Paying on-chain means installing a wallet, managing keys and holding SOL for fees before a single transfer works.
- **Merchants carry the integration burden.** Accepting card or bank payments, converting the money, and then paying out on-chain means stitching together a payment processor, an FX source and a settlement flow, and handling every failure in between.

## Solution

Xavier sits between the buyer's local payment and the merchant's on-chain payout:

- The buyer logs in with email or Google (Web3Auth), sees the price in their own currency, and pays with a normal card or bank payment through Paystack (NGN) or Stripe (USD).
- Prices come from [CoinGecko](https://www.coingecko.com/en/api): the live USDC price in the buyer's currency, locked for the payment.
- The buyer never holds SOL or USDC. Xavier's treasury pays the network fee.
- Once the payment clears, Xavier sends USDC to the merchant's Solana wallet, exactly once, even across crashes and retries.
- Merchants integrate with one SDK call or a drop-in pay button and get paid in USDC.

## Repo layout

| Path           | What it is                                                              |
| -------------- | ----------------------------------------------------------------------- |
| `apps/api`     | Hono API: payments, quotes, webhooks, settlement worker, dashboard API. |
| `apps/web`     | Merchant site and dashboard (Vite + React).                             |
| `apps/store`   | Demo store that uses the SDK.                                           |
| `packages/sdk` | `@xaviersdk/sdk`: pay button and checkout flow for merchants.           |

## Run

```bash
yarn install
cp apps/api/.env.example apps/api/.env   # fill values (incl. TREASURY_SECRET_KEY, GOOGLE_CLIENT_ID, SESSION_SECRET)
yarn workspace @xavier/api db:push
yarn workspace @xavier/api seed         # prints pk/sk
yarn dev:api
```

`PAYSTACK_SECRET_KEY` is required even if you only plan to sell in the US. Stripe is optional (see below).

### Fund the treasury

The treasury is the wallet that pays merchants. It holds the USDC float and a little SOL for fees.

1. Create a key: `solana-keygen new --outfile treasury.json`, then paste the file's contents (or the base58 secret key) into `TREASURY_SECRET_KEY`.
2. Devnet SOL: `solana airdrop 2 <treasury address> --url devnet`.
3. Devnet USDC: [faucet.circle.com](https://faucet.circle.com), choose Solana Devnet and the treasury address.

Checkout refuses new payments when the treasury can't cover them, so nobody is charged for a payment Xavier can't settle. For mainnet, set `SOLANA_CLUSTER=mainnet-beta` and a dedicated `SOLANA_RPC_URL`.

## Pricing with CoinGecko

Every quote is the live USDC price in the buyer's currency from CoinGecko's `/simple/price` endpoint (coin id `usd-coin`), plus Xavier's markup (`FX_MARKUP_BPS`, default 1.5%).

- Rates are cached for 60 seconds, and concurrent requests for the same currency share one call. If CoinGecko is down or rate-limiting, the last good rate is used for up to 15 minutes before quotes fail.
- Amounts use each currency's own number of decimals (2 for NGN and USD, 0 for JPY, and so on).
- Set `COINGECKO_API_KEY` with `COINGECKO_PLAN=demo` for a free Demo key, or `COINGECKO_PLAN=pro` for a paid plan. With no key the keyless public API is used, which allows about 5 calls a minute and is for development only.
- Anything that shows a CoinGecko-derived price carries "Data by CoinGecko API": the pay button, the confirmation sheet and the site footer.
- CoinGecko prices many more currencies than Xavier can collect in. A country is offered once it has an entry in `apps/api/src/lib/region.ts` with a payment provider that can charge in that currency.

## Payment providers

The buyer's country decides the currency and provider. The SDK detects it from the browser locale (override with `country: "US"` in the `Xavier` config), and the API rejects unsupported countries with `unsupported_region`.

| Country | Currency | Provider | Enabled when                          |
| ------- | -------- | -------- | ------------------------------------- |
| NG      | NGN      | Paystack | Always                                |
| US      | USD      | Stripe   | All three Stripe env vars are set     |

### Paystack

Set `PAYSTACK_SECRET_KEY`, then point Paystack's webhook at `POST /webhooks/paystack` (event `charge.success`).

### Stripe

Set all three in `apps/api/.env`:

```bash
STRIPE_SECRET_KEY=sk_test_...
STRIPE_PUBLISHABLE_KEY=pk_test_...
STRIPE_WEBHOOK_SECRET=whsec_...
```

If any one is missing, the US is not offered and Stripe is skipped entirely.

1. In the Stripe dashboard, add a webhook endpoint at `<API URL>/webhooks/stripe` for the `payment_intent.succeeded` event. Copy its signing secret into `STRIPE_WEBHOOK_SECRET`.
2. For local development, forward events with the Stripe CLI and use the `whsec_...` it prints:

   ```bash
   stripe listen --forward-to localhost:8787/webhooks/stripe
   ```

3. Test with card `4242 4242 4242 4242`, any future expiry, any CVC.

How it works:

- `POST /v1/payments/:id/checkout` creates (or re-prices) a single PaymentIntent in USD for the payment and returns its `clientSecret` and your publishable key. A payment never has two chargeable intents.
- The SDK opens a card modal using Stripe Elements and confirms the payment in place (no redirects).
- The webhook verifies Stripe's signature (HMAC-SHA256, 5-minute tolerance), then checks the amount received against the locked quote and the currency. A mismatch marks the payment `FAILED` with `AMOUNT_MISMATCH`. Otherwise the payment moves to `PAID` and settlement starts.
- Paystack and Stripe share the same confirmation and settlement path.

Stripe's minimum USD charge is $0.50, so very small USDC amounts can't be paid with a US card.

## Pay with any token (Solana)

Buyers aren't limited to the local-currency rails: they can also pay by swapping a Solana token they already hold straight into the treasury's USDC account, in one wallet-signed transaction. This needs a [Jupiter](https://dev.jup.ag) API key; the feature (and the "pay with any token" option in the SDK) is off until `JUPITER_API_KEY` is set. **Jupiter only routes mainnet liquidity — there's no devnet support** — so this also stays off unless `SOLANA_CLUSTER=mainnet-beta`, even with a key configured.

1. `GET /v1/tokens/:mint/safety` — a public, read-only pre-check. Lets the SDK show whether a token is accepted before the buyer commits to anything.
2. `POST /v1/payments/:id/token-quote` — runs the same safety gate, then asks Jupiter for a quote and returns an unsigned transaction for the buyer to sign. Uses `swapMode=ExactOut`, so the merchant's owed USDC amount is fixed; only the buyer's own slippage floats.
3. `POST /v1/payments/:id/token-submit` — the buyer posts back their signed transaction. Xavier re-verifies it actually credits the treasury's own USDC account for at least the owed amount (never trusting the quote blindly), broadcasts it, and waits for confirmation. On success the payment settles to the merchant exactly like any other payment.

The buyer pays their own transaction's network fee; the treasury's signing key is never involved in the swap itself.

### Token safety gate

Before a token is offered for "pay with any token," Xavier checks it isn't a scam:

| Check                      | Source                                  | Needs                       |
| --------------------------- | ---------------------------------------- | ---------------------------- |
| Mint/freeze authority revoked | Solana RPC (`getMint`)                 | Nothing — always runs        |
| Pool liquidity and age      | CoinGecko onchain pools-by-token         | CoinGecko paid plan (Basic+) |
| Holder concentration        | CoinGecko onchain top-holders            | CoinGecko Analyst plan       |

Thresholds are configurable (`TOKEN_MIN_LIQUIDITY_USD`, `TOKEN_MIN_POOL_AGE_HOURS`, `TOKEN_MAX_HOLDER_PCT`). Without a paid CoinGecko plan, the gate still runs the free mint/freeze-authority check and clearly marks the rest as unchecked rather than silently skipping them or failing closed.

## Revenue report and weekly digest

- `GET /api/dashboard/report.csv` — every settled payment with its USD value, downloadable as CSV. Rows from before `usdValue` existed are backfilled once (and cached) from CoinGecko's historical USDC price for that day.
- `GET /api/dashboard/digest` — a 7-day summary (count, total USDC, total USD, breakdown by payment method, biggest single payment) with a plain-language one-paragraph summary, built on the same data as the report.

Both require a dashboard session and cover only the signed-in merchant's own payments.

## Merchant usage

```ts
import { Xavier } from "@xaviersdk/sdk";
const xavier = new Xavier({ publishableKey: "xv_pk_..." });
const result = await xavier.pay({ currency: "usdc", amount: "2" });
```

Recommended in production: create the payment server-side with your secret key (`POST /v1/payments`) and call `xavier.pay({ paymentId })`.

Merchants set a **Solana wallet address** as their payout address in the dashboard. Payments can't be created until one is set.

## Settlement on Solana

When a payer clears the local-currency payment, the treasury sends USDC to the merchant in **one Solana transaction**:

1. Create the merchant's USDC token account if it doesn't exist yet (idempotent; the treasury pays the rent).
2. `transferChecked` USDC from the treasury to the merchant.
3. A memo `xavier:<paymentId>`, so the merchant can match the transfer to an order on any explorer.

The treasury is the fee payer, so neither the buyer nor the merchant needs SOL. The payment's `txHash` is the transaction signature, and the dashboard links it to Solana Explorer.

**The merchant is paid exactly once.** A Solana transaction is valid only until its blockhash expires. Xavier signs the transfer, records its signature and expiry on the payment _before_ broadcasting, then watches that signature. After a crash or a network failure the reconciler looks the signature up: if it landed the payment is settled, and only once the expiry has safely passed (so it can never land) is a new transfer made. If the treasury is out of USDC or SOL, the payment stays `PAID` and is retried for up to 48 hours before being marked `FAILED` for manual handling.

## Merchant site and dashboard (`apps/web`)

A landing page, Google sign-in, and a dashboard where merchants get their API keys, set a payout address and see payments.

- **Sign-in:** Google Identity Services. The API verifies the Google ID token (issuer, audience, verified email) and sets its own `httpOnly` session cookie. Dashboard routes live under `/api/dashboard`, same-origin only, with a CSRF header on writes.
- **Keys:** the publishable key is created at sign-up. Secret keys are created or rolled from the dashboard, shown once and stored hashed. Payments can't be created until a payout address is set.
- **Google setup:** Google Cloud Console → Credentials → OAuth client (Web). Add `http://localhost:5173` and your `PUBLIC_URL` as authorized JavaScript origins, then set `GOOGLE_CLIENT_ID` and `SESSION_SECRET` (`openssl rand -hex 32`).

```bash
yarn workspace @xavier/api db:push   # re-run after pulling schema changes
yarn dev:api                         # API on :8787
yarn workspace @xavier/web dev       # site on :5173 (proxies /api to :8787)
```

Production: `yarn workspace @xavier/web build`; the API serves `apps/web/dist` itself, so site and API share one origin.
Merchants created earlier by the seed script can sign in with Google using the same email.

## Upgrading from the Arbitrum version

- **Env:** remove `ARB_RPC_URL`, `USDG_ADDRESS`, `USDG_DECIMALS`, `TREASURY_PRIVATE_KEY`, `PIMLICO_*` and `AUTH_VALIDITY_SECONDS`. Add `TREASURY_SECRET_KEY`, and optionally `SOLANA_CLUSTER`, `SOLANA_RPC_URL`, `COINGECKO_API_KEY` and `COINGECKO_PLAN`. Production needs `SOLANA_CLUSTER=mainnet-beta`.
- **API and SDK:** the payment currency is now `"usdc"` instead of `"usdg"`, and `POST /v1/payments/:id/authorize` is gone (buyers no longer sign anything). This is a breaking change, shipped as `@xaviersdk/sdk` 0.3.0.
- **Merchants:** payout addresses entered as `0x…` Arbitrum addresses are rejected (`payout_address_invalid`). Each merchant has to enter a Solana address in the dashboard.
- **Database:** `yarn workspace @xavier/api db:push` adds `lastValidBlockHeight`. The old `amountUsdg` column is kept (the field is now `amountUsdc`, mapped to it), and the old ERC-4337 columns stay in the schema unused, so nothing is dropped. Existing payments keep their Arbitrum transaction hashes.

## What's new: pay-with-any-token, safety gate, revenue report, digest

On top of the Solana/USDC/CoinGecko port above, `db:push` also adds `payMethod`, `payToken`, `payTokenSymbol`, `payTokenAmount`, `swapSignature`, `usdValue` and `payTokenQuoteBlockHeight` to `Payment`. None of this is required to keep using Xavier as before — "pay with any token" stays off until `JUPITER_API_KEY` is set, and the report/digest endpoints are additive. See "Pay with any token" and "Revenue report and weekly digest" above, and add the optional vars in `apps/api/.env.example`'s new section if you want them.