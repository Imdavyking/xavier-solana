import {
  XavierError,
  type PayItem,
  type PayWithIdInput,
  type PaymentResult,
  type XavierErrorCode,
} from "./types.js";
import type { Xavier } from "./index.js";

export interface PayButtonOptions {
  xavier: Xavier;
  /** Either an inline item ({ currency: "usdc", amount }) or the id of a payment you created server-side. */
  payment: PayItem | PayWithIdInput;
  /** Build the button text from the formatted fiat price. Default: `Pay ₦35,000`. */
  label?: (price: string) => string;
  theme?: "dark" | "light";
  disabled?: boolean;
  /** Re-quote interval in ms while idle. Default 60s. Pass 0 to disable. */
  refreshMs?: number;
  onSuccess?: (result: PaymentResult) => void;
  /** Called for every failure, including USER_CANCELLED (which shows no message in the UI). */
  onError?: (error: XavierError) => void;
}

export interface PayButtonHandle {
  update(next: Partial<PayButtonOptions>): void;
  /** Re-fetch the fiat price now. */
  refresh(): Promise<void>;
  destroy(): void;
}

const MESSAGES: Record<XavierErrorCode, string> = {
  UNSUPPORTED_REGION: "Crypto payments aren't available in your region yet.",
  TEMPORARILY_UNAVAILABLE:
    "Payments are temporarily unavailable. Please try again later.",
  WALLET_FAILED: "Couldn't open your wallet. Please try again.",
  API_ERROR: "Something went wrong. Please try again.",
  TIMEOUT:
    "Still waiting for confirmation. Check the payment status before retrying.",
  PAYMENT_FAILED: "Payment failed. Please try again.",
  USER_CANCELLED: "",
};

const CSS = `
  :host{display:inline-block}
  *{box-sizing:border-box}
  button{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-width:200px;padding:13px 22px;border:1px solid transparent;border-radius:10px;
    font:600 15px/1.2 system-ui,-apple-system,"Segoe UI",sans-serif;cursor:pointer;transition:opacity .15s,transform .05s;font-variant-numeric:tabular-nums}
  button.dark{background:#0b0b12;color:#fff}
  button.light{background:#fff;color:#0b0b12;border-color:#d9d9e3}
  button:hover:not(:disabled){opacity:.9}
  button:active:not(:disabled){transform:translateY(1px)}
  button:focus-visible{outline:2px solid #5b6cff;outline-offset:2px}
  button:disabled{cursor:not-allowed;opacity:.6}
  button.busy{cursor:progress}
  .spin{width:14px;height:14px;border-radius:50%;border:2px solid currentColor;border-right-color:transparent;animation:s .7s linear infinite}
  .shimmer{display:inline-block;width:84px;height:1em;border-radius:4px;background:currentColor;opacity:.25;animation:p 1.2s ease-in-out infinite}
  .credit{display:block;margin-top:6px;text-align:center;color:#8a8a99;font:11px/1.3 system-ui,sans-serif;text-decoration:none}
  .credit:hover{text-decoration:underline}
  .err{margin-top:8px;max-width:280px;color:#c0262d;font:13px/1.4 system-ui,sans-serif}
  .err:empty{display:none}
  @keyframes s{to{transform:rotate(360deg)}}
  @keyframes p{50%{opacity:.12}}
  @media (prefers-reduced-motion:reduce){.spin,.shimmer{animation:none}}
`;

const isXavierError = (e: unknown): e is XavierError =>
  // Name check (not instanceof): the class may be bundled separately into the React entry.
  typeof e === "object" &&
  e !== null &&
  (e as { name?: string }).name === "XavierError" &&
  typeof (e as { code?: unknown }).code === "string";

const sameJson = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

