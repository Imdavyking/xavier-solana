import { db } from "../src/lib/db.js";
import { generateKeys } from "../src/lib/keys.js";
import { treasury } from "../src/lib/solana.js";

const keys = generateKeys();
const m = await db.merchant.create({
  data: {
    name: "Demo Store", email: "merchant@example.com",
    // Defaults to the treasury itself, so demo payouts just move USDC between its own accounts.
    payoutAddress: process.env.DEMO_PAYOUT_ADDRESS ?? treasury.publicKey.toBase58(),
    publishableKey: keys.publishable, secretKeyHash: keys.secretHash, allowClientAmounts: true,
  },
});
console.log({ merchant: m.id, publishableKey: keys.publishable, secretKey: keys.secret });
await db.$disconnect();
