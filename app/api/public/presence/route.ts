import { getVerifiedAccess } from "@/lib/auth/session";
import { touchPresence } from "@/lib/auth/database";

export const runtime = "nodejs";

export async function POST() {
  try {
    if (process.env.NODE_ENV !== "production" && process.env.ATLAS_LOCAL_DEV_BYPASS === "1") {
      return Response.json({ ok: true, local: true });
    }
    const access = await getVerifiedAccess();
    if (!access) return Response.json({ ok: false }, { status: 401 });
    await touchPresence(`access:${access.id}`, access.clientName || access.discordUsername);
    return Response.json({ ok: true });
  } catch (error) {
    return Response.json({ ok: false, error: error instanceof Error ? error.message : "presence_failed" }, { status: 500 });
  }
}
