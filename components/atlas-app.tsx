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
    return <AtlasWorkspace initialTool={initialTool} initialClothingModule={initialClothingModule} clerkEnabled={false} accessUser={{ username: "Teste Local", keyHint: "LOCAL", durationLabel: "Desenvolvimento", planTier: "titan", planLabel: "RageCore TITAN", creditsBalance: -1, planCreditsBalance: -1, packCreditsBalance: 0, referralCreditsBalance: 0, creditsGranted: -1, expiresAt: null }} />;
  }

  const clerkConfigured = isClerkConfigured();
  if (!clerkConfigured) {
    return <AccessGate unavailable clerkConfigured={false} clerkSignedIn={false} unavailableReason="clerk" />;
  }

  let userId: string | null = null;
  try {
    ({ userId } = await auth());
  } catch (error) {
    console.error("RageCore Clerk auth error", error);
    return <AccessGate unavailable clerkConfigured clerkSignedIn={false} unavailableReason="clerk-runtime" />;
  }

  if (!userId) return <AccessGate clerkConfigured clerkSignedIn={false} />;

  // Login Google e abertura do workspace são independentes do backend de créditos.
  // Todas as ferramentas podem ser abertas/testadas no FREE; o backend continua
  // obrigatório para saldo, vínculo de key e exportações cobradas.
  const profile = await currentUser().catch(() => null);
  const displayName = [profile?.firstName, profile?.lastName].filter(Boolean).join(" ") || profile?.username || "Usuário RageCore";
  const freeWorkspaceUser = {
    username: displayName,
    keyHint: "FREE",
    durationLabel: "Conta FREE",
    planTier: "free",
    planLabel: "RageCore FREE",
    creditsBalance: 0,
    planCreditsBalance: 0,
    packCreditsBalance: 0,
    referralCreditsBalance: 0,
    creditsGranted: 0,
    expiresAt: null,
  } as const;

  const accessConfigured = isAccessConfigured();
  if (!accessConfigured) {
    console.warn("RageCore access backend not configured; opening authenticated FREE workspace with exports locked by server-side credit checks.");
    return <AtlasWorkspace initialTool={initialTool} initialClothingModule={initialClothingModule} clerkEnabled accessUser={freeWorkspaceUser} />;
  }

  try {
    let access = await getActiveAccessByClerkUserId(userId);
    if (!access) {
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
    // Falha temporária do banco/licenças não pode prender um usuário já autenticado
    // na landing. O fallback FREE libera somente o workspace; endpoints de exportação
    // continuam validando saldo/acesso no servidor e não ganham bypass.
    console.error("RageCore access backend error; using FREE workspace fallback", error);
    return <AtlasWorkspace initialTool={initialTool} initialClothingModule={initialClothingModule} clerkEnabled accessUser={freeWorkspaceUser} />;
  }
}
