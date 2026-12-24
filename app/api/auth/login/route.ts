import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import {
  bindAccessKeyToClerk,
  clearLoginAttempts,
  markAccessUsed,
  registerLoginAttempt,
} from "@/lib/auth/database";
import { hashRateLimitIdentity, isAccessConfigured, isAccessKeyFormat, normalizeAccessKey } from "@/lib/auth/keys";
import { ACCESS_COOKIE, accessCookieOptions, createSessionToken } from "@/lib/auth/session";
import { isClerkConfigured } from "@/lib/clerk";
import { hasHumanishClient, isSameOriginRequest, jsonBodySizeAllowed } from "@/lib/security/request";

export const runtime = "nodejs";

function clientIdentity(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || request.headers.get("x-real-ip") || "unknown";
}

function safeAccessFailure(error: unknown) {
  const message = error instanceof Error ? error.message : String(error || "");
  const lower = message.toLowerCase();
  if (lower.includes("database_url") || lower.includes("postgres_url")) {
    return "Banco de dados do RageCore não está configurado na Vercel.";
  }
  if (lower.includes("connect") || lower.includes("fetch failed") || lower.includes("enotfound") || lower.includes("timeout")) {
    return "O banco de dados do RageCore não respondeu. Tente novamente em alguns segundos.";
  }
  if (lower.includes("permission") || lower.includes("privilege")) {
    return "A conexão do banco não tem permissão para atualizar a tabela principal de keys.";
  }
  if (lower.includes("relation") || lower.includes("column")) {
    return "A tabela principal de keys está incompleta. O RageCore tentou corrigir automaticamente, mas o banco recusou a atualização.";
  }
  return "Não foi possível vincular a key agora.";
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request) || !hasHumanishClient(request)) return NextResponse.json({ error: "Requisição recusada." }, { status: 403 });
  if (!jsonBodySizeAllowed(request, 8_000)) return NextResponse.json({ error: "Payload muito grande." }, { status: 413 });
  if (!isAccessConfigured()) {
    return NextResponse.json({ error: "Sistema de acesso ainda não configurado. Verifique DATABASE_URL/POSTGRES_URL e KEY_PEPPER." }, { status: 503 });
  }
  if (!isClerkConfigured()) {
    return NextResponse.json({ error: "Login Google ainda não configurado." }, { status: 503 });
  }

  try {
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json({ error: "Entre com sua conta Google antes de vincular a key." }, { status: 401 });
    }

    const body = (await request.json()) as { key?: unknown };
    const accessKey = typeof body.key === "string" ? normalizeAccessKey(body.key) : "";
    if (!isAccessKeyFormat(accessKey)) {
      return NextResponse.json({ error: "Formato de key inválido." }, { status: 400 });
    }

    // Rate limit é proteção auxiliar. Se a tabela de tentativas estiver em migração,
    // não bloqueia uma licença válida; o vínculo principal continua protegido por Clerk + key.
    let identityDigest: string | null = null;
    try {
      identityDigest = hashRateLimitIdentity(`${clientIdentity(request)}:${userId}`);
      if (!(await registerLoginAttempt(identityDigest))) {
        return NextResponse.json({ error: "Muitas tentativas. Aguarde 10 minutos." }, { status: 429 });
      }
    } catch (error) {
      console.warn("RageCore login rate-limit unavailable", error instanceof Error ? error.message : "unknown");
    }

    const linked = await bindAccessKeyToClerk(accessKey, userId);
    if (!linked.ok || !linked.record) {
      const error = linked.reason === "linked"
        ? "Esta key já está vinculada a outra conta Google."
        : "Key inválida, expirada ou revogada.";
      return NextResponse.json({ error }, { status: linked.reason === "linked" ? 409 : 401 });
    }

    // A licença já está vinculada neste ponto. Auditoria/limpeza não pode desfazer um vínculo válido.
    const cleanupTasks: Promise<unknown>[] = [markAccessUsed(linked.record.id)];
    if (identityDigest) cleanupTasks.push(clearLoginAttempts(identityDigest));
    const cleanup = await Promise.allSettled(cleanupTasks);
    for (const result of cleanup) {
      if (result.status === "rejected") console.warn("RageCore key post-link cleanup failed", result.reason instanceof Error ? result.reason.message : "unknown");
    }

    const response = NextResponse.json({
      ok: true,
      username: linked.record.clientName,
      expiresAt: linked.record.expiresAt,
      durationCode: linked.record.durationCode,
      planTier: linked.record.planTier,
      creditsBalance: linked.record.creditsBalance,
      linkedToGoogle: true,
    });

    // Clerk é a identidade principal. Cookie legado é somente compatibilidade e não deve
    // transformar um vínculo bem-sucedido em erro 500.
    try {
      response.cookies.set(ACCESS_COOKIE, await createSessionToken(linked.record), accessCookieOptions);
    } catch (error) {
      console.warn("RageCore legacy access cookie failed", error instanceof Error ? error.message : "unknown");
    }
    return response;
  } catch (error) {
    console.error("RageCore Clerk/key login error", error instanceof Error ? error.stack || error.message : "unknown");
    return NextResponse.json({ error: safeAccessFailure(error) }, { status: 500 });
  }
}
