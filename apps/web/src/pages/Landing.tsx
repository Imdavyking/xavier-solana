import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../auth";

const reduced = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Counts from 0 to `to` once, on mount. Skipped entirely for reduced-motion users. */
function useCountUp(to: number, ms = 1400, delay = 350) {
  const [v, setV] = useState(() => (reduced() ? to : 0));
  useEffect(() => {
    if (reduced()) return;
    let raf = 0;
    const t0 = performance.now() + delay;
    const tick = (now: number) => {
      const p = Math.min(Math.max((now - t0) / ms, 0), 1);
      setV(to * (1 - Math.pow(1 - p, 3)));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to, ms, delay]);
  return v;
}

const fmt = (n: number, d = 2) =>
  n.toLocaleString("en-US", {
    minimumFractionDigits: d,
    maximumFractionDigits: d,
  });

function PaymentExample() {
  const p = useCountUp(1);
  const done = p >= 1;
  return (
    <figure
      className="flow"
      aria-label="Example payment: a customer pays 3,214,500 naira and the merchant receives 2,000 USDC"
    >
      <div className="flow-end">
        <span className="flow-who">Customer pays</span>
        <strong className="flow-amt naira">₦{fmt(3_214_500 * p)}</strong>
        <span className="flow-how">Card or bank payment in their currency</span>
      </div>
      <div className="flow-track" aria-hidden="true">
        <span className="flow-line">
          <i style={{ transform: `scaleX(${p})` }} />
        </span>
        <span className="flow-rate">
          1 USDC = ₦1,607.25
          <br />
          locked at checkout
        </span>
      </div>
      <div className="flow-end">
        <span className="flow-who">You receive</span>
        <strong className="flow-amt usd">{fmt(2000 * p)} USDC</strong>
        <span className="flow-how">In your wallet on Solana</span>
      </div>
      <figcaption className={`flow-receipt${done ? " on" : ""}`}>
        <span className="dot" />
        <span>Settled · from 0x7a3f…c91d to 0x91b2…04e7 · tx 0x5e1c…b7a0</span>
        <em>Example payment</em>
      </figcaption>
    </figure>
  );
}

const steps = [
  {
    t: "Customer signs in",
    d: "They log in with Google through Web3Auth. There is no wallet to install and no gas to buy.",
  },
  {
    t: "They see the price in their own currency",
    d: "Xavier converts your USDC price at a live CoinGecko rate, locked for that payment so the amount can't drift mid-checkout. Naira and US dollars today, more currencies to come.",
  },
  {
    t: "They pay locally",
    d: "Card or bank payment through Paystack (naira) or Stripe (US dollars). Xavier checks the amount and currency against the locked quote before it moves any funds.",
  },
  {
    t: "You receive USDC",
    d: "It's sent to your Solana wallet, and Xavier pays the network fee. You get the transaction signature for every order.",
  },
];

const serverCode = `const res = await fetch("https://api.xavier.dev/v1/payments", {
  method: "POST",
  headers: {
    "x-xavier-key": process.env.XAVIER_SECRET_KEY!,
    "content-type": "application/json",
  },
  body: JSON.stringify({ currency: "usdc", amount: "25.00", reference: "order_1042" }),
});
const { id } = await res.json();`;

const browserCode = `import { Xavier } from "@xaviersdk/sdk";

const xavier = new Xavier({ publishableKey: "xv_pk_…" });
const result = await xavier.pay({ paymentId: id });
// result.status === "SETTLED", result.txHash`;

const facts = [
  [
    "Rate locked per payment",
    "Customers see the final price in their own currency before they pay. A market move doesn't change a payment that's already open.",
  ],
  [
    "No wallet for customers",
    "Signing in with Google creates one for them, and Xavier covers the network fees.",
  ],
  [
    "Payments you can verify",
    "Every settled payment has a Solana transaction signature with a link to the explorer, listed in your dashboard.",
  ],
  [
    "Keys stay on your server",
    "Secret keys are shown once and stored hashed. Create the payment server-side so amounts can't be edited in the browser.",
  ],
];

export default function Landing() {
  const { merchant } = useAuth();
  const cta = merchant
    ? { to: "/dashboard", label: "Open dashboard" }
    : { to: "/login", label: "Get your API key" };
  return (
    <>
      <header className="nav">
        <Link to="/" className="wordmark">
          Xavier
        </Link>
        <nav aria-label="Main">
          <a href="#how">How it works</a>
          <a href="#developers">Developers</a>
          {!merchant && <Link to="/login">Log in</Link>}
          <Link to={cta.to} className="btn btn-sm">
            {cta.label}
          </Link>
        </nav>
      </header>

      <main>
        <section className="hero">
          <div className="hero-copy">
            <h1>Get paid in USDC. Your customers pay in their own currency.</h1>
            <p className="lede">
              Xavier turns a local-currency payment into USDC in your wallet.
              Customers sign in with Google, see the price in their own
              currency and pay. You get an on-chain transaction for every
              order.
            </p>
            <div className="actions">
              <Link to={cta.to} className="btn">
                {cta.label}
              </Link>
              <a href="#how" className="btn btn-quiet">
                See how it works
              </a>
            </div>
            <p className="fine">
              Runs on Solana. Test mode uses Solana devnet and Paystack or
              Stripe test keys.
            </p>
          </div>
          <PaymentExample />
        </section>

        <section id="how" className="band">
          <div className="wrap">
            <h2>How a payment works</h2>
            <ol className="steps">
              {steps.map((s, i) => (
                <li key={s.t}>
                  <span className="step-n">{i + 1}</span>
                  <h3>{s.t}</h3>
                  <p>{s.d}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section id="developers" className="dev">
          <div className="dev-copy">
            <h2>Add checkout in a few lines</h2>
            <p>
              Create the payment on your server with your secret key, then open
              checkout in the browser with your publishable key. Your keys are
              waiting in the dashboard as soon as you sign in.
            </p>
            <Link to={cta.to} className="btn">
              {cta.label}
            </Link>
          </div>
          <div className="code-stack">
            <div className="code">
              <div className="code-title">Your server</div>
              <pre>
                <code>{serverCode}</code>
              </pre>
            </div>
            <div className="code">
              <div className="code-title">Your checkout page</div>
              <pre>
                <code>{browserCode}</code>
              </pre>
            </div>
          </div>
        </section>

        <section className="band">
          <div className="wrap">
            <h2>Built for getting paid</h2>
            <dl className="facts">
              {facts.map(([t, d]) => (
                <div key={t}>
                  <dt>{t}</dt>
                  <dd>{d}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section className="closing">
          <div className="wrap">
            <h2>Create your account and get your keys</h2>
            <p>
              Sign in with Google, add your payout address and create a secret
              key. It takes about a minute.
            </p>
            <Link to={cta.to} className="btn btn-light">
              {cta.label}
            </Link>
          </div>
        </section>
      </main>

      <footer className="foot">
        <span className="wordmark">Xavier</span>
        <span>
          Stablecoin checkout for customers who pay in local currency.{" "}
          <a
            href="https://www.coingecko.com/en/api"
            target="_blank"
            rel="noopener noreferrer"
          >
            Data by CoinGecko API
          </a>
        </span>
      </footer>
    </>
  );
}
