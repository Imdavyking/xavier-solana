import { randomBytes } from "node:crypto";
import { createSmartAccountClient } from "permissionless";
import { toSimpleSmartAccount } from "permissionless/accounts";
import { createPimlicoClient } from "permissionless/clients/pimlico";
import {
  BaseError, RpcRequestError, bytesToHex, encodeFunctionData, erc20Abi, getTypesForEIP712Domain, hashDomain,
  http, parseAbi, parseSignature, parseUnits, recoverMessageAddress,
} from "viem";
import { toAccount } from "viem/accounts";
import {
  createBundlerClient, entryPoint07Address, getUserOperationHash, type UserOperation,
} from "viem/account-abstraction";
import { USDG, chain, publicClient, treasury } from "../lib/chain.js";
import { env } from "../lib/env.js";

/**
 * Sponsored settlement (ERC-4337 + Pimlico paymaster).
 *
 * One UserOp, sent BY the payer's smart account, containing two calls:
 *   1. USDG.transferWithAuthorization(treasury → payerAccount)   (EIP-3009, signed offline by treasury)
 *   2. USDG.transfer(payerAccount → merchant)
 * On-chain the merchant sees USDG arriving from the payer's account. Gas is paid by Pimlico's paymaster;
 * the payer never holds ETH or USDG, and the treasury only spends USDG.
 *
 * The server builds the calls (client can't alter amount/recipient); the payer only signs the userOpHash.
 */

const ENTRY_POINT = { address: entryPoint07Address, version: "0.7" } as const;
export const sponsoredEnabled = Boolean(env.PIMLICO_API_KEY);

const usdgAbi = parseAbi([
  "function name() view returns (string)",
  "function DOMAIN_SEPARATOR() view returns (bytes32)",
  "function transferWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce,uint8 v,bytes32 r,bytes32 s)",
]);

const pimlicoUrl = () => `https://api.pimlico.io/v2/${chain.id}/rpc?apikey=${env.PIMLICO_API_KEY}`;

const pimlico = () =>
  createPimlicoClient({ transport: http(pimlicoUrl()), entryPoint: ENTRY_POINT });

const bundler = () => createBundlerClient({ chain, transport: http(pimlicoUrl()) });

/** Counterfactual account for an owner address. Signing methods throw: the owner's key never reaches the server. */
function smartAccountFor(owner: `0x${string}`) {
  const noSign = async () => { throw new Error("SERVER_CANNOT_SIGN_FOR_PAYER"); };
  return toSimpleSmartAccount({
    client: publicClient,
    entryPoint: ENTRY_POINT,
    owner: toAccount({ address: owner, signMessage: noSign, signTransaction: noSign, signTypedData: noSign }),
  });
}

export async function payerAccountAddress(owner: `0x${string}`) {
  return (await smartAccountFor(owner)).getAddress();
}

// ---- EIP-3009 funding authorization -------------------------------------------------------------

let domainCache: { name: string; version: string; chainId: number; verifyingContract: `0x${string}` } | null = null;

/** Resolve the token's EIP-712 domain and prove it matches the on-chain DOMAIN_SEPARATOR, so we never sign a dud. */
async function usdgDomain() {
  if (domainCache) return domainCache;
  const [name, separator] = await Promise.all([
    publicClient.readContract({ address: USDG, abi: usdgAbi, functionName: "name" }),
    publicClient.readContract({ address: USDG, abi: usdgAbi, functionName: "DOMAIN_SEPARATOR" }),
  ]);
  for (const version of ["1", "2"]) {
    const domain = { name, version, chainId: chain.id, verifyingContract: USDG };
    if (hashDomain({ domain, types: { EIP712Domain: getTypesForEIP712Domain({ domain }) } } as never) === separator) {
      return (domainCache = domain);
    }
  }
  throw new Error("USDG_EIP712_DOMAIN_MISMATCH (token may not support EIP-3009)");
}

