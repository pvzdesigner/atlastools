import { NextResponse } from "next/server";
import { putAtlasLinkDocumentPart, type AtlasLinkDocumentKind } from "@/lib/atlas-link/database";
import { getVerifiedAccess } from "@/lib/auth/session";
import { hasHumanishClient, isSameOriginRequest, jsonBodySizeAllowed } from "@/lib/security/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    if (!isSameOriginRequest(request) || !hasHumanishClient(request)) return NextResponse.json({ error: "Requisição recusada." }, { status: 403 });
    if (!jsonBodySizeAllowed(request, 850_000)) return NextResponse.json({ error: "Parte grande demais." }, { status: 413 });
    const access = await getVerifiedAccess();
    if (!access) return NextResponse.json({ error: "Sessão inválida." }, { status: 401 });
    const body = await request.json().catch(() => null) as { documentId?: unknown; kind?: unknown; index?: unknown; data?: unknown } | null;
    const documentId = typeof body?.documentId === "string" ? body.documentId : "";
    const kind = body?.kind === "texture" || body?.kind === "uv" ? body.kind as AtlasLinkDocumentKind : null;
    const index = Number(body?.index);
    const data = typeof body?.data === "string" ? body.data : "";
    if (!documentId || !kind || !Number.isInteger(index) || !data) return NextResponse.json({ error: "Parte inválida." }, { status: 400 });
    if (data.length > 700_000) return NextResponse.json({ error: "Parte excede 700 KB." }, { status: 413 });
    await putAtlasLinkDocumentPart(access.id, documentId, kind, index, data);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Falha ao enviar parte." }, { status: 400 });
  }
}
