import { NextResponse } from "next/server";
import { createAtlasLinkCommand } from "@/lib/atlas-link/database";
import { getVerifiedAccess } from "@/lib/auth/session";
import { hasHumanishClient, isSameOriginRequest, jsonBodySizeAllowed } from "@/lib/security/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const allowed = new Set(["requestPreview", "openTexture", "selectUv", "setTextureName"]);

export async function POST(request: Request) {
  try {
    if (!isSameOriginRequest(request) || !hasHumanishClient(request)) return NextResponse.json({ error: "Requisição recusada." }, { status: 403 });
    if (!jsonBodySizeAllowed(request, 24_000)) return NextResponse.json({ error: "Payload grande demais." }, { status: 413 });
    const access = await getVerifiedAccess();
    if (!access) return NextResponse.json({ error: "Sessão inválida." }, { status: 401 });
    const body = await request.json().catch(() => null) as { command?: unknown; payload?: unknown } | null;
    const command = typeof body?.command === "string" ? body.command : "";
    if (!allowed.has(command)) return NextResponse.json({ error: "Comando inválido." }, { status: 400 });
    const payload = body?.payload && typeof body.payload === "object" && !Array.isArray(body.payload) ? body.payload as Record<string, unknown> : {};
    const created = await createAtlasLinkCommand(access.id, command, payload);
    return NextResponse.json({ ok: true, command: created });
  } catch (error) {
    console.error("ATLAS Link command", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: "Não foi possível enviar o comando." }, { status: 500 });
  }
}
