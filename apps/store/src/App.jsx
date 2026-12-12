import { useMemo, useState } from "react";
import { Xavier } from "@xaviersdk/solana";
import { XavierPayButton } from "@xaviersdk/solana/react";

// Which Solana cluster the Xavier API settles on; only used to build explorer links.
const CLUSTER = import.meta.env.VITE_SOLANA_CLUSTER ?? "devnet";

const xavier = new Xavier({
  publishableKey: "xv_pk_b160faeae61729f400fb1ef85271e1a8",
  country: "US",
});

const PRODUCTS = [
  {
    id: 1,
    name: "Wireless Headphones",
    description: "Premium noise-cancelling headphones with 30h battery life.",
    price: "25.00",
    image:
      "https://images.unsplash.com/photo-1505740420928-5e560c06d30e?w=400&q=80",
    tag: "Best Seller",
  },
  {
    id: 2,
    name: "Mechanical Keyboard",
    description:
      "Compact TKL keyboard with tactile switches and RGB backlight.",
    price: "55.00",
    image:
      "https://images.unsplash.com/photo-1587829741301-dc798b83add3?w=400&q=80",
    tag: "New",
  },
  {
    id: 3,
    name: "USB-C Hub",
    description: "7-in-1 hub with HDMI 4K, 3× USB-A, SD card, and 100W PD.",
    price: "18.00",
    image:
      "https://images.unsplash.com/photo-1593642632559-0c6d3fc62b89?w=400&q=80",
    tag: null,
  },
];

function PaidBadge() {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-green-100 px-3 py-1 text-xs font-semibold text-green-800">
      Paid
    </span>
  );
}

function ProductCard({ product }) {
  const [result, setResult] = useState(null);
  // Bumping `attempt` remounts the button (fresh reference + fresh quote) after a reset.
  const [attempt, setAttempt] = useState(0);

  // Must be stable across renders: the button re-quotes whenever this object's contents change.
  const payment = useMemo(
    () => ({
      currency: "usdc",
      amount: product.price,
      reference: `order_${product.id}_${Date.now()}`,
      metadata: { item: product.name, sku: String(product.id) },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [product.id, product.price, product.name, attempt],
  );

  function reset() {
    setResult(null);
    setAttempt((n) => n + 1);
  }

  return (
    <div className="flex flex-col rounded-2xl border border-gray-200 bg-white shadow-sm overflow-hidden transition hover:shadow-md">
      <div className="relative">
        <img
          src={product.image}
          alt={product.name}
          className="h-52 w-full object-cover"
        />
        {product.tag && (
          <span className="absolute top-3 left-3 rounded-full bg-indigo-600 px-2.5 py-0.5 text-xs font-semibold text-white">
            {product.tag}
          </span>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-3 p-5">
        <div className="flex items-start justify-between gap-2">
          <h2 className="text-base font-semibold text-gray-900 leading-snug">
            {product.name}
          </h2>
          <span className="shrink-0 text-sm font-bold text-indigo-600">
            ${product.price} USDC
          </span>
        </div>
        <p className="text-sm text-gray-500 leading-relaxed">
          {product.description}
        </p>

        {!result && (
          <XavierPayButton
            key={attempt}
            className="mt-auto"
            xavier={xavier}
            payment={payment}
            onSuccess={setResult}
            onError={(err) => {
              if (err.code !== "USER_CANCELLED") console.error(err);
            }}
          />
        )}

        {result && (
          <div className="mt-auto space-y-2 rounded-xl bg-green-50 p-3 text-xs">
            <div className="flex items-center justify-between">
              <PaidBadge />
              <button
                onClick={reset}
                className="text-gray-400 hover:text-gray-600 text-xs underline"
              >
                Reset
              </button>
            </div>
            {result.id && (
              <p className="text-gray-600 break-all">
                <span className="font-medium">Payment ID:</span> {result.id}
              </p>
            )}
            {result.txHash && (
              <p className="text-gray-600 break-all">
                <span className="font-medium">Tx:</span>{" "}
                <a
                  href={`https://explorer.solana.com/tx/${result.txHash}${CLUSTER === "mainnet-beta" ? "" : `?cluster=${CLUSTER}`}`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-indigo-600 hover:underline"
                >
                  {result.txHash.slice(0, 10)}…{result.txHash.slice(-6)}
                </a>
              </p>
            )}
            <details className="text-gray-500">
              <summary className="cursor-pointer select-none font-medium">
                Raw response
              </summary>
              <pre className="mt-1 overflow-x-auto text-[10px]">
                {JSON.stringify(result, null, 2)}
              </pre>
            </details>
          </div>
        )}
      </div>
    </div>
  );
}

export default function App() {
  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <header className="bg-white border-b border-gray-200">
        <div className="mx-auto max-w-5xl px-4 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-xl font-bold text-indigo-600">Xavier</span>
            <span className="text-xs rounded-full bg-indigo-100 text-indigo-700 px-2 py-0.5 font-medium">
              Demo Store
            </span>
          </div>
          <span className="text-xs text-gray-400">
            {CLUSTER === "mainnet-beta" ? "Solana" : `Testnet · Solana ${CLUSTER}`}
          </span>
        </div>
      </header>

      {/* Hero */}
      <div className="bg-indigo-600 text-white">
        <div className="mx-auto max-w-5xl px-4 py-10">
          <h1 className="text-2xl font-bold">Pay with crypto</h1>
          <p className="mt-1 text-indigo-200 text-sm">
            A demo store powered by the Xavier SDK. Each button shows the price
            in your local currency; click one to test the payment flow.
          </p>
        </div>
      </div>

      {/* Products */}
      <main className="mx-auto max-w-5xl px-4 py-10">
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {PRODUCTS.map((p) => (
            <ProductCard key={p.id} product={p} />
          ))}
        </div>
      </main>

      {/* Footer */}
      <footer className="border-t border-gray-200 py-6 text-center text-xs text-gray-400">
        Xavier SDK Demo — not a real store
      </footer>
    </div>
  );
}
