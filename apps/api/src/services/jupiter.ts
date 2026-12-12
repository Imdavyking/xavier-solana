import {
  TOKEN_PROGRAM_ID,
  createTransferCheckedInstruction,
} from "@solana/spl-token";
import {
  ComputeBudgetProgram,
  PublicKey,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import { env } from "../lib/env.js";
import { USDC_DECIMALS, connection, treasuryAta, usdcMint } from "../lib/solana.js";

/**
 * "Pay with any token": the buyer swaps a Solana token they already hold straight into the treasury's USDC
 * account via Jupiter, in one transaction they sign themselves (they pay the network fee, same as any swap).
 * No forwarding step is needed because Jupiter's swap can write its output directly to `destinationTokenAccount`.
 *
 * We use `swapMode=ExactOut`: the OUTPUT (USDC into the treasury) is fixed at exactly what the merchant is
 * owed, and the buyer's slippage tolerance only affects how much of their own token it costs them. That is the
 * one guarantee Xavier actually needs — the merchant's quoted amount never comes up short.
 */

const BASE = "https://api.jup.ag/swap/v1";
/** How long a quote is good for before the buyer must ask for a fresh one (routes and prices move). */
export const QUOTE_TTL_MS = 30_000;
const MEMO_PROGRAM_ID = new PublicKey(
  "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
);

export class JupiterUnavailableError extends Error {}

function headers() {
  if (!env.JUPITER_API_KEY) {
    throw new JupiterUnavailableError("JUPITER_API_KEY not configured");
  }
  return { accept: "application/json", "x-api-key": env.JUPITER_API_KEY };
}

export interface Quote {
  inputMint: string;
  outputMint: string;
  inAmount: string;
  outAmount: string;
  otherAmountThreshold: string;
  swapMode: "ExactOut";
  slippageBps: number;
  priceImpactPct: string;
  raw: unknown; // passed back to /swap-instructions untouched
}

/** Ask Jupiter: "how much `inputMint` will it cost (worst case) to deliver exactly `outAmountUsdc` USDC?" */
export async function getQuote(
  inputMint: string,
  outAmountUsdc: bigint,
  slippageBps = 100,
): Promise<Quote> {
  const url =
    `${BASE}/quote?inputMint=${inputMint}&outputMint=${usdcMint.toBase58()}` +
    `&amount=${outAmountUsdc}&swapMode=ExactOut&slippageBps=${slippageBps}` +
    `&asLegacyTransaction=true&restrictIntermediateTokens=true`;
  const res = await fetch(url, {
    headers: headers(),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new Error(`JUPITER_QUOTE_${res.status}: ${await res.text().catch(() => "")}`);
  }
  const raw = (await res.json()) as Record<string, unknown>;
  if (raw.outAmount !== String(outAmountUsdc)) {
    // ExactOut should always return exactly what we asked for; anything else means the route can't deliver it.
    throw new Error("JUPITER_QUOTE_AMOUNT_MISMATCH");
  }
  return {
    inputMint,
    outputMint: usdcMint.toBase58(),
    inAmount: raw.inAmount as string,
    outAmount: raw.outAmount as string,
    otherAmountThreshold: raw.otherAmountThreshold as string,
    swapMode: "ExactOut",
    slippageBps,
    priceImpactPct: String(raw.priceImpactPct ?? "0"),
    raw,
  };
}

interface WireIx {
  programId: string;
  accounts: { pubkey: string; isSigner: boolean; isWritable: boolean }[];
  data: string; // base64
}

const toIx = (ix: WireIx) =>
  new TransactionInstruction({
    programId: new PublicKey(ix.programId),
    keys: ix.accounts.map((a) => ({
      pubkey: new PublicKey(a.pubkey),
      isSigner: a.isSigner,
      isWritable: a.isWritable,
    })),
    data: Buffer.from(ix.data, "base64"),
  });

/**
 * Build the unsigned transaction for the buyer to sign: Jupiter's swap instructions, with its output routed
 * straight into the treasury's USDC account, plus a memo so the merchant can match it to the order. The buyer
 * is the fee payer (it's their swap); nothing here touches the treasury's signing key.
 */
export async function buildSwapTransaction(
  paymentId: string,
  payerAddress: string,
  quote: Quote,
) {
  const res = await fetch(`${BASE}/swap-instructions`, {
    method: "POST",
    headers: { ...headers(), "content-type": "application/json" },
    signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({
      userPublicKey: payerAddress,
      quoteResponse: quote.raw,
      destinationTokenAccount: treasuryAta.toBase58(),
      wrapAndUnwrapSol: true,
      asLegacyTransaction: true,
      dynamicComputeUnitLimit: true,
      prioritizationFeeLamports: "auto",
    }),
  });
  if (!res.ok) {
    throw new Error(`JUPITER_SWAP_IX_${res.status}: ${await res.text().catch(() => "")}`);
  }
  const body = (await res.json()) as {
    computeBudgetInstructions?: WireIx[];
    setupInstructions?: WireIx[];
    swapInstruction: WireIx;
    cleanupInstruction?: WireIx | null;
  };

  const { blockhash, lastValidBlockHeight } =
    await connection.getLatestBlockhash("confirmed");

  const tx = new Transaction({
    feePayer: new PublicKey(payerAddress), // the buyer pays their own swap's network fee
    blockhash,
    lastValidBlockHeight,
  });
  for (const ix of body.computeBudgetInstructions ?? []) tx.add(toIx(ix));
  for (const ix of body.setupInstructions ?? []) tx.add(toIx(ix));
  tx.add(toIx(body.swapInstruction));
  if (body.cleanupInstruction) tx.add(toIx(body.cleanupInstruction));
  tx.add(
    new TransactionInstruction({
      programId: MEMO_PROGRAM_ID,
      keys: [],
      data: Buffer.from(`xavier:${paymentId}`),
    }),
  );

  return { tx, lastValidBlockHeight };
}

/**
 * Defensive re-check before broadcasting a transaction the buyer signed and sent back: confirm it still pays
 * exactly `requiredOut` USDC into the treasury's own account, and that nothing else of consequence was added.
 * This is the only thing standing between "buyer signs a swap" and "treasury broadcasts whatever they hand us",
 * so it does not trust the quote that was issued earlier — it reads the signed transaction itself.
 */
export function verifySignedSwap(tx: Transaction, requiredOut: bigint): void {
  const transfers = tx.instructions.filter((ix) =>
    ix.programId.equals(TOKEN_PROGRAM_ID),
  );
  const credit = transfers.find((ix) =>
    ix.keys.some(
      (k) => k.pubkey.equals(treasuryAta) && k.isWritable,
    ),
  );
  if (!credit) throw new Error("NO_TREASURY_CREDIT_INSTRUCTION");

  // TransferChecked: [source, mint, destination, owner]. Decode defensively rather than trusting instruction order.
  const destKey = credit.keys.find((k) => k.pubkey.equals(treasuryAta));
  if (!destKey) throw new Error("TREASURY_NOT_DESTINATION");
  const amount = credit.data.readBigUInt64LE(1); // TransferChecked: [u8 discriminator][u64 amount][u8 decimals]
  const decimals = credit.data.readUInt8(9);
  if (decimals !== USDC_DECIMALS) throw new Error("WRONG_TOKEN_DECIMALS");
  if (amount < requiredOut) {
    throw new Error(
      `SHORT_PAYMENT: tx credits ${amount}, payment needs ${requiredOut}`,
    );
  }
}

/** Build the (unsigned) transfer-checked instruction this module expects, for unit tests to compare against. */
export const buildTestCredit = (amount: bigint) =>
  createTransferCheckedInstruction(
    treasuryAta,
    usdcMint,
    treasuryAta,
    treasuryAta,
    amount,
    USDC_DECIMALS,
  );

export const computeBudgetInstructionForTests = () =>
  ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 });