/** Mounts a "Pay ₦35,000" button into `target`. Shadow DOM, no CSS leaks either way. */
export function mountPayButton(
  target: HTMLElement,
  initial: PayButtonOptions,
): PayButtonHandle {
  let opts = initial;
  let phase: "idle" | "busy" | "paid" = "idle";
  let price: string | null = null;
  let quoting = true;
  let blocked = false; // unsupported region
  let message = "";
  let seq = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  let destroyed = false;

  const host = document.createElement("span");
  const root = host.attachShadow({ mode: "open" });
  // The price is CoinGecko data, which must be credited wherever it is shown.
  root.innerHTML = `<style>${CSS}</style><button type="button" part="button"></button><a class="credit" href="https://www.coingecko.com/en/api" target="_blank" rel="noopener noreferrer">Data by CoinGecko API</a><div class="err" role="alert"></div>`;
  const btn = root.querySelector("button")!;
  const err = root.querySelector(".err")!;
  target.appendChild(host);

  const fallbackLabel = () =>
    "amount" in opts.payment
      ? `Pay ${opts.payment.amount} USDC`
      : "Pay with crypto";

  function render() {
    btn.className = `${opts.theme ?? "dark"}${phase === "busy" ? " busy" : ""}`;
    btn.disabled = !!opts.disabled || blocked || phase !== "idle";
    btn.setAttribute("aria-busy", String(phase === "busy"));
    btn.replaceChildren();
    if (phase === "busy") {
      const s = document.createElement("span");
      s.className = "spin";
      btn.append(s, "Processing…");
    } else if (phase === "paid") {
      btn.append("Paid ✓");
    } else if (price) {
      btn.append((opts.label ?? ((p) => `Pay ${p}`))(price));
    } else if (quoting) {
      const sh = document.createElement("span");
      sh.className = "shimmer";
      sh.setAttribute("aria-label", "Loading price");
      btn.append("Pay ", sh);
    } else {
      btn.append(fallbackLabel());
    }
    err.textContent = message;
  }

  async function refresh() {
    if (destroyed || phase !== "idle") return;
    const mine = ++seq;
    try {
      const q = await opts.xavier.quote(opts.payment);
      if (mine !== seq || destroyed) return;
      price = q.formatted;
      // Price stays visible when Xavier can't settle right now; the button is just disabled.
      blocked = !q.available;
      message = q.available ? "" : MESSAGES.TEMPORARILY_UNAVAILABLE;
    } catch (e) {
      if (mine !== seq || destroyed) return;
      // Keep the last good price on a transient failure; otherwise fall back to the USDC label.
      if (isXavierError(e) && e.code === "UNSUPPORTED_REGION") {
        blocked = true;
        message = MESSAGES.UNSUPPORTED_REGION;
      }
    } finally {
      if (mine === seq && !destroyed) {
        quoting = false;
        render();
      }
    }
  }

  function schedule() {
    clearInterval(timer);
    const ms = opts.refreshMs ?? 60_000;
    if (ms > 0)
      timer = setInterval(() => {
        void refresh();
      }, ms);
  }

  btn.addEventListener("click", async () => {
    if (phase !== "idle" || opts.disabled || blocked) return;
    phase = "busy";
    message = "";
    seq++; // drop any in-flight quote
    render();
    try {
      const result = await opts.xavier.pay(opts.payment);
      phase = "paid";
      clearInterval(timer);
      render();
      opts.onSuccess?.(result);
    } catch (e) {
      const error = isXavierError(e)
        ? e
        : new XavierError(
            "API_ERROR",
            e instanceof Error ? e.message : undefined,
          );
      phase = "idle";
      message = MESSAGES[error.code];
      render();
      opts.onError?.(error);
      void refresh();
    }
  });

  render();
  schedule();
  void refresh();

  return {
    update(next) {
      const paymentChanged =
        next.payment !== undefined && !sameJson(next.payment, opts.payment);
      opts = { ...opts, ...next };
      if (paymentChanged) {
        price = null;
        quoting = true;
        blocked = false;
        message = "";
        void refresh();
      }
      if (next.refreshMs !== undefined) schedule();
      render();
    },
    refresh,
    destroy() {
      destroyed = true;
      clearInterval(timer);
      host.remove();
    },
  };
}
