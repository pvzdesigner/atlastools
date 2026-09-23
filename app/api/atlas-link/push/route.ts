import { NextResponse } from "next/server";
import { accessForAtlasLinkToken, pushAtlasLinkState } from "@/lib/atlas-link/database";
import { jsonBodySizeAllowed } from "@/lib/security/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};

function bearer(request: Request) {
  const value = request.headers.get("authorization") || "";
  return value.startsWith("Bearer ") ? value.slice(7).trim() : "";
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: cors });
}

export async function POST(request: Request) {
  try {
    if (!jsonBodySizeAllowed(request, 2_500_000)) return NextResponse.json({ error: "Preview grande demais." }, { status: 413, headers: cors });
    const token = bearer(request);
    const device = token ? await accessForAtlasLinkToken(token) : null;
    if (!device) return NextResponse.json({ error: "Plugin não autorizado." }, { status: 401, headers: cors });
    const body = await request.json().catch(() => null) as {
      documentId?: unknown;
      documentName?: unknown;
      textureName?: unknown;
      width?: unknown;
      height?: unknown;
      historyState?: unknown;
      previewDataUrl?: unknown;
      documentClosed?: unknown;
    } | null;
    const previewDataUrl = typeof body?.previewDataUrl === "string" && body.previewDataUrl.startsWith("data:image/") ? body.previewDataUrl : null;
    if (previewDataUrl && previewDataUrl.length > 2_200_000) return NextResponse.json({ error: "Preview excede o limite de 2.2 MB." }, { status: 413, headers: cors });
    await pushAtlasLinkState({
      ...device,
      documentId: typeof body?.documentId === "string" ? body.documentId.slice(0, 120) : null,
      documentName: typeof body?.documentName === "string" ? body.documentName.slice(0, 200) : null,
      textureName: typeof body?.textureName === "string" ? body.textureName.slice(0, 200) : null,
      width: Number.isFinite(Number(body?.width)) ? Math.max(1, Math.min(16384, Number(body?.width))) : null,
      height: Number.isFinite(Number(body?.height)) ? Math.max(1, Math.min(16384, Number(body?.height))) : null,
      historyState: Number.isFinite(Number(body?.historyState)) ? Number(body?.historyState) : null,
      previewDataUrl,
      clearDocument: body?.documentClosed === true,
    });
    return NextResponse.json({ ok: true }, { headers: cors });
  } catch (error) {
    console.error("ATLAS Link push", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: "Falha ao sincronizar preview." }, { status: 500, headers: cors });
  }
}
