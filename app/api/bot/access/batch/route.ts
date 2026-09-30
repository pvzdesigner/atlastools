import { createHash, timingSafeEqual } from "node:crypto";
import { issueStockAccessKeysBatch } from "@/lib/auth/database";

export const runtime = "nodejs";

function configuredSecret() {
  const explicit = process.env.ATLAS_BOT_API_SECRET;
  if (explicit) return explicit;
  const token = process.env.DISCORD_BOT_TOKEN;
  if (!token) return "";
  return createHash("sha256").update("atlas-bot-api:v1:").update(token).digest("hex");
}

function authorized(request: Request) {
  const expected = configuredSecret();
  const actual = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || "";
  if (!expected || actual.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(actual), Buffer.from(expected));
}

export async function POST(request: Request) {
  if (!authorized(request)) return Response.json({ error: "Não autorizado." }, { status: 401 });
  if (!(request.headers.get("content-type") || "").toLowerCase().includes("application/json")) {
    return Response.json({ error: "Content-Type inválido." }, { status: 415 });
  }

  try {
    const body = await request.json() as {
      batches?: Array<{ planTier?: string; duration?: string; count?: number }>;
    };

    const batches = Array.isArray(body.batches)
      ? body.batches
          .map((batch) => ({
            planTier: String(batch.planTier || "").trim().toLowerCase(),
            duration: String(batch.duration || "").trim().toLowerCase(),
            count: Math.max(0, Math.min(1000, Math.trunc(Number(batch.count) || 0))),
          }))
          .filter((batch) => batch.count > 0)
      : [];

    const allowedPlans = new Set(["basic", "pro", "titan"]);
    const allowedDurations = new Set(["30d", "90d", "365d"]);
    if (batches.some((batch) => !allowedPlans.has(batch.planTier) || !allowedDurations.has(batch.duration))) {
      return Response.json({ error: "Plano ou duração inválidos no lote." }, { status: 400 });
    }

    const total = batches.reduce((sum, batch) => sum + batch.count, 0);
    if (!batches.length || total < 1 || total > 1000) {
      return Response.json({ error: "O lote deve ter entre 1 e 1000 keys." }, { status: 400 });
    }

    const result = await issueStockAccessKeysBatch(batches);
    return Response.json({ ok: true, ...result });
  } catch (error) {
    console.error("ATLAS batch key error", error instanceof Error ? error.message : "unknown");
    return Response.json({ error: "Falha interna ao gerar lote de keys." }, { status: 500 });
  }
}
