import { NextResponse } from "next/server";
import { accessForAtlasLinkToken, getAtlasLinkDocument, getAtlasLinkDocumentPart, type AtlasLinkDocumentKind } from "@/lib/atlas-link/database";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Cache-Control": "no-store",
};

function bearer(request: Request) {
  const value = request.headers.get("authorization") || "";
  return value.startsWith("Bearer ") ? value.slice(7).trim() : "";
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: cors });
}

export async function GET(request: Request) {
  try {
    const token = bearer(request);
    const device = token ? await accessForAtlasLinkToken(token) : null;
    if (!device) return NextResponse.json({ error: "Plugin não autorizado." }, { status: 401, headers: cors });
    const url = new URL(request.url);
    const id = url.searchParams.get("id") || "";
    if (!id) return NextResponse.json({ error: "Documento obrigatório." }, { status: 400, headers: cors });
    const kindValue = url.searchParams.get("kind");
    if (!kindValue) {
      const document = await getAtlasLinkDocument(device.accessKeyId, id);
      if (!document) return NextResponse.json({ error: "Documento não encontrado." }, { status: 404, headers: cors });
      return NextResponse.json(document, { headers: cors });
    }
    const kind = kindValue === "texture" || kindValue === "uv" ? kindValue as AtlasLinkDocumentKind : null;
    const part = Number(url.searchParams.get("part"));
    if (!kind || !Number.isInteger(part) || part < 0) return NextResponse.json({ error: "Parte inválida." }, { status: 400, headers: cors });
    const data = await getAtlasLinkDocumentPart(device.accessKeyId, id, kind, part);
    if (data == null) return NextResponse.json({ error: "Parte não encontrada." }, { status: 404, headers: cors });
    return NextResponse.json({ data }, { headers: cors });
  } catch (error) {
    console.error("ATLAS Link document fetch", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: "Falha ao buscar documento." }, { status: 500, headers: cors });
  }
}
