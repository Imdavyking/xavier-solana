export interface XavierConfig {
  publishableKey: string;
  /** Defaults to the hosted Xavier API. */
  apiUrl?: string;
  /** Override detected country (ISO 3166-1 alpha-2). Defaults to the browser locale region. */
  country?: string;
}

export interface PayItem {
  currency: "usdc";
  /** Decimal string, e.g. "2" or "2.50". */
  amount: string;
  reference?: string;
  metadata?: Record<string, string>;
}

/** Create the payment server-side with your secret key, then pass its id here. */
export interface PayWithIdInput {
  paymentId: string;
}

export interface Quote {
  /** USDC amount being quoted, as a decimal string. */
  amount: string;
  fiat: { currency: string; amountMinor: number };
  /** Ready-to-display price, e.g. "₦35,000". */
  formatted: string;
  /** False when Xavier can't settle this payment right now. Show the price but don't let the buyer pay. */
  available: boolean;
}

export type PaymentStatus =
  | "PENDING"
  | "AWAITING_PAYMENT"
  | "PAID"
  | "SETTLING"
  | "SETTLED"
  | "FAILED";

export interface PaymentResult {
  id: string;
  status: PaymentStatus;
  txHash: string | null;
}

export type XavierErrorCode =
  | "UNSUPPORTED_REGION"
  | "TEMPORARILY_UNAVAILABLE"
  | "USER_CANCELLED"
  | "WALLET_FAILED"
  | "API_ERROR"
  | "TIMEOUT"
  | "PAYMENT_FAILED";

export class XavierError extends Error {
  constructor(
    public code: XavierErrorCode,
    message?: string,
  ) {
    super(message ?? code);
    this.name = "XavierError";
  }
}
