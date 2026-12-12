import { XavierError } from "./types.js";

declare global {
  interface Window {
    PaystackPop?: new () => { resumeTransaction(code: string, cb: Record<string, () => void>): void };
  }
}

let loading: Promise<void> | null = null;
const load = () =>
  (loading ??= new Promise<void>((ok, fail) => {
    const s = document.createElement("script");
    s.src = "https://js.paystack.co/v2/inline.js";
    s.onload = () => ok();
    s.onerror = () => fail(new XavierError("API_ERROR", "Failed to load Paystack"));
    document.head.appendChild(s);
  }));

export async function openPaystack(accessCode: string): Promise<void> {
  await load();
  return new Promise((resolve, reject) => {
    new window.PaystackPop!().resumeTransaction(accessCode, {
      onSuccess: () => resolve(),
      onCancel: () => reject(new XavierError("USER_CANCELLED")),
    });
  });
}
