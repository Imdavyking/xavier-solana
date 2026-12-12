export interface ConfirmView { merchant: string; fiat: string; usdc: string }

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Minimal, dependency-free confirmation sheet (Shadow DOM so merchant CSS can't leak in). */
export function confirmPayment(view: ConfirmView): Promise<boolean> {
  return new Promise((resolve) => {
    const host = document.createElement("div");
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `
      <style>
        .scrim{position:fixed;inset:0;background:rgba(10,10,15,.55);display:grid;place-items:center;z-index:2147483647;font:14px/1.5 system-ui,sans-serif}
        .card{width:min(380px,92vw);background:#fff;color:#0b0b12;border-radius:16px;padding:28px;box-shadow:0 24px 64px rgba(0,0,0,.28)}
        .m{color:#6b6b7b;font-size:13px}.amt{font-size:32px;font-weight:650;letter-spacing:-.02em;margin:6px 0 2px}
        .sub{color:#6b6b7b;margin-bottom:22px}
        button{width:100%;padding:13px;border-radius:10px;border:0;font:600 15px system-ui;cursor:pointer}
        .pay{background:#0b0b12;color:#fff}.cancel{background:none;color:#6b6b7b;margin-top:6px}
        .foot{margin-top:14px;text-align:center;font-size:11px;color:#9a9aa8}
        .foot a{color:inherit}
      </style>
      <div class="scrim"><div class="card" role="dialog" aria-modal="true">
        <div class="m">Pay ${esc(view.merchant)}</div>
        <div class="amt">${esc(view.fiat)}</div>
        <div class="sub">${esc(view.usdc)} USDC · rate locked for this payment</div>
        <button class="pay">Pay now</button><button class="cancel">Cancel</button>
        <div class="foot">Secured by Xavier · <a href="https://www.coingecko.com/en/api" target="_blank" rel="noopener noreferrer">Data by CoinGecko API</a></div>
      </div></div>`;
    const done = (v: boolean) => { host.remove(); resolve(v); };
    root.querySelector(".pay")!.addEventListener("click", () => done(true));
    root.querySelector(".cancel")!.addEventListener("click", () => done(false));
    document.body.appendChild(host);
  });
}
