import { createPublicClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { arbitrumSepolia } from "viem/chains";
import { env } from "./env.js";

export const chain = arbitrumSepolia;
export const transport = http(env.ARB_RPC_URL);
export const publicClient = createPublicClient({ chain, transport });

/**
 * Treasury is a plain EOA on purpose: it only holds USDG and signs EIP-3009 typed data off-chain
 * (USDG's authorization takes v/r/s, so a smart-account signer would not work). It needs no ETH:
 * Pimlico's paymaster pays all gas on the sponsored path.
 */
export const treasury = privateKeyToAccount(env.TREASURY_PRIVATE_KEY as `0x${string}`);

export const USDG = env.USDG_ADDRESS as `0x${string}`;
