import { XavierError } from "./types.js";

export interface WalletSession {
  /** The buyer's Web3Auth Solana address (base58). It identifies the buyer; they never hold SOL or USDC. */
  address: string;
  email: string;
}

/** Which Solana network the Xavier API settles on. Returned by `GET /v1/payments/config`. */
export interface SolanaNetwork {
  cluster: "devnet" | "mainnet-beta";
  /** Web3Auth chain id: 0x65 mainnet, 0x67 devnet. */
  chainId: string;
}

const RPC: Record<SolanaNetwork["cluster"], string> = {
  devnet: "https://api.devnet.solana.com",
  "mainnet-beta": "https://api.mainnet-beta.solana.com",
};

// The Wallet Standard surface we use: connect, then read the first account.
type WalletAccount = { address: string };
type StandardWallet = {
  accounts: readonly WalletAccount[];
  features: Record<string, unknown>;
};
type ConnectFeature = {
  connect(): Promise<{ accounts: readonly WalletAccount[] }>;
};

/** Web3Auth social login → embedded Solana wallet. Loaded lazily so the bundle cost is paid only at checkout. */
export async function connectWallet(
  clientId: string,
  solana: SolanaNetwork,
): Promise<WalletSession> {
  try {
    const {
      Web3Auth,
      WEB3AUTH_NETWORK,
      CHAIN_NAMESPACES,
      CONNECTOR_INITIAL_AUTHENTICATION_MODE,
    } = await import("@web3auth/modal");

    const w3a = new Web3Auth({
      clientId,
      web3AuthNetwork: WEB3AUTH_NETWORK.SAPPHIRE_DEVNET,
      chains: [
        {
          chainNamespace: CHAIN_NAMESPACES.SOLANA,
          chainId: solana.chainId,
          rpcTarget: RPC[solana.cluster],
          displayName:
            solana.cluster === "devnet" ? "Solana Devnet" : "Solana Mainnet",
          blockExplorerUrl: "https://explorer.solana.com",
          ticker: "SOL",
          tickerName: "Solana",
          logo: "https://cryptologos.cc/logos/solana-sol-logo.png",
        },
      ],
      defaultChainId: solana.chainId,
      // CONNECT_AND_SIGN waits for AUTHORIZED, which may never fire; CONNECT_ONLY settles on CONNECTED.
      initialAuthenticationMode:
        CONNECTOR_INITIAL_AUTHENTICATION_MODE.CONNECT_ONLY,
    } as never);

    await w3a.init();

    const connection = await w3a.connect();
    if (!connection) throw new Error("User cancelled or no provider returned");

    // v11: the Solana wallet (Wallet Standard) is on the connection.
    const wallet = (connection as { solanaWallet?: StandardWallet | null })
      .solanaWallet;
    if (!wallet) throw new Error("no Solana wallet");

    const info = await w3a.getUserInfo();
    // Accounts load on the first async wallet operation, so go through standard:connect.
    const connect = wallet.features["standard:connect"] as
      | ConnectFeature
      | undefined;
    const accounts = connect ? (await connect.connect()).accounts : wallet.accounts;
    const address = accounts[0]?.address;
    if (!address || !info.email) throw new Error("missing account or email");

    return { address, email: info.email };
  } catch (e) {
    console.error("connectWallet failed", e);
    throw new XavierError(
      "WALLET_FAILED",
      e instanceof Error ? e.message : undefined,
    );
  }
}
