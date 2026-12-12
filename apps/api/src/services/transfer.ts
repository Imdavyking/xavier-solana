import {
  TokenAccountNotFoundError,
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAccount,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  PublicKey,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import bs58 from "bs58";
import {
  USDC_DECIMALS,
  connection,
  isSolanaAddress,
  treasury,
  treasuryAta,
  usdcMint,
} from "../lib/solana.js";
import { parseUnits } from "../lib/units.js";

/**
 * Solana USDC transfer primitives (no database): build and sign the treasury → merchant transfer, and find out
 * what became of a signed transfer. settlement.ts owns the payment state machine around these.
 */

/** Nothing moved and nothing is in flight: safe to try again later (e.g. the treasury needs topping up). */
export class RetryableSettlementError extends Error {}
/** Retrying can't help (e.g. the merchant's payout address is not a Solana address). */
export class PermanentSettlementError extends Error {}

/** Extra blocks past the blockhash's last valid height before we call a transfer dead (absorbs RPC lag). */
export const EXPIRY_MARGIN_BLOCKS = 30;

const MEMO_PROGRAM_ID = new PublicKey(
  "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
);

/** Fresh on-chain treasury USDC balance in base units. Used by settlement, which must never act on a stale number. */
export async function readTreasuryBalance(): Promise<bigint> {
  try {
    return (await getAccount(connection, treasuryAta)).amount;
  } catch (err) {
    if (err instanceof TokenAccountNotFoundError) return 0n; // no USDC account yet = nothing to pay with
    throw err;
  }
}

export async function buildTransfer(input: {
  paymentId: string;
  payoutAddress: string | null;
  amountUsdc: string;
}) {
  if (!input.payoutAddress || !isSolanaAddress(input.payoutAddress)) {
    throw new PermanentSettlementError("INVALID_PAYOUT_ADDRESS");
  }
  const merchant = new PublicKey(input.payoutAddress);
  const amount = parseUnits(input.amountUsdc, USDC_DECIMALS);
  if ((await readTreasuryBalance()) < amount) {
    throw new RetryableSettlementError("TREASURY_INSUFFICIENT_USDC");
  }

  // allowOwnerOffCurve: merchants may pay out to a multisig or other program-owned wallet.
  const merchantAta = getAssociatedTokenAddressSync(usdcMint, merchant, true);
  const { blockhash, lastValidBlockHeight } =
    await connection.getLatestBlockhash("confirmed");

  const tx = new Transaction({
    feePayer: treasury.publicKey,
    blockhash,
    lastValidBlockHeight,
  }).add(
    // Creates the merchant's USDC account on first payout (treasury pays the rent); no-op afterwards.
    createAssociatedTokenAccountIdempotentInstruction(
      treasury.publicKey,
      merchantAta,
      merchant,
      usdcMint,
    ),
    createTransferCheckedInstruction(
      treasuryAta,
      usdcMint,
      merchantAta,
      treasury.publicKey,
      amount,
      USDC_DECIMALS,
    ),
    // Lets the merchant match the transfer to their order on any explorer.
    new TransactionInstruction({
      programId: MEMO_PROGRAM_ID,
      keys: [],
      data: Buffer.from(`xavier:${input.paymentId}`),
    }),
  );
  tx.sign(treasury);
  return {
    tx,
    signature: bs58.encode(tx.signature as Uint8Array),
    lastValidBlockHeight,
  };
}

export type Outcome = "success" | "failed" | "expired" | "pending";

/** Where did a signed transfer end up? "expired" means it can never land, so paying again is safe. */
export async function checkTransfer(
  signature: string,
  lastValidBlockHeight: number,
): Promise<Outcome> {
  // Read the height BEFORE the status: if the chain is already past expiry when we look,
  // nothing can land afterwards, so a missing status really means "never landed".
  const height = await connection.getBlockHeight("confirmed");
  const { value } = await connection.getSignatureStatuses([signature], {
    searchTransactionHistory: true,
  });
  const status = value[0];
  if (status) {
    if (status.err) return "failed";
    return status.confirmationStatus === "confirmed" ||
      status.confirmationStatus === "finalized"
      ? "success"
      : "pending";
  }
  return height > lastValidBlockHeight + EXPIRY_MARGIN_BLOCKS
    ? "expired"
    : "pending";
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function awaitTransfer(
  signature: string,
  lastValidBlockHeight: number,
  timeoutMs: number,
  pollMs = 1_500,
): Promise<Outcome> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const out = await checkTransfer(signature, lastValidBlockHeight).catch(
      () => "pending" as const,
    );
    if (out !== "pending" || Date.now() >= deadline) return out;
    await sleep(pollMs);
  }
}
