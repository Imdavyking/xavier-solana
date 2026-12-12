import type { Merchant } from "@prisma/client";
import { createMiddleware } from "hono/factory";
import { db } from "./db.js";
import { sha256 } from "./keys.js";

export type AuthEnv = { Variables: { merchant: Merchant; keyType: "pk" | "sk" } };

export const requireKey = createMiddleware<AuthEnv>(async (c, next) => {
  const key = c.req.header("x-xavier-key") ?? "";
  const merchant = key.startsWith("xv_sk_")
    ? await db.merchant.findUnique({ where: { secretKeyHash: sha256(key) } })
    : key.startsWith("xv_pk_")
      ? await db.merchant.findUnique({ where: { publishableKey: key } })
      : null;
  if (!merchant) return c.json({ error: { code: "invalid_api_key" } }, 401);
  c.set("merchant", merchant);
  c.set("keyType", key.startsWith("xv_sk_") ? "sk" : "pk");
  await next();
});
