import { createHash, randomBytes } from "node:crypto";

export const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");

export const generatePublishable = () => `xv_pk_${randomBytes(16).toString("hex")}`;

export function generateSecret() {
  const secret = `xv_sk_${randomBytes(24).toString("hex")}`;
  return { secret, secretHash: sha256(secret), hint: `xv_sk_…${secret.slice(-4)}` };
}

export function generateKeys() {
  const { secret, secretHash } = generateSecret();
  return { publishable: generatePublishable(), secret, secretHash };
}
