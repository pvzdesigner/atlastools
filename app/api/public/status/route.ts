import { getAtlasPublicStatus } from "@/lib/auth/database";

export const runtime = "nodejs";

export async function GET() {
  try {
    const status = await getAtlasPublicStatus();
    return Response.json(status, {
      headers: {
        "Cache-Control": "no-store, max-age=0",
      },
    });
  } catch (error) {
    return Response.json({
      online: false,
      responseMs: 0,
      accounts: 0,
      activeNow: 0,
      activeKeys: 0,
      buildsToday: 0,
      error: error instanceof Error ? error.message : "status_unavailable",
    }, { status: 200 });
  }
}
