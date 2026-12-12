import { XavierError } from "./types.js";

interface StripeElements {
  create(type: "payment"): { mount(el: HTMLElement): void };
}
interface StripeClient {
  elements(opts: { clientSecret: string }): StripeElements;
  confirmPayment(opts: {
    elements: StripeElements;
    redirect: "if_required";
  }): Promise<{ error?: { message?: string } }>;
}
declare global {
  interface Window {
    Stripe?: (publishableKey: string) => StripeClient;
  }
}

let loading: Promise<void> | null = null;
const load = () =>
  (loading ??= new Promise<void>((ok, fail) => {
    const s = document.createElement("script");
    s.src = "https://js.stripe.com/v3/";
    s.onload = () => ok();
    s.onerror = () => {
      loading = null;
      s.remove();
      fail(new XavierError("API_ERROR", "Failed to load Stripe"));
    };
    document.head.appendChild(s);
  }));

/** Card form in a modal. Plain DOM with inline styles: Stripe Elements can't mount inside a Shadow DOM. */
export async function openStripe(
  clientSecret: string,
  publishableKey: string,
): Promise<void> {
  await load();
  const stripe = window.Stripe!(publishableKey);
  const elements = stripe.elements({ clientSecret });

  const scrim = document.createElement("div");
  scrim.style.cssText =
    "position:fixed;inset:0;background:rgba(10,10,15,.55);display:flex;overflow:auto;padding:16px;z-index:2147483647";
  scrim.innerHTML = `
    <form style="margin:auto;width:min(400px,100%);background:#fff;border-radius:16px;padding:24px;font:14px/1.5 system-ui,sans-serif">
      <div data-card></div>
      <div data-error role="alert" style="color:#c0262d;margin-top:8px"></div>
      <button type="submit" style="width:100%;margin-top:16px;padding:13px;border:0;border-radius:10px;background:#0b0b12;color:#fff;font:600 15px system-ui;cursor:pointer">Pay now</button>
      <button type="button" data-cancel style="width:100%;margin-top:6px;padding:10px;border:0;background:none;color:#6b6b7b;cursor:pointer">Cancel</button>
    </form>`;
  document.body.appendChild(scrim);

  const form = scrim.querySelector("form")!;
  const error = scrim.querySelector<HTMLElement>("[data-error]")!;
  const pay = scrim.querySelector<HTMLButtonElement>("[type=submit]")!;
  const cancel = scrim.querySelector<HTMLButtonElement>("[data-cancel]")!;
  elements
    .create("payment")
    .mount(scrim.querySelector<HTMLElement>("[data-card]")!);

  return new Promise((resolve, reject) => {
    cancel.addEventListener("click", () => {
      scrim.remove();
      reject(new XavierError("USER_CANCELLED"));
    });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      pay.disabled = cancel.disabled = true;
      error.textContent = "";
      try {
        const result = await stripe.confirmPayment({
          elements,
          redirect: "if_required",
        });
        if (!result.error) {
          scrim.remove();
          resolve();
          return;
        }
        error.textContent = result.error.message ?? "Payment failed.";
      } catch {
        error.textContent = "Something went wrong. Please try again.";
      }
      pay.disabled = cancel.disabled = false;
    });
  });
}
