import { auth } from "@clerk/nextjs/server";
import { getReferralSummary } from "@/lib/auth/database";
import { getVerifiedAccess } from "@/lib/auth/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    if (process.env.NODE_ENV !== "production" && process.env.ATLAS_LOCAL_DEV_BYPASS === "1") {
      return Response.json({ ok: true, code: "LOCAL", invites: 0, earnedCredits: 0, balance: 0, rewardPerInvite: 10, referralPath: "/?ref=LOCAL" });
    }
    const { userId } = await auth();
    if (!userId) return Response.json({ error: "Entre com sua conta Google." }, { status: 401 });
    const access = await getVerifiedAccess();
    if (!access) return Response.json({ error: "Conta RageCore ainda não ativada." }, { status: 403 });
    const summary = await getReferralSummary(userId);
    return Response.json({ ok: true, ...summary, referralPath: `/?ref=${summary.code}` });
  } catch (error) {
    console.error("RageCore referral summary error", error instanceof Error ? error.message : "unknown");
    return Response.json({ error: "Não foi possível carregar seu link de convite." }, { status: 500 });
  }
}
