import { NextResponse } from "next/server";
import { accessForAtlasLinkToken, listAtlasLinkCommands, touchAtlasLinkState } from "@/lib/atlas-link/database";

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
    const after = Number(url.searchParams.get("after") || "0");
    await touchAtlasLinkState({ ...device });
    const commands = await listAtlasLinkCommands(device.accessKeyId, Number.isFinite(after) ? after : 0);
    return NextResponse.json({ commands }, { headers: cors });
  } catch (error) {
    console.error("ATLAS Link pull", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: "Falha ao consultar comandos." }, { status: 500, headers: cors });
  }
}
