import { NextResponse } from "next/server";
import { durationLabel, ensureFreeAccessForClerkUser, getCreditWalletBalance, getReferralWalletBalance, planTierLabel } from "@/lib/auth/database";
import { isAccessConfigured } from "@/lib/auth/keys";
import { ACCESS_COOKIE, accessCookieOptions, getVerifiedAccess } from "@/lib/auth/session";
import { auth } from "@clerk/nextjs/server";
import { cookies } from "next/headers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  if (!isAccessConfigured()) return NextResponse.json({ active: false }, { status: 503 });
  try {
    let access = await getVerifiedAccess();
    if (!access) {
      const { userId } = await auth();
      if (userId) {
        const referralCode = (await cookies()).get("atlas_ref")?.value || null;
        access = await ensureFreeAccessForClerkUser(userId, "Usuário RageCore", referralCode);
      }
    }
    if (access) {
      const [packCreditsBalance, referralCreditsBalance] = await Promise.all([
        getCreditWalletBalance(access.discordUserId),
        getReferralWalletBalance(access.clerkUserId).catch((error) => {
          console.warn("RageCore referral wallet unavailable during session", error instanceof Error ? error.message : "unknown");
          return 0;
        }),
      ]);
      return NextResponse.json({
        active: true,
        username: access.clientName,
        keyHint: access.keyHint,
        durationCode: access.durationCode,
        durationLabel: durationLabel(access.durationCode),
        planTier: access.planTier,
        planLabel: planTierLabel(access.planTier),
        creditsBalance: access.creditsBalance < 0 ? -1 : access.creditsBalance + packCreditsBalance + referralCreditsBalance,
        planCreditsBalance: access.creditsBalance,
        packCreditsBalance,
        referralCreditsBalance,
        creditsGranted: access.creditsGranted,
        unlimitedCredits: access.creditsBalance < 0,
        expiresAt: access.expiresAt,
      });
    }
    const response = NextResponse.json({ active: false }, { status: 401 });
    response.cookies.set(ACCESS_COOKIE, "", { ...accessCookieOptions, maxAge: 0 });
    return response;
  } catch (error) {
    console.error("RageCore session check error", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ active: false }, { status: 503 });
  }
}
