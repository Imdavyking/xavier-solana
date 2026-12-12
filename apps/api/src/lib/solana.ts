import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Connection, Keypair, PublicKey, clusterApiUrl } from "@solana/web3.js";
import bs58 from "bs58";
import { env } from "./env.js";

/** Circle's USDC mints. Both have 6 decimals. */
const MINTS = {
  "mainnet-beta": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  devnet: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
} as const;

/** Web3Auth's chain ids for Solana (SDK uses these to open the right network). */
export const SOLANA_CHAIN_ID = {
  "mainnet-beta": "0x65",
  devnet: "0x67",
} as const;

export const USDC_DECIMALS = 6;

export const connection = new Connection(
  env.SOLANA_RPC_URL ?? clusterApiUrl(env.SOLANA_CLUSTER),
  "confirmed",
);

export const usdcMint = new PublicKey(env.USDC_MINT ?? MINTS[env.SOLANA_CLUSTER]);

function loadKeypair(secret: string): Keypair {
  const s = secret.trim();
  const bytes = s.startsWith("[")
    ? Uint8Array.from(JSON.parse(s) as number[])
    : bs58.decode(s);
  return Keypair.fromSecretKey(bytes);
}

/**
 * The treasury pays every merchant. It holds the USDC float and a little SOL for transaction fees
 * (and for the one-off rent when a merchant's USDC account doesn't exist yet). Buyers never touch SOL or USDC.
 */
export const treasury = loadKeypair(env.TREASURY_SECRET_KEY);
export const treasuryAta = getAssociatedTokenAddressSync(
  usdcMint,
  treasury.publicKey,
);

/** Solana Explorer link for a transaction signature, on the cluster Xavier settles on. */
export const explorerTxUrl = (signature: string) =>
  `https://explorer.solana.com/tx/${signature}${
    env.SOLANA_CLUSTER === "mainnet-beta" ? "" : `?cluster=${env.SOLANA_CLUSTER}`
  }`;

/** True for a base58 string that decodes to a 32-byte public key. */
export function isSolanaAddress(value: string): boolean {
  try {
    return bs58.decode(value).length === 32;
  } catch {
    return false;
  }
}
