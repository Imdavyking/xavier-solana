import { env } from "../lib/env.js";
import { minorDigits } from "../lib/units.js";

/**
 * Fiat prices come from CoinGecko (https://www.coingecko.com/en/api): `/simple/price` for USDC in the buyer's currency.
 * Anything on screen that is derived from these rates must carry "Data by CoinGecko API".
 */
const COIN_ID = "usd-coin";

/** Rates younger than this are served from memory (also keeps us well inside CoinGecko's rate limits). */
const FRESH_MS = 60_000;
/** If CoinGecko is down or rate-limiting us, keep quoting from the last good rate for this long. */
const STALE_MS = 15 * 60_000;

const cache = new Map<string, { at: number; price: number }>();
const inflight = new Map<string, Promise<number>>();

/**
 * The onchain endpoints (token price by contract, pools, top holders) need a paid plan (Basic or above), served
 * from pro-api.coingecko.com even on the cheapest paid tier. A Demo key or no key at all can't reach them.
 */
export const hasOnchainAccess = () =>
  Boolean(env.COINGECKO_API_KEY) && env.COINGECKO_PLAN === "pro";

function endpoint(): { base: string; headers: Record<string, string> } {
  if (env.COINGECKO_API_KEY && env.COINGECKO_PLAN === "pro") {
    return {
      base: "https://pro-api.coingecko.com/api/v3",
      headers: { "x-cg-pro-api-key": env.COINGECKO_API_KEY },
    };
  }
  return {
    base: "https://api.coingecko.com/api/v3",
    headers: env.COINGECKO_API_KEY
      ? { "x-cg-demo-api-key": env.COINGECKO_API_KEY }
      : {}, // keyless public API: must not send a key header
  };
}

/** A path like "/simple/price?ids=..." → parsed JSON. Shared by every CoinGecko call in the app. */
export async function coingeckoRequest(path: string): Promise<unknown> {
  const { base, headers } = endpoint();
  const res = await fetch(`${base}${path}`, {
    headers: { accept: "application/json", ...headers },
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) throw new Error(`COINGECKO_${res.status}`);
  return res.json();
}

async function fetchPrice(fiat: string): Promise<number> {
  const vs = fiat.toLowerCase();
  const json = (await coingeckoRequest(
    `/simple/price?ids=${COIN_ID}&vs_currencies=${vs}&precision=full`,
  ).catch((err) => {
    throw err instanceof Error && err.message.startsWith("COINGECKO_")
      ? new Error(`FX_UNAVAILABLE_${err.message.slice("COINGECKO_".length)}`)
      : err;
  })) as Record<string, Record<string, number>>;
  const price = json[COIN_ID]?.[vs];
  if (typeof price !== "number" || !(price > 0)) {
    throw new Error(`FX_UNSUPPORTED_${fiat}`);
  }
  return price;
}

/** What 1 USDC costs in `fiat` according to CoinGecko, cached briefly and de-duplicated across concurrent callers. */
async function usdcPrice(fiat: string): Promise<number> {
  const hit = cache.get(fiat);
  if (hit && Date.now() - hit.at < FRESH_MS) return hit.price;

  let pending = inflight.get(fiat);
  if (!pending) {
    pending = fetchPrice(fiat)
      .then((price) => {
        cache.set(fiat, { at: Date.now(), price });
        return price;
      })
      .finally(() => inflight.delete(fiat));
    inflight.set(fiat, pending);
  }
  try {
    return await pending;
  } catch (err) {
    if (hit && Date.now() - hit.at < STALE_MS) {
      console.error(`[fx] CoinGecko failed for ${fiat}, using a ${Math.round((Date.now() - hit.at) / 1000)}s-old rate`, err);
      return hit.price;
    }
    throw err;
  }
}

/** Fiat per 1 USDC with Xavier's markup applied. */
export async function usdcRate(fiat: string): Promise<number> {
  return (await usdcPrice(fiat)) * (1 + env.FX_MARKUP_BPS / 10_000);
}

/** USDC amount → fiat minor units (kobo, cents, ...), rounded up, using the currency's own number of decimals. */
export const toMinor = (usdc: string, rate: number, currency: string) =>
  Math.ceil(Number(usdc) * rate * 10 ** minorDigits(currency));

/**
 * What 1 USDC was worth in USD on a given day (CoinGecko's end-of-day snapshot), for backfilling the revenue
 * report on payments that predate `usdValue`. Not cached: this is a once-per-row backfill, not a hot path.
 */
export async function historicalUsdcUsd(date: Date): Promise<number> {
  const d = date.toISOString().slice(0, 10); // DD-MM-YYYY required by the endpoint
  const [y, m, day] = d.split("-");
  const json = (await coingeckoRequest(
    `/coins/${COIN_ID}/history?date=${day}-${m}-${y}&localization=false`,
  )) as { market_data?: { current_price?: Record<string, number> } };
  const price = json.market_data?.current_price?.usd;
  if (typeof price !== "number") throw new Error("FX_HISTORY_UNAVAILABLE");
  return price;
}

/**
 * Live USD price of a Solana SPL token (by mint), from CoinGecko's onchain data. Needs a paid plan
 * (see `hasOnchainAccess`); used to value "pay with any token" payments for the revenue report.
 */
export async function onchainTokenPriceUsd(mint: string): Promise<number> {
  const json = (await coingeckoRequest(
    `/onchain/simple/networks/solana/token_price/${mint}`,
  )) as { data?: { attributes?: { token_prices?: Record<string, string> } } };
  const price = Number(json.data?.attributes?.token_prices?.[mint]);
  if (!Number.isFinite(price) || price <= 0) {
    throw new Error("ONCHAIN_PRICE_UNAVAILABLE");
  }
  return price;
}