async function signFundingAuthorization(to: `0x${string}`, value: bigint, validBefore: bigint) {
  const nonce = bytesToHex(randomBytes(32));
  const signature = await treasury.signTypedData({
    domain: await usdgDomain(),
    types: {
      TransferWithAuthorization: [
        { name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" },
        { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" },
      ],
    },
    primaryType: "TransferWithAuthorization",
    message: { from: treasury.address, to, value, validAfter: 0n, validBefore, nonce },
  });
  const { r, s, v, yParity } = parseSignature(signature);
  return { nonce, r, s, v: Number(v ?? BigInt(27 + (yParity ?? 0))) };
}

// ---- Prepare / submit ----------------------------------------------------------------------------

export interface PreparedSponsoredOp {
  payerAccount: `0x${string}`;
  userOpHash: `0x${string}`;
  /** JSON-safe (bigints encoded) so it can live in a Json column. */
  userOp: unknown;
  /** Unix seconds after which the op can no longer succeed (the funding authorization expires). */
  validBefore: number;
}

export async function prepareSponsoredOp(args: {
  owner: `0x${string}`;
  merchant: `0x${string}`;
  amount: string; // decimal USDG
}): Promise<PreparedSponsoredOp> {
  if (!sponsoredEnabled) throw new Error("SPONSORSHIP_DISABLED");
  const value = parseUnits(args.amount, env.USDG_DECIMALS);

  const treasuryBalance = await publicClient.readContract({
    address: USDG, abi: erc20Abi, functionName: "balanceOf", args: [treasury.address],
  });
  if (treasuryBalance < value) throw new Error("TREASURY_INSUFFICIENT_USDG");

  const account = await smartAccountFor(args.owner);
  const payerAccount = await account.getAddress();
  const validBefore = BigInt(Math.floor(Date.now() / 1000) + env.AUTH_VALIDITY_SECONDS);
  const auth = await signFundingAuthorization(payerAccount, value, validBefore);

  const pimlicoClient = pimlico();
  const client = createSmartAccountClient({
    account,
    chain,
    bundlerTransport: http(pimlicoUrl()),
    paymaster: pimlicoClient,
    paymasterContext: env.PIMLICO_SPONSORSHIP_POLICY_ID ? { sponsorshipPolicyId: env.PIMLICO_SPONSORSHIP_POLICY_ID } : undefined,
    userOperation: { estimateFeesPerGas: async () => (await pimlicoClient.getUserOperationGasPrice()).fast },
  });

  const op = await client.prepareUserOperation({
    calls: [
      { to: USDG, data: encodeFunctionData({
          abi: usdgAbi, functionName: "transferWithAuthorization",
          args: [treasury.address, payerAccount, value, 0n, validBefore, auth.nonce, auth.v, auth.r, auth.s],
      }) },
      { to: USDG, data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [args.merchant, value] }) },
    ],
  });

  const userOpHash = getUserOperationHash({
    chainId: chain.id,
    entryPointAddress: ENTRY_POINT.address,
    entryPointVersion: ENTRY_POINT.version,
    userOperation: { ...op, signature: "0x" } as UserOperation<"0.7">,
  });
  return { payerAccount, userOpHash, userOp: encodeOp(op), validBefore: Number(validBefore) };
}

/** True iff `signature` is the owner's signature over `userOpHash` (SimpleAccount: EIP-191 over the raw hash). */
export async function isValidOwnerSignature(owner: `0x${string}`, userOpHash: `0x${string}`, signature: `0x${string}`) {
  try {
    const recovered = await recoverMessageAddress({ message: { raw: userOpHash }, signature });
    return recovered.toLowerCase() === owner.toLowerCase();
  } catch {
    return false;
  }
}

export async function sendSignedOp(userOp: unknown, signature: `0x${string}`) {
  return bundler().sendUserOperation({
    ...(decodeOp(userOp) as UserOperation<"0.7">),
    signature,
    entryPointAddress: ENTRY_POINT.address,
  });
}

export type OpOutcome =
  | { state: "success"; txHash: `0x${string}` }
  | { state: "reverted" }
  | { state: "pending" };

/** Wait up to `timeoutMs` for inclusion. `reverted` means nothing moved on-chain (the batch is atomic). */
export async function awaitOp(userOpHash: `0x${string}`, timeoutMs: number): Promise<OpOutcome> {
  try {
    const r = await bundler().waitForUserOperationReceipt({ hash: userOpHash, timeout: timeoutMs, pollingInterval: 1500 });
    return r.success ? { state: "success", txHash: r.receipt.transactionHash } : { state: "reverted" };
  } catch {
    return { state: "pending" };
  }
}

/** Non-blocking receipt lookup, for the reconciler. */
export async function lookupOp(userOpHash: `0x${string}`): Promise<OpOutcome> {
  try {
    const r = await bundler().getUserOperationReceipt({ hash: userOpHash });
    return r.success ? { state: "success", txHash: r.receipt.transactionHash } : { state: "reverted" };
  } catch {
    return { state: "pending" };
  }
}

/**
 * A definitive bundler/paymaster rejection means the op was NOT accepted, so a direct-transfer fallback is safe.
 * Anything else (network error, timeout) is ambiguous: the op may have been accepted.
 */
export const isDefinitiveRejection = (err: unknown) =>
  err instanceof BaseError && Boolean(err.walk((e) => e instanceof RpcRequestError));

// ---- bigint-safe JSON ----------------------------------------------------------------------------

const encodeOp = (op: unknown) =>
  JSON.parse(JSON.stringify(op, (_, v) => (typeof v === "bigint" ? { __bn: v.toString() } : v)));
const decodeOp = (op: unknown) =>
  JSON.parse(JSON.stringify(op), (_, v) => (v && typeof v === "object" && "__bn" in v ? BigInt(v.__bn) : v));
