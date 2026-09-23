import { NextResponse } from "next/server";
import { commitAtlasLinkDocument } from "@/lib/atlas-link/database";
import { getVerifiedAccess } from "@/lib/auth/session";
import { hasHumanishClient, isSameOriginRequest, jsonBodySizeAllowed } from "@/lib/security/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    if (!isSameOriginRequest(request) || !hasHumanishClient(request)) return NextResponse.json({ error: "Requisição recusada." }, { status: 403 });
    if (!jsonBodySizeAllowed(request, 8_000)) return NextResponse.json({ error: "Payload grande demais." }, { status: 413 });
    const access = await getVerifiedAccess();
    if (!access) return NextResponse.json({ error: "Sessão inválida." }, { status: 401 });
    const body = await request.json().catch(() => null) as { documentId?: unknown } | null;
    const documentId = typeof body?.documentId === "string" ? body.documentId : "";
    if (!documentId) return NextResponse.json({ error: "Documento inválido." }, { status: 400 });
    return NextResponse.json({ ok: true, ...(await commitAtlasLinkDocument(access.id, documentId)) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Falha ao concluir envio." }, { status: 400 });
  }
}
