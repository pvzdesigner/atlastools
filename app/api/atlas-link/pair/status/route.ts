import { NextResponse } from "next/server";
import { getAtlasLinkPairStatus } from "@/lib/atlas-link/database";
import { jsonBodySizeAllowed } from "@/lib/security/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: cors });
}

export async function POST(request: Request) {
  try {
    if (!jsonBodySizeAllowed(request, 12_000)) return NextResponse.json({ status: "invalid" }, { status: 413, headers: cors });
    const body = await request.json().catch(() => null) as { id?: unknown; secret?: unknown } | null;
    const id = typeof body?.id === "string" ? body.id : "";
    const secret = typeof body?.secret === "string" ? body.secret : "";
    if (!id || !secret) return NextResponse.json({ status: "invalid" }, { status: 400, headers: cors });
    return NextResponse.json(await getAtlasLinkPairStatus(id, secret), { headers: cors });
  } catch (error) {
    console.error("ATLAS Link pair status", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ status: "invalid" }, { status: 500, headers: cors });
  }
}
