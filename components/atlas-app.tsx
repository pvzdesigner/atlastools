import { auth, currentUser } from "@clerk/nextjs/server";
import { cookies } from "next/headers";
import { AtlasWorkspace } from "@/components/atlas-workspace";
import { AccessGate } from "@/components/access-gate";
import type { AtlasToolId } from "@/components/tools-hub";
import type { ClothingStudioModule } from "@/lib/clothing-studio";
import { durationLabel, ensureFreeAccessForClerkUser, getActiveAccessByClerkUserId, getCreditWalletBalance, getReferralWalletBalance, planTierLabel } from "@/lib/auth/database";
import { isAccessConfigured } from "@/lib/auth/keys";
import { isClerkConfigured } from "@/lib/clerk";

export async function AtlasApp({ initialTool = null, initialClothingModule = "catalog" }: { initialTool?: AtlasToolId | null; initialClothingModule?: ClothingStudioModule }) {
  const localDevBypass = process.env.NODE_ENV !== "production" && process.env.ATLAS_LOCAL_DEV_BYPASS === "1";
  if (localDevBypass) {
    return <AtlasWorkspace initialTool={initialTool} initialClothingModule={initialClothingModule} clerkEnabled={false} accessUser={{ username: "Teste Local", keyHint: "LOCAL", durationLabel: "Desenvolvimento", planTier: "titan", planLabel: "ATLAS TITAN", creditsBalance: -1, planCreditsBalance: -1, packCreditsBalance: 0, referralCreditsBalance: 0, creditsGranted: -1, expiresAt: null }} />;
  }

  const clerkConfigured = isClerkConfigured();
  const accessConfigured = isAccessConfigured();
  if (!clerkConfigured || !accessConfigured) {
    return <AccessGate unavailable clerkConfigured={clerkConfigured} clerkSignedIn={false} />;
  }

  try {
    const { userId } = await auth();
    if (!userId) return <AccessGate clerkConfigured clerkSignedIn={false} />;

    let access = await getActiveAccessByClerkUserId(userId);
    if (!access) {
      const profile = await currentUser().catch(() => null);
      const displayName = [profile?.firstName, profile?.lastName].filter(Boolean).join(" ") || profile?.username || "Usuário ATLAS";
      const referralCode = (await cookies()).get("atlas_ref")?.value || null;
      access = await ensureFreeAccessForClerkUser(userId, displayName, referralCode);
    }

    const [packCreditsBalance, referralCreditsBalance] = await Promise.all([
      getCreditWalletBalance(access.discordUserId),
      getReferralWalletBalance(access.clerkUserId),
    ]);
    const creditsBalance = access.creditsBalance < 0 ? -1 : access.creditsBalance + packCreditsBalance + referralCreditsBalance;
    return <AtlasWorkspace initialTool={initialTool} initialClothingModule={initialClothingModule} clerkEnabled accessUser={{
      username: access.clientName,
      keyHint: access.keyHint,
      durationLabel: durationLabel(access.durationCode),
      planTier: access.planTier,
      planLabel: planTierLabel(access.planTier),
      creditsBalance,
      planCreditsBalance: access.creditsBalance,
      packCreditsBalance,
      referralCreditsBalance,
      creditsGranted: access.creditsGranted,
      expiresAt: access.expiresAt,
    }} />;
  } catch (error) {
    console.error("ATLAS access check error", error);
    return <AccessGate unavailable clerkConfigured clerkSignedIn={false} />;
  }
}
