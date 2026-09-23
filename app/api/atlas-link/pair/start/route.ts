import { NextResponse } from "next/server";
import { startAtlasLinkPair } from "@/lib/atlas-link/database";
import { enforceRateLimit, jsonBodySizeAllowed } from "@/lib/security/request";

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
    if (!jsonBodySizeAllowed(request, 12_000)) return NextResponse.json({ error: "Payload grande demais." }, { status: 413, headers: cors });
    if (!(await enforceRateLimit({ request, scope: "atlas-link:pair-start", limit: 12, windowSeconds: 300 }))) {
      return NextResponse.json({ error: "Muitas tentativas. Aguarde alguns minutos." }, { status: 429, headers: cors });
    }
    const body = await request.json().catch(() => null) as { deviceId?: unknown; deviceName?: unknown; pluginVersion?: unknown } | null;
    const deviceId = typeof body?.deviceId === "string" ? body.deviceId.trim().slice(0, 120) : "";
    const deviceName = typeof body?.deviceName === "string" ? body.deviceName.trim().slice(0, 120) : "Photoshop";
    const pluginVersion = typeof body?.pluginVersion === "string" ? body.pluginVersion.trim().slice(0, 40) : "1.0.0";
    if (!deviceId) return NextResponse.json({ error: "deviceId obrigatório." }, { status: 400, headers: cors });
    const pair = await startAtlasLinkPair({ deviceId, deviceName: deviceName || "Photoshop", pluginVersion: pluginVersion || "1.0.0" });
    return NextResponse.json(pair, { headers: cors });
  } catch (error) {
    console.error("ATLAS Link pair start", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: "Não foi possível iniciar a conexão." }, { status: 500, headers: cors });
  }
}
