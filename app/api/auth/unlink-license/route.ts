import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { unlinkAccessKeyFromClerk } from "@/lib/auth/database";
import { ACCESS_COOKIE, accessCookieOptions } from "@/lib/auth/session";
import { enforceRateLimit, hasHumanishClient, isSameOriginRequest } from "@/lib/security/request";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    if (!isSameOriginRequest(request) || !hasHumanishClient(request)) return NextResponse.json({ error: "Requisição recusada." }, { status: 403 });
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: "Conta Google não autenticada." }, { status: 401 });
    if (!(await enforceRateLimit({ request, scope: "license:unlink", subject: userId, limit: 5, windowSeconds: 600 }))) return NextResponse.json({ error: "Muitas tentativas. Aguarde alguns minutos." }, { status: 429 });

    const record = await unlinkAccessKeyFromClerk(userId);
    const response = NextResponse.json({ ok: true, unlinked: Boolean(record), keyHint: record?.keyHint || null });
    response.cookies.set(ACCESS_COOKIE, "", { ...accessCookieOptions, maxAge: 0 });
    return response;
  } catch (error) {
    console.error("RageCore unlink license error", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: "Não foi possível sair da licença agora." }, { status: 500 });
  }
}
