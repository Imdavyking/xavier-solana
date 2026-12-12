import type { Merchant } from "@prisma/client";
import { createMiddleware } from "hono/factory";
import { SignJWT, jwtVerify } from "jose";
import { db } from "./db.js";
import { env } from "./env.js";

const MAX_AGE = 60 * 60 * 24 * 7;
const secret = new TextEncoder().encode(env.SESSION_SECRET);

export type SessionEnv = { Variables: { merchant: Merchant } };

/** Returns a signed JWT; the client stores it and sends it as `Authorization: Bearer <token>`. */
export async function startSession(
  _c: unknown,
  merchantId: string,
): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(merchantId)
    .setIssuedAt()
    .setExpirationTime(`${MAX_AGE}s`)
    .sign(secret);
}

export const requireSession = createMiddleware<SessionEnv>(async (c, next) => {
  const h = c.req.header("authorization") ?? "";
  const token = h.startsWith("Bearer ") ? h.slice(7) : "";
  if (!token) return c.json({ error: { code: "unauthenticated" } }, 401);
  try {
    const { payload } = await jwtVerify(token, secret, {
      algorithms: ["HS256"],
    });
    const merchant = payload.sub
      ? await db.merchant.findUnique({ where: { id: payload.sub } })
      : null;
    if (!merchant) throw new Error("no merchant");
    c.set("merchant", merchant);
  } catch {
    return c.json({ error: { code: "unauthenticated" } }, 401);
  }
  await next();
});
