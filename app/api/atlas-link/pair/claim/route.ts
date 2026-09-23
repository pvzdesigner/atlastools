import { NextResponse } from "next/server";
import { claimAtlasLinkPair } from "@/lib/atlas-link/database";
import { getVerifiedAccess } from "@/lib/auth/session";
import { enforceRateLimit, hasHumanishClient, isSameOriginRequest, jsonBodySizeAllowed } from "@/lib/security/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    if (!isSameOriginRequest(request) || !hasHumanishClient(request)) return NextResponse.json({ error: "Requisição recusada." }, { status: 403 });
    if (!jsonBodySizeAllowed(request, 8_000)) return NextResponse.json({ error: "Payload grande demais." }, { status: 413 });
    const access = await getVerifiedAccess();
    if (!access) return NextResponse.json({ error: "Sessão inválida." }, { status: 401 });
    if (!(await enforceRateLimit({ request, scope: "atlas-link:claim", subject: access.id, limit: 12, windowSeconds: 300 }))) return NextResponse.json({ error: "Muitas tentativas." }, { status: 429 });
    const body = await request.json().catch(() => null) as { code?: unknown } | null;
    const code = typeof body?.code === "string" ? body.code : "";
    if (!code) return NextResponse.json({ error: "Digite o código mostrado no Photoshop." }, { status: 400 });
    const device = await claimAtlasLinkPair(access.id, code);
    return NextResponse.json({ ok: true, device });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Não foi possível conectar o Photoshop." }, { status: 400 });
  }
}
