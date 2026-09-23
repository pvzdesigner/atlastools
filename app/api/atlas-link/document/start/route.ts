import { NextResponse } from "next/server";
import { createAtlasLinkDocument } from "@/lib/atlas-link/database";
import { getVerifiedAccess } from "@/lib/auth/session";
import { hasHumanishClient, isSameOriginRequest, jsonBodySizeAllowed } from "@/lib/security/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    if (!isSameOriginRequest(request) || !hasHumanishClient(request)) return NextResponse.json({ error: "Requisição recusada." }, { status: 403 });
    if (!jsonBodySizeAllowed(request, 24_000)) return NextResponse.json({ error: "Payload grande demais." }, { status: 413 });
    const access = await getVerifiedAccess();
    if (!access) return NextResponse.json({ error: "Sessão inválida." }, { status: 401 });
    const body = await request.json().catch(() => null) as {
      name?: unknown; textureName?: unknown; width?: unknown; height?: unknown; textureParts?: unknown; uvParts?: unknown;
    } | null;
    const name = typeof body?.name === "string" ? body.name.trim().slice(0, 180) : "ATLAS Texture";
    const textureName = typeof body?.textureName === "string" ? body.textureName.trim().slice(0, 180) : "atlas_live_texture";
    const width = Math.max(1, Math.min(8192, Math.floor(Number(body?.width) || 1024)));
    const height = Math.max(1, Math.min(8192, Math.floor(Number(body?.height) || 1024)));
    const textureParts = Math.max(1, Math.min(80, Math.floor(Number(body?.textureParts) || 1)));
    const uvParts = Math.max(1, Math.min(80, Math.floor(Number(body?.uvParts) || 1)));
    const created = await createAtlasLinkDocument(access.id, { name: name || "ATLAS Texture", textureName, width, height, textureParts, uvParts });
    return NextResponse.json({ ok: true, ...created });
  } catch (error) {
    console.error("ATLAS Link document start", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: "Não foi possível iniciar o envio ao Photoshop." }, { status: 500 });
  }
}
