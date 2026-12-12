import { zValidator } from "@hono/zod-validator";
import type { Merchant } from "@prisma/client";
import { Hono } from "hono";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { z } from "zod";
import { db } from "../lib/db.js";
import { env } from "../lib/env.js";
import { generatePublishable, generateSecret } from "../lib/keys.js";
import {
  requireSession,
  startSession,
  type SessionEnv,
} from "../lib/session.js";
import {
  USDC_DECIMALS,
  explorerTxUrl,
  isSolanaAddress,
} from "../lib/solana.js";
import { formatUnits, parseUnits } from "../lib/units.js";
import { weeklyDigest } from "../services/digest.js";
import { revenueRows, toCsv } from "../services/reporting.js";
export const dashboard = new Hono<SessionEnv>();

const googleKeys = createRemoteJWKSet(
  new URL("https://www.googleapis.com/oauth2/v3/certs"),
);

const publicMerchant = (m: Merchant) => ({
  id: m.id,
  name: m.name,
  email: m.email,
  picture: m.picture,
  payoutAddress: m.payoutAddress,
  publishableKey: m.publishableKey,
  secretKeyHint: m.secretKeyHint,
  allowClientAmounts: m.allowClientAmounts,
});

// ---- Auth -----------------------------------------------------------------------------------------

dashboard.get("/config", (c) =>
  c.json({ googleClientId: env.GOOGLE_CLIENT_ID }),
);

dashboard.post(
  "/auth/google",
  zValidator("json", z.object({ credential: z.string().min(20) })),
  async (c) => {
    let claims: {
      sub?: string;
      email?: string;
      email_verified?: boolean;
      name?: string;
      picture?: string;
    };
    try {
      const { payload } = await jwtVerify(
        c.req.valid("json").credential,
        googleKeys,
        {
          issuer: ["https://accounts.google.com", "accounts.google.com"],
          audience: env.GOOGLE_CLIENT_ID,
        },
      );
      claims = payload as typeof claims;
    } catch {
      return c.json({ error: { code: "invalid_google_token" } }, 401);
    }
    if (!claims.sub || !claims.email || claims.email_verified !== true) {
      return c.json({ error: { code: "email_not_verified" } }, 401);
    }
    const email = claims.email.toLowerCase();

    // Match by Google account first; fall back to email so merchants created before dashboards existed can sign in.
    const existing =
      (await db.merchant.findUnique({ where: { googleSub: claims.sub } })) ??
      (await db.merchant.findUnique({ where: { email } }));
    const merchant = existing
      ? await db.merchant.update({
          where: { id: existing.id },
          data: {
            googleSub: claims.sub,
            picture: claims.picture ?? existing.picture,
          },
        })
      : await db.merchant.create({
          data: {
            name: claims.name ?? email.split("@")[0]!,
            email,
            googleSub: claims.sub,
            picture: claims.picture,
            publishableKey: generatePublishable(),
          },
        });

    const token = await startSession(c, merchant.id);
    return c.json({
      token,
      merchant: publicMerchant(merchant),
      isNew: !existing,
    });
  },
);

dashboard.post("/auth/logout", (c) => c.json({ ok: true }));
// ---- Everything below needs a session -------------------------------------------------------------

dashboard.use("/me", requireSession);
dashboard.use("/keys/*", requireSession);
dashboard.use("/payments", requireSession);
dashboard.use("/overview", requireSession);
dashboard.use("/report.csv", requireSession);
dashboard.use("/digest", requireSession);

dashboard.get("/me", (c) => c.json(publicMerchant(c.get("merchant"))));

const settingsSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  /** A Solana wallet address (base58). Xavier sends USDC here and creates its USDC account on the first payout. */
  payoutAddress: z
    .string()
    .trim()
    .refine(isSolanaAddress, "invalid_solana_address")
    .optional(),
  allowClientAmounts: z.boolean().optional(),
});

dashboard.patch("/me", zValidator("json", settingsSchema), async (c) => {
  const updated = await db.merchant.update({
    where: { id: c.get("merchant").id },
    data: c.req.valid("json"),
  });
  return c.json(publicMerchant(updated));
});

// Create or roll the secret key. The full key is returned once; only its hash is stored.
dashboard.post("/keys/secret", async (c) => {
  const { secret, secretHash, hint } = generateSecret();
  await db.merchant.update({
    where: { id: c.get("merchant").id },
    data: { secretKeyHash: secretHash, secretKeyHint: hint },
  });
  return c.json({ secretKey: secret, hint });
});

dashboard.get(
  "/payments",
  zValidator(
    "query",
    z.object({
      status: z
        .enum([
          "PENDING",
          "AWAITING_PAYMENT",
          "PAID",
          "SETTLING",
          "SETTLED",
          "FAILED",
        ])
        .optional(),
      cursor: z.string().optional(),
      limit: z.coerce.number().int().min(1).max(100).default(25),
    }),
  ),
  async (c) => {
    const { status, cursor, limit } = c.req.valid("query");
    const rows = await db.payment.findMany({
      where: {
        merchantId: c.get("merchant").id,
        ...(status ? { status } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    const page = rows.slice(0, limit);
    return c.json({
      payments: page.map((p) => ({
        id: p.id,
        status: p.status,
        amountUsdc: p.amountUsdc,
        reference: p.merchantRef ?? p.id,
        metadata: p.metadata,
        fiat:
          p.fiatAmountMinor != null
            ? { currency: p.fiatCurrency, amountMinor: p.fiatAmountMinor }
            : null,
        payerEmail: p.payerEmail,
        txHash: p.txHash,
        explorerUrl: p.txHash ? explorerTxUrl(p.txHash) : null,
        failureReason: p.failureReason,
        createdAt: p.createdAt,
      })),
      nextCursor: rows.length > limit ? page[page.length - 1]!.id : null,
    });
  },
);

dashboard.get("/overview", async (c) => {
  const merchantId = c.get("merchant").id;
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const [byStatus, settled] = await Promise.all([
    db.payment.groupBy({
      by: ["status"],
      where: { merchantId, createdAt: { gte: since } },
      _count: { _all: true },
    }),
    db.payment.findMany({
      where: { merchantId, status: "SETTLED", createdAt: { gte: since } },
      select: { amountUsdc: true },
      take: 5000,
    }),
  ]);
  const volume = settled.reduce(
    (sum, p) => sum + parseUnits(p.amountUsdc, USDC_DECIMALS),
    0n,
  );
  return c.json({
    windowDays: 30,
    settledCount: settled.length,
    volumeUsdc: formatUnits(volume, USDC_DECIMALS),
    byStatus: Object.fromEntries(
      byStatus.map((g) => [g.status, g._count._all]),
    ),
  });
});

// ---- Revenue report + weekly digest ----------------------------------------------------------------

dashboard.get(
  "/report.csv",
  zValidator(
    "query",
    z.object({ since: z.string().datetime().optional(), until: z.string().datetime().optional() }),
  ),
  async (c) => {
    const { since, until } = c.req.valid("query");
    const rows = await revenueRows(
      c.get("merchant").id,
      since ? new Date(since) : undefined,
      until ? new Date(until) : undefined,
    );
    c.header("content-type", "text/csv; charset=utf-8");
    c.header("content-disposition", 'attachment; filename="xavier-revenue.csv"');
    return c.body(toCsv(rows));
  },
);

dashboard.get("/digest", async (c) =>
  c.json(await weeklyDigest(c.get("merchant").id)),
);
