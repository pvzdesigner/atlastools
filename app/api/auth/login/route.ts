import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import {
  bindAccessKeyToClerk,
  clearLoginAttempts,
  markAccessUsed,
  registerLoginAttempt,
} from "@/lib/auth/database";
import { hashRateLimitIdentity, isAccessConfigured, normalizeAccessKey } from "@/lib/auth/keys";
import { ACCESS_COOKIE, accessCookieOptions, createSessionToken } from "@/lib/auth/session";
import { isClerkConfigured } from "@/lib/clerk";
import { hasHumanishClient, isSameOriginRequest, jsonBodySizeAllowed } from "@/lib/security/request";

export const runtime = "nodejs";

function clientIdentity(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || request.headers.get("x-real-ip") || "unknown";
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request) || !hasHumanishClient(request)) return NextResponse.json({ error: "Requisição recusada." }, { status: 403 });
  if (!jsonBodySizeAllowed(request, 8_000)) return NextResponse.json({ error: "Payload muito grande." }, { status: 413 });
  if (!isAccessConfigured()) {
    return NextResponse.json({ error: "Sistema de acesso ainda não configurado." }, { status: 503 });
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
    if (!/^ATL-[A-Z2-9]{5}(?:-[A-Z2-9]{5}){3}$/.test(accessKey)) {
      return NextResponse.json({ error: "Formato de key inválido." }, { status: 400 });
    }

    const identityDigest = hashRateLimitIdentity(`${clientIdentity(request)}:${userId}`);
    if (!(await registerLoginAttempt(identityDigest))) {
      return NextResponse.json({ error: "Muitas tentativas. Aguarde 10 minutos." }, { status: 429 });
    }

    const linked = await bindAccessKeyToClerk(accessKey, userId);
    if (!linked.ok || !linked.record) {
      const error = linked.reason === "linked"
        ? "Esta key já está vinculada a outra conta Google."
        : "Key inválida, expirada ou revogada.";
      return NextResponse.json({ error }, { status: linked.reason === "linked" ? 409 : 401 });
    }

    await Promise.all([markAccessUsed(linked.record.id), clearLoginAttempts(identityDigest)]);
    const response = NextResponse.json({
      ok: true,
      username: linked.record.clientName,
      expiresAt: linked.record.expiresAt,
      durationCode: linked.record.durationCode,
      linkedToGoogle: true,
    });

    // Mantido para compatibilidade com versões antigas. A V7.3 usa Clerk como identidade principal.
    response.cookies.set(ACCESS_COOKIE, await createSessionToken(linked.record), accessCookieOptions);
    return response;
  } catch (error) {
    console.error("ATLAS Clerk/key login error", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: "Não foi possível vincular a key agora." }, { status: 500 });
  }
}
