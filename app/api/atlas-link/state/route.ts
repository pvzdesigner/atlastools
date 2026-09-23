import { NextResponse } from "next/server";
import { getAtlasLinkState } from "@/lib/atlas-link/database";
import { getVerifiedAccess } from "@/lib/auth/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const access = await getVerifiedAccess();
  if (!access) return NextResponse.json({ error: "Sessão inválida." }, { status: 401 });
  try {
    const url = new URL(request.url);
    const after = Number(url.searchParams.get("after") ?? "-1");
    const state = await getAtlasLinkState(access.id, Number.isFinite(after) ? after : -1);
    return NextResponse.json(state, { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    console.error("ATLAS Link state", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: "Não foi possível consultar o Photoshop." }, { status: 500 });
  }
}
