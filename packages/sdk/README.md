# @xaviersdk/sdk

Accept crypto payments on your website with a few lines of code. Xavier handles wallet login, payment creation, and settlement to your merchant account.

## Installation

```bash
npm install @xaviersdk/sdk @web3auth/modal
```

```bash
pnpm add @xaviersdk/sdk @web3auth/modal
yarn add @xaviersdk/sdk @web3auth/modal
```

`@web3auth/modal` (v9) is a peer dependency used for wallet login.

## Quick start

```ts
import { Xavier } from "@xaviersdk/sdk";

const xavier = new Xavier({
  publishableKey: "xv_pub_...", // from your Xavier dashboard
});

const payment = await xavier.payments.create({
  amount: "25.00",
  currency: "USDC",
  reference: "order_1042",
});

const result = await xavier.checkout(payment.id);

if (result.status === "succeeded") {
  console.log("Paid!", result.id);
}
```

> The method names above are illustrative. Adjust them to match your SDK's exports.

## Pay button

A drop-in "Pay ₦35,000" button. It fetches the fiat price for the buyer's country, shows it on the button, and runs the full checkout (wallet login, confirmation, card/bank payment, settlement) on click.

```ts
import { Xavier, mountPayButton } from "@xaviersdk/sdk";

const xavier = new Xavier({ publishableKey: "xv_pk_..." });

mountPayButton(document.getElementById("pay")!, {
  xavier,
  payment: { currency: "usdg", amount: "22.50" }, // or { paymentId } created server-side
  onSuccess: (r) => console.log("Paid", r.id),
});
```

React:

```tsx
import { XavierPayButton } from "@xaviersdk/sdk/react";

<XavierPayButton xavier={xavier} payment={{ currency: "usdg", amount: "22.50" }} onSuccess={(r) => ...} />
```

| Option      | Description                                                            |
| ----------- | ---------------------------------------------------------------------- |
| `payment`   | `PayItem` or `{ paymentId }`.                                          |
| `label`     | `(price) => string`. Default `Pay ${price}`.                           |
| `theme`     | `"dark"` (default) or `"light"`.                                       |
| `refreshMs` | Re-quote interval while idle. Default 60000, `0` disables.             |
| `disabled`  | Disable the button.                                                    |
| `onSuccess` | Called with the `PaymentResult` once settled.                          |
| `onError`   | Called with a `XavierError` (including `USER_CANCELLED`).              |

If the quote can't be fetched, the button falls back to `Pay 22.50 USDG`. `xavier.quote(payment)` is also available if you want to render the price yourself.

## API keys

| Key type    | Prefix    | Where to use it                                 |
| ----------- | --------- | ----------------------------------------------- |
| Publishable | `xv_pub_` | Browser code. Can only create payments.         |
| Secret      | `xv_sec_` | Your server only. Never ship it to the browser. |

Everything you bundle into a website is visible to visitors. Only use your **publishable** key in client code, and keep your **secret** key in server-side environment variables.

## Configuration

```ts
const xavier = new Xavier({
  publishableKey: "xv_pub_...",
  baseUrl: "https://api.xavier.example.com", // optional, override the API URL
});
```

| Option           | Type     | Required | Description                                      |
| ---------------- | -------- | -------- | ------------------------------------------------ |
| `publishableKey` | `string` | Yes      | Your public API key.                             |
| `baseUrl`        | `string` | No       | API base URL. Defaults to the hosted Xavier API. |

## Usage

### Create a payment

```ts
const payment = await xavier.payments.create({
  amount: "25.00",
  currency: "USDC",
  reference: "order_1042",
  metadata: { customerEmail: "ada@example.com" },
});
```

### Check payment status

```ts
const payment = await xavier.payments.get("pay_123");
console.log(payment.status); // "pending" | "succeeded" | "failed" | "expired"
```

### Webhooks

Set a webhook URL in your dashboard to get notified when a payment settles. Always confirm status from your server (using your secret key) before fulfilling an order, rather than trusting the browser.

## Browser and framework support

- Works in any modern browser and in Node 18+.
- Ships ESM and CommonJS builds with TypeScript types included.

```ts
// ESM
import { Xavier } from "@xaviersdk/sdk";

// CommonJS
const { Xavier } = require("@xaviersdk/sdk");
```

## CORS

The `/v1/*` API accepts requests from any origin, so you can call it directly from your frontend without a proxy. Authentication is by API key header (`x-xavier-key`), not cookies.

## Error handling

```ts
try {
  await xavier.payments.create({ amount: "25.00", currency: "USDC" });
} catch (err) {
  console.error(err); // inspect err.code and err.message
}
```

## Development

```bash
npm install
npm run build   # builds ESM + CJS + type declarations into dist/
```

## License

MIT