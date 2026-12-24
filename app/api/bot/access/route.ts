import { createHash, timingSafeEqual } from "node:crypto";
import { isAccessConfigured } from "@/lib/auth/keys";
import { adjustCreditsByAccessKey, adjustCreditsByDiscordId, adjustCreditWalletByDiscordId, durationLabel, getActiveAccessKeysByDiscordId, getCreditWalletBalance, getDatabaseConnectionSummary, issueAccessKey, issueStockAccessKeysBatch, listAccessKeys, planTierLabel, revokeAccess, revokeAccessKey } from "@/lib/auth/database";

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

function errorCode(error: unknown) {
  if (!error || typeof error !== "object") return "";
  const direct = String((error as { code?: unknown }).code || "");
  const cause = (error as { cause?: unknown }).cause;
  if (direct) return direct;
  if (cause && typeof cause === "object") return String((cause as { code?: unknown }).code || "");
  return "";
}

function botAccessFailure(error: unknown) {
  const message = error instanceof Error ? error.message : String(error || "");
  const lower = message.toLowerCase();
  const code = errorCode(error).toUpperCase();
  const build = "v8.36.4";

  if (lower.includes("atlas_db_password_placeholder")) return { code: "DB_PASSWORD_PLACEHOLDER", error: `DATABASE_URL ainda contém [YOUR-PASSWORD]. Copie a URI do Supabase e coloque a senha real. (${build})` };
  if (lower.includes("atlas_supabase_direct_ipv6")) return { code: "DB_DIRECT_IPV6", error: `A DATABASE_URL está usando Direct connection do Supabase. Na Vercel use Shared Pooler. (${build})` };
  if (lower.includes("atlas_supabase_pooler_user")) return { code: "DB_POOLER_USER", error: `Usuário do Supabase Pooler incorreto. Ele precisa ser postgres.PROJECT_REF. Copie a URI inteira em Connect. (${build})` };
  if (lower.includes("atlas_supabase_pooler_port")) return { code: "DB_POOLER_PORT", error: `Porta do Supabase Pooler incorreta. Use 6543 (Transaction) ou 5432 (Session). (${build})` };
  if (lower.includes("atlas_db_url_invalid")) return { code: "DB_URL", error: `DATABASE_URL inválida. Copie novamente a URI PostgreSQL do Supabase sem alterar host/usuário. (${build})` };
  if (lower.includes("atlas_db_config") || lower.includes("database_url") || lower.includes("postgres_url")) return { code: "DB_CONFIG", error: `Banco do RageCore não configurado na Vercel. (${build})` };

  if (code === "28P01" || lower.includes("password authentication failed") || lower.includes("authentication failed")) {
    return { code: "DB_AUTH", error: `Supabase recusou o usuário/senha da DATABASE_URL. Redefina a senha do banco e copie novamente o Shared Pooler. (${build})` };
  }
  if (lower.includes("tenant or user not found") || lower.includes("invalid tenant")) {
    return { code: "DB_TENANT", error: `O PROJECT_REF/usuário do Supabase Pooler não corresponde a esse projeto. Copie a URI inteira em Supabase > Connect. (${build})` };
  }
  if (code === "ENOTFOUND" || lower.includes("enotfound") || lower.includes("getaddrinfo")) {
    return { code: "DB_DNS", error: `Host do Supabase na DATABASE_URL está incorreto ou incompleto. Não monte a URL manualmente; copie o Shared Pooler. (${build})` };
  }
  if (code === "ECONNREFUSED" || lower.includes("econnrefused")) {
    return { code: "DB_REFUSED", error: `O host respondeu, mas recusou a conexão. Confira host e porta do Shared Pooler. (${build})` };
  }
  if (code === "CONNECT_TIMEOUT" || code === "ETIMEDOUT" || lower.includes("connect_timeout") || lower.includes("connection timeout") || lower.includes("timed out") || lower.includes("timeout")) {
    return { code: "DB_TIMEOUT", error: `A conexão com o Supabase expirou. Confira se a URL usa *.pooler.supabase.com e porta 6543/5432. (${build})` };
  }
  if (lower.includes("certificate") || lower.includes("ssl") || lower.includes("tls")) {
    return { code: "DB_SSL", error: `Falha TLS/SSL ao conectar no Supabase. Use a URI oficial do Shared Pooler. (${build})` };
  }
  if (lower.includes("permission") || lower.includes("privilege") || code === "42501") return { code: "DB_PERMISSION", error: `O usuário do banco não tem permissão para gravar keys. (${build})` };
  if (lower.includes("relation") || lower.includes("column") || code === "42P01" || code === "42703") return { code: "DB_SCHEMA", error: `A tabela principal de keys está incompleta. Rode o SQL do atlas_access_keys no Supabase. (${build})` };
  if (lower.includes("key_pepper")) return { code: "KEY_PEPPER", error: `KEY_PEPPER inválido: configure pelo menos 32 caracteres na Vercel. (${build})` };

  // Não expõe senha, query ou stack. O código técnico já é suficiente para diagnóstico.
  return { code: code ? `DB_${code}` : "KEY_INTERNAL", error: `Falha ao acessar o banco do RageCore (${code || "sem código"}). Abra Vercel > Logs e procure “RageCore bot access error”. (${build})` };
}

export async function POST(request: Request) {
  if (!authorized(request)) return Response.json({ error: "Não autorizado." }, { status: 401 });
  if (!isAccessConfigured()) return Response.json({ error: "Sistema de keys não configurado. Verifique DATABASE_URL/POSTGRES_URL e KEY_PEPPER.", code: "ACCESS_CONFIG" }, { status: 503 });
  const contentLength = Number(request.headers.get("content-length") || "0");
  if (Number.isFinite(contentLength) && contentLength > 32_000) return Response.json({ error: "Payload muito grande." }, { status: 413 });
  if (!(request.headers.get("content-type") || "").toLowerCase().includes("application/json")) return Response.json({ error: "Content-Type inválido." }, { status: 415 });
  try {
    const body = await request.json() as {
      action?: "issue" | "issueBatch" | "status" | "revoke" | "revokeKey" | "list" | "credits" | "wallet" | "diagnose";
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
    const allowedActions = new Set(["issue", "issueBatch", "status", "revoke", "revokeKey", "list", "credits", "wallet", "diagnose"]);
    if (!body.action || !allowedActions.has(body.action)) return Response.json({ error: "Ação inválida." }, { status: 400 });
    if (body.action === "diagnose") {
      return Response.json({ ok: true, build: "v8.36.4", database: getDatabaseConnectionSummary() });
    }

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
    console.error("RageCore bot access error", error instanceof Error ? error.stack || error.message : "unknown");
    const failure = botAccessFailure(error);
    return Response.json(failure, { status: 500 });
  }
}
