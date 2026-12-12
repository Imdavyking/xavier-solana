import { getMint } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";
import { env } from "../lib/env.js";
import { connection, usdcMint } from "../lib/solana.js";
import { coingeckoRequest, hasOnchainAccess } from "./fx.js";

/**
 * "Pay with any token": before a buyer is allowed to swap a token into USDC for a merchant, check it isn't a
 * scam. Three independent checks, each best-effort:
 *
 *  - Mint/freeze authority: read straight from the SPL mint account (Solana RPC, always available, free).
 *  - Pool liquidity and age: CoinGecko's onchain pools-by-token endpoint (needs a paid plan: Basic or above).
 *  - Holder concentration: CoinGecko's top-holders endpoint (needs Analyst or above; in Beta).
 *
 * The two CoinGecko checks degrade gracefully: if the account's plan can't reach them (401/403) or CoinGecko
 * has no data for the token, that check is reported "unknown" rather than failing the whole gate. Only a check
 * that actually RAN and came back bad blocks the payment; "unknown" only adds a warning the caller can show.
 */

export interface SafetyCheck {
  liquidityUsd: number | null;
  poolAgeHours: number | null;
  topHolderPct: number | null;
  mintAuthorityRevoked: boolean | null;
  freezeAuthorityRevoked: boolean | null;
}

export interface SafetyVerdict {
  ok: boolean;
  degraded: boolean; // one or more checks came back "unknown" (plan too low, or no CoinGecko data)
  checks: SafetyCheck;
  reasons: string[]; // why `ok` is false (empty when ok)
  warnings: string[]; // informational: "unknown" checks, or facts worth surfacing even when ok
}

async function mintAuthorities(mint: string) {
  const info = await getMint(connection, new PublicKey(mint));
  return {
    mintAuthorityRevoked: info.mintAuthority === null,
    freezeAuthorityRevoked: info.freezeAuthority === null,
  };
}

/** The pool with the most liquidity for this token, if CoinGecko's onchain data covers it. */
async function biggestPool(network: string, mint: string) {
  if (!hasOnchainAccess()) return null;
  const json = await coingeckoRequest(
    `/onchain/networks/${network}/tokens/${mint}/pools?page=1&sort=h24_volume_usd_liquidity_desc`,
  );
  const pools = (json as { data?: { attributes: Record<string, unknown> }[] })
    .data;
  const top = pools?.[0]?.attributes;
  if (!top) return null;
  const liquidityUsd = Number(top.reserve_in_usd);
  const createdAt = top.pool_created_at
    ? new Date(top.pool_created_at as string)
    : null;
  return {
    liquidityUsd: Number.isFinite(liquidityUsd) ? liquidityUsd : null,
    poolAgeHours: createdAt
      ? (Date.now() - createdAt.getTime()) / 3_600_000
      : null,
  };
}

/** Share of supply held by the single largest wallet, excluding AMM pools/vaults (liquidity isn't "concentration"). */
async function topHolderShare(network: string, mint: string) {
  if (!hasOnchainAccess()) return null;
  const json = await coingeckoRequest(
    `/onchain/networks/${network}/tokens/${mint}/top_holders?holders=10`,
  );
  const holders = (
    json as {
      data?: { attributes?: { holders?: { label: string | null; percentage: string }[] } };
    }
  ).data?.attributes?.holders;
  if (!holders?.length) return null;
  const real = holders.filter(
    (h) => !/pool|vault|amm|lock|burn/i.test(h.label ?? ""),
  );
  const top = Number((real[0] ?? holders[0])!.percentage);
  return Number.isFinite(top) ? top : null;
}

/** `null` input means "that check couldn't run"; it never fails the gate on its own, only adds a warning. */
export async function checkTokenSafety(
  mint: string,
  network: "solana" = "solana",
): Promise<SafetyVerdict> {
  if (mint === usdcMint.toBase58()) {
    // Paying with USDC itself needs no swap or safety check.
    return {
      ok: true,
      degraded: false,
      checks: {
        liquidityUsd: null,
        poolAgeHours: null,
        topHolderPct: null,
        mintAuthorityRevoked: null,
        freezeAuthorityRevoked: null,
      },
      reasons: [],
      warnings: [],
    };
  }

  const [authorities, pool, holderPct] = await Promise.all([
    mintAuthorities(mint).catch((err) => {
      console.error(`[tokenSafety] mint lookup failed for ${mint}`, err);
      return null;
    }),
    biggestPool(network, mint).catch((err) => {
      console.error(`[tokenSafety] pool lookup failed for ${mint}`, err);
      return null;
    }),
    topHolderShare(network, mint).catch((err) => {
      console.error(`[tokenSafety] holders lookup failed for ${mint}`, err);
      return null;
    }),
  ]);

  const checks: SafetyCheck = {
    liquidityUsd: pool?.liquidityUsd ?? null,
    poolAgeHours: pool?.poolAgeHours ?? null,
    topHolderPct: holderPct,
    mintAuthorityRevoked: authorities?.mintAuthorityRevoked ?? null,
    freezeAuthorityRevoked: authorities?.freezeAuthorityRevoked ?? null,
  };

  const reasons: string[] = [];
  const warnings: string[] = [];

  if (checks.mintAuthorityRevoked === false) {
    reasons.push(
      "MINT_AUTHORITY_ACTIVE: the issuer can mint more supply at will.",
    );
  } else if (checks.mintAuthorityRevoked === null) {
    warnings.push("Could not read the mint authority.");
  }

  if (checks.freezeAuthorityRevoked === false) {
    reasons.push(
      "FREEZE_AUTHORITY_ACTIVE: the issuer can freeze any holder's tokens.",
    );
  } else if (checks.freezeAuthorityRevoked === null) {
    warnings.push("Could not read the freeze authority.");
  }

  if (checks.liquidityUsd !== null) {
    if (checks.liquidityUsd < env.TOKEN_MIN_LIQUIDITY_USD) {
      reasons.push(
        `LOW_LIQUIDITY: top pool has $${Math.round(checks.liquidityUsd).toLocaleString()}, below the $${env.TOKEN_MIN_LIQUIDITY_USD.toLocaleString()} minimum.`,
      );
    }
  } else if (!hasOnchainAccess()) {
    warnings.push(
      "Could not check pool liquidity (needs a CoinGecko Basic plan or above).",
    );
  } else {
    warnings.push("Could not check pool liquidity.");
  }

  if (checks.poolAgeHours !== null) {
    if (checks.poolAgeHours < env.TOKEN_MIN_POOL_AGE_HOURS) {
      reasons.push(
        `NEW_POOL: top pool is ${checks.poolAgeHours.toFixed(1)}h old, below the ${env.TOKEN_MIN_POOL_AGE_HOURS}h minimum.`,
      );
    }
  } else if (hasOnchainAccess()) {
    warnings.push("Could not check pool age.");
  }

  if (checks.topHolderPct !== null) {
    if (checks.topHolderPct > env.TOKEN_MAX_HOLDER_PCT) {
      reasons.push(
        `CONCENTRATED_SUPPLY: the largest wallet holds ${checks.topHolderPct.toFixed(1)}% of supply.`,
      );
    }
  } else {
    warnings.push(
      "Could not check holder concentration (needs a CoinGecko Analyst plan or above).",
    );
  }

  if (!pool && hasOnchainAccess()) {
    reasons.push("NO_POOL_FOUND: no tradable pool found for this token.");
  }

  return {
    ok: reasons.length === 0,
    degraded: warnings.length > 0,
    checks,
    reasons,
    warnings,
  };
}
