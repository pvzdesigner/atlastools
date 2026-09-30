import { createHash, timingSafeEqual } from "node:crypto";
import { adjustCreditsByAccessKey, adjustCreditsByDiscordId, adjustCreditWalletByDiscordId, durationLabel, getActiveAccessKeysByDiscordId, getCreditWalletBalance, issueAccessKey, issueStockAccessKeysBatch, listAccessKeys, planTierLabel, revokeAccess, revokeAccessKey } from "@/lib/auth/database";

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
  const contentLength = Number(request.headers.get("content-length") || "0");
  if (Number.isFinite(contentLength) && contentLength > 32_000) return Response.json({ error: "Payload muito grande." }, { status: 413 });
  if (!(request.headers.get("content-type") || "").toLowerCase().includes("application/json")) return Response.json({ error: "Content-Type inválido." }, { status: 415 });
  try {
    const body = await request.json() as {
      action?: "issue" | "issueBatch" | "status" | "revoke" | "revokeKey" | "list" | "credits" | "wallet";
      batches?: Array<{ planTier?: string; duration?: string; count?: number }>;
      discordUserId?: string;
      discordUsername?: string;
      clientName?: string;
      duration?: string;
      planTier?: string;
      accessKey?: string;
      limit?: number;
      creditMode?: "add" | "remove" | "set";
      creditAmount?: number;
      credits?: number;
    };
    const allowedActions = new Set(["issue", "issueBatch", "status", "revoke", "revokeKey", "list", "credits", "wallet"]);
    if (!body.action || !allowedActions.has(body.action)) return Response.json({ error: "Ação inválida." }, { status: 400 });
    const discordUserId = String(body.discordUserId || "").trim();
    if (discordUserId && !/^\d{15,22}$/.test(discordUserId)) return Response.json({ error: "discordUserId inválido." }, { status: 400 });

    if (body.action === "issue") {
      if (!discordUserId) return Response.json({ error: "discordUserId ausente." }, { status: 400 });
      const username = String(body.discordUsername || `discord_${discordUserId}`).slice(0, 100);
      const clientName = String(body.clientName || username).trim().slice(0, 80) || username;
      const result = await issueAccessKey(discordUserId, username, clientName, body.duration, body.planTier, body.credits);
      const activeKeys = await getActiveAccessKeysByDiscordId(discordUserId);
      const packCreditsBalance = await getCreditWalletBalance(discordUserId);
      return Response.json({
        accessKey: result.accessKey,
        keyId: result.record.id,
        clientName: result.record.clientName,
        durationCode: result.record.durationCode,
        durationLabel: durationLabel(result.record.durationCode),
        planTier: result.record.planTier,
        planLabel: planTierLabel(result.record.planTier),
        creditsBalance: result.record.creditsBalance,
        creditsGranted: result.record.creditsGranted,
        unlimitedCredits: result.record.creditsBalance < 0,
        packCreditsBalance,
        totalCreditsBalance: result.record.creditsBalance < 0 ? -1 : result.record.creditsBalance + packCreditsBalance,
        expiresAt: result.record.expiresAt,
        createdAt: result.record.createdAt,
        activeCount: activeKeys.length,
      });
    }

    if (body.action === "issueBatch") {
      const batches = Array.isArray(body.batches) ? body.batches.map((batch) => ({
        planTier: String(batch.planTier || ""),
        duration: String(batch.duration || ""),
        count: Math.max(0, Math.min(1000, Math.trunc(Number(batch.count) || 0))),
      })).filter((batch) => batch.count > 0) : [];
      const total = batches.reduce((sum, batch) => sum + batch.count, 0);
      if (!batches.length || total < 1 || total > 1000) return Response.json({ error: "O lote deve ter entre 1 e 1000 keys." }, { status: 400 });
      const result = await issueStockAccessKeysBatch(batches);
      return Response.json(result);
    }

    if (body.action === "status") {
      if (!discordUserId) return Response.json({ error: "discordUserId ausente." }, { status: 400 });
      const keys = await getActiveAccessKeysByDiscordId(discordUserId);
      const packCreditsBalance = await getCreditWalletBalance(discordUserId);
      return Response.json({ active: keys.length > 0, activeCount: keys.length, packCreditsBalance, keys: keys.slice(0, 25).map((key) => ({
        id: key.id,
        clientName: key.clientName,
        keyHint: key.keyHint,
        googleLinked: Boolean(key.clerkUserId),
        durationCode: key.durationCode,
        durationLabel: durationLabel(key.durationCode),
        planTier: key.planTier,
        planLabel: planTierLabel(key.planTier),
        creditsBalance: key.creditsBalance,
        creditsGranted: key.creditsGranted,
        unlimitedCredits: key.creditsBalance < 0,
        expiresAt: key.expiresAt,
        createdAt: key.createdAt,
      })) });
    }

    if (body.action === "credits") {
      const accessKey = String(body.accessKey || "").trim();
      const mode = body.creditMode === "remove" || body.creditMode === "set" ? body.creditMode : "add";
      const amount = Math.max(0, Math.min(1_000_000, Math.trunc(Number(body.creditAmount) || 0)));
      const updated = accessKey
        ? await adjustCreditsByAccessKey(accessKey, mode, amount, `bot-key:${mode}`)
        : discordUserId
          ? await adjustCreditsByDiscordId(discordUserId, mode, amount, `bot:${mode}`)
          : null;
      if (!accessKey && !discordUserId) return Response.json({ error: "accessKey ou discordUserId ausente." }, { status: 400 });
      if (!updated) return Response.json({ error: accessKey ? "Key inválida, expirada ou revogada." : "Nenhuma key ativa encontrada para esse usuário." }, { status: 404 });
      return Response.json({
        ok: true,
        discordUserId: updated.discordUserId,
        clientName: updated.clientName,
        keyHint: updated.keyHint,
        planTier: updated.planTier,
        planLabel: planTierLabel(updated.planTier),
        creditsBalance: updated.creditsBalance,
        unlimitedCredits: updated.creditsBalance < 0,
      });
    }

    if (body.action === "wallet") {
      if (!discordUserId) return Response.json({ error: "discordUserId ausente." }, { status: 400 });
      const mode = body.creditMode === "remove" || body.creditMode === "set" ? body.creditMode : "add";
      const amount = Math.max(0, Math.min(1_000_000, Math.trunc(Number(body.creditAmount) || 0)));
      const activeKeys = await getActiveAccessKeysByDiscordId(discordUserId);
      if (!activeKeys.length && mode === "add") return Response.json({ error: "O cliente precisa ter uma key ativa para comprar/adicionar packs." }, { status: 404 });
      const packCreditsBalance = await adjustCreditWalletByDiscordId(discordUserId, mode, amount, `bot-wallet:${mode}`);
      return Response.json({ ok: true, packCreditsBalance });
    }

    if (body.action === "revoke") {
      if (!discordUserId) return Response.json({ error: "discordUserId ausente." }, { status: 400 });
      return Response.json({ revoked: await revokeAccess(discordUserId) });
    }

    if (body.action === "revokeKey") {
      const accessKey = String(body.accessKey || "").trim();
      if (!accessKey) return Response.json({ error: "accessKey ausente." }, { status: 400 });
      return Response.json({ revoked: await revokeAccessKey(accessKey) });
    }

    if (body.action === "list") {
      const records = await listAccessKeys(body.limit || 200);
      return Response.json({ keys: records.map((key) => ({
        id: key.id,
        clientName: key.clientName,
        discordUsername: key.discordUsername,
        googleLinked: Boolean(key.clerkUserId),
        keyHint: key.keyHint,
        active: key.active && (!key.expiresAt || new Date(key.expiresAt).getTime() > Date.now()),
        durationCode: key.durationCode,
        durationLabel: durationLabel(key.durationCode),
        planTier: key.planTier,
        planLabel: planTierLabel(key.planTier),
        creditsBalance: key.creditsBalance,
        creditsGranted: key.creditsGranted,
        unlimitedCredits: key.creditsBalance < 0,
        expiresAt: key.expiresAt,
        createdAt: key.createdAt,
        lastUsedAt: key.lastUsedAt,
      })) });
    }

    return Response.json({ error: "Ação inválida." }, { status: 400 });
  } catch (error) {
    console.error("ATLAS bot access error", error instanceof Error ? error.message : "unknown");
    return Response.json({ error: "Falha interna ao processar a key." }, { status: 500 });
  }
}
