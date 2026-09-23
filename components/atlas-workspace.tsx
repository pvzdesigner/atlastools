"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { ArrowLeft, Coins, LoaderCircle } from "lucide-react";
import type { StageTab } from "./asset-studio";
import { ExperienceIntro } from "./experience-intro";
import { ToolsHub, type AtlasToolId } from "./tools-hub";
import { ClerkAccountButton } from "./clerk-auth-controls";
import { LanguageSwitcher, useAtlasLanguage } from "./language-provider";
import { LEGACY_CLOTHING_TOOL_MODULE, normalizeClothingStudioModule, type ClothingStudioModule } from "@/lib/clothing-studio";

function ToolLoading() {
  const { t } = useAtlasLanguage();
  return <div className="clean-tool-center" role="status" aria-live="polite"><LoaderCircle className="spin" size={24}/><p>{t("loadingEditor")}</p></div>;
}

const AssetStudio = dynamic(() => import("./asset-studio").then(module => module.AssetStudio), { ssr: false, loading: ToolLoading });
const AddonImporter = dynamic(() => import("./addon-importer").then(module => module.AddonImporter), { ssr: false, loading: ToolLoading });
const VehiclePackBuilder = dynamic(() => import("./vehicle-pack-builder").then(module => module.VehiclePackBuilder), { ssr: false, loading: ToolLoading });
const ResourceBuilder = dynamic(() => import("./resource-builder").then(module => module.ResourceBuilder), { ssr: false, loading: ToolLoading });
const RpfConverter = dynamic(() => import("./rpf-converter").then(module => module.RpfConverter), { ssr: false, loading: ToolLoading });
const ResourceDoctor = dynamic(() => import("./resource-doctor").then(module => module.ResourceDoctor), { ssr: false, loading: ToolLoading });
const ResourceOptimizer = dynamic(() => import("./resource-optimizer").then(module => module.ResourceOptimizer), { ssr: false, loading: ToolLoading });
const ResourceXray = dynamic(() => import("./resource-xray").then(module => module.ResourceXray), { ssr: false, loading: ToolLoading });
const TextureExplorer = dynamic(() => import("./texture-explorer").then(module => module.TextureExplorer), { ssr: false, loading: ToolLoading });
const WeaponStudio = dynamic(() => import("./weapon-studio").then(module => module.WeaponStudio), { ssr: false, loading: ToolLoading });
const HandlingLab = dynamic(() => import("./handling-lab").then(module => module.HandlingLab), { ssr: false, loading: ToolLoading });
const ClothingStudio = dynamic(() => import("./clothing-studio").then(module => module.ClothingStudio), { ssr: false, loading: ToolLoading });
const VehicleWorkshop = dynamic(() => import("./vehicle-workshop").then(module => module.VehicleWorkshop), { ssr: false, loading: ToolLoading });
const TattooCreator = dynamic(() => import("./tattoo-creator").then(module => module.TattooCreator), { ssr: false, loading: ToolLoading });
const PhotoshopEditorLive = dynamic(() => import("./photoshop-editor-live").then(module => module.PhotoshopEditorLive), { ssr: false, loading: ToolLoading });

export type AtlasAccessUser = {
  username: string;
  keyHint: string;
  durationLabel: string;
  planTier: string;
  planLabel: string;
  creditsBalance: number;
  planCreditsBalance: number;
  packCreditsBalance: number;
  referralCreditsBalance: number;
  creditsGranted: number;
  expiresAt: string | null;
};

function StudioRoute({ user, tab, onBack }: { user: AtlasAccessUser; tab: StageTab; onBack: () => void }) {
  const { t } = useAtlasLanguage();
  return <div className="studio-route-wrap"><button className="studio-hub-float" onClick={onBack}><ArrowLeft size={14}/> {t("hub")}</button><AssetStudio accessUser={user} initialTab={tab}/></div>;
}
function TattooRoute({ onBack }: { onBack: () => void }) {
  const { t } = useAtlasLanguage();
  return <div className="tattoo-route-wrap"><button className="studio-hub-float tattoo-back" onClick={onBack}><ArrowLeft size={14}/> {t("hub")}</button><TattooCreator/></div>;
}

export function AtlasWorkspace({ accessUser, clerkEnabled = true, initialTool = null, initialClothingModule = "catalog" }: { accessUser: AtlasAccessUser; clerkEnabled?: boolean; initialTool?: AtlasToolId | null; initialClothingModule?: ClothingStudioModule | string }) {
  const { t, locale } = useAtlasLanguage();
  const legacyModule = initialTool ? LEGACY_CLOTHING_TOOL_MODULE[initialTool] : undefined;
  const normalizedInitialTool = legacyModule ? "clothingstudio" : initialTool;
  const [tool, setTool] = useState<AtlasToolId | null>(normalizedInitialTool);
  const [clothingModule] = useState<ClothingStudioModule>(() => normalizeClothingStudioModule(legacyModule || initialClothingModule));
  const [creditsBalance, setCreditsBalance] = useState(accessUser.creditsBalance);
  const [planCreditsBalance, setPlanCreditsBalance] = useState(accessUser.planCreditsBalance);
  const [packCreditsBalance, setPackCreditsBalance] = useState(accessUser.packCreditsBalance);
  const [referralCreditsBalance, setReferralCreditsBalance] = useState(accessUser.referralCreditsBalance);
  const [creditError, setCreditError] = useState("");
  const [openingTool, setOpeningTool] = useState<AtlasToolId | null>(null);
  const user = { ...accessUser, creditsBalance, planCreditsBalance, packCreditsBalance, referralCreditsBalance };
  const back = () => {
    setTool(null);
    setCreditError("");
    if (typeof window !== "undefined" && window.location.pathname !== "/") window.history.replaceState(null, "", "/");
  };
  const logout = async () => { try { await fetch("/api/auth/logout", { method: "POST" }); } finally { window.location.reload(); } };
  const unlinkLicense = async () => {
    if (!clerkEnabled) return logout();
    const response = await fetch("/api/auth/unlink-license", { method: "POST" });
    const result = await response.json().catch(() => ({})) as { error?: string };
    if (!response.ok) throw new Error(result.error || "Não foi possível sair da licença.");
    window.location.reload();
  };

  useEffect(() => {
    if (tool) document.documentElement.dataset.atlasTool = tool;
    else delete document.documentElement.dataset.atlasTool;
    return () => { delete document.documentElement.dataset.atlasTool; };
  }, [tool]);

  useEffect(() => {
    const ping = () => {
      void fetch("/api/public/presence", { method: "POST", keepalive: true }).catch(() => undefined);
    };
    ping();
    const timer = window.setInterval(ping, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const onCredits = (event: Event) => {
      const detail = (event as CustomEvent<{ creditsBalance?: number; planCreditsBalance?: number; packCreditsBalance?: number; referralCreditsBalance?: number }>).detail || {};
      if (typeof detail.creditsBalance === "number") setCreditsBalance(detail.creditsBalance);
      if (typeof detail.planCreditsBalance === "number") setPlanCreditsBalance(detail.planCreditsBalance);
      if (typeof detail.packCreditsBalance === "number") setPackCreditsBalance(detail.packCreditsBalance);
      if (typeof detail.referralCreditsBalance === "number") setReferralCreditsBalance(detail.referralCreditsBalance);
      setCreditError("");
    };
    const onCreditError = (event: Event) => {
      const detail = (event as CustomEvent<{ message?: string }>).detail;
      if (detail?.message) setCreditError(detail.message);
    };
    window.addEventListener("atlas:credits", onCredits);
    window.addEventListener("atlas:credit-error", onCreditError);
    return () => {
      window.removeEventListener("atlas:credits", onCredits);
      window.removeEventListener("atlas:credit-error", onCreditError);
    };
  }, []);

  const openTool = async (nextTool: AtlasToolId) => {
    if (openingTool) return;
    setCreditError("");
    setOpeningTool(nextTool);
    // Abrir, importar, analisar e editar é grátis. Crédito só sai no momento do export/download.
    setTool(LEGACY_CLOTHING_TOOL_MODULE[nextTool] ? "clothingstudio" : nextTool);
    setOpeningTool(null);
  };

  let content;
  if (!tool) content = <ToolsHub user={user} onOpen={openTool} onLogout={logout} onUnlinkLicense={unlinkLicense} creditError={creditError} openingTool={openingTool} clerkEnabled={clerkEnabled}/>;
  else if (tool === "atlaslink") content = <PhotoshopEditorLive onBack={back}/>;
  else if (tool === "xray") content = <ResourceXray onBack={back}/>;
  else if (tool === "vehicle" || tool === "armor") content = <VehicleWorkshop onBack={back}/>;
  else if (tool === "weapons") content = <WeaponStudio onBack={back}/>;
  else if (tool === "handlinglab") content = <HandlingLab onBack={back}/>;
  else if (tool === "addon") content = <AddonImporter onBack={back}/>;
  else if (tool === "doctor") content = <ResourceDoctor onBack={back}/>;
  else if (tool === "builder") content = <ResourceBuilder onBack={back}/>;
  else if (tool === "rpfconverter") content = <RpfConverter onBack={back}/>;
  else if (tool === "textures") content = <TextureExplorer onBack={back}/>;
  else if (tool === "vehiclepack") content = <VehiclePackBuilder onBack={back}/>;
  else if (tool === "mapopt") content = <ResourceOptimizer mode="map" onBack={back}/>;
  else if (tool === "vehicleopt") content = <ResourceOptimizer mode="vehicle" onBack={back}/>;
  else if (tool === "optimiser") content = <ResourceOptimizer mode="general" onBack={back}/>;
  else if (tool === "tattoo") content = <TattooRoute onBack={back}/>;
  else if (tool === "clothingstudio" || tool === "clothing" || tool === "clothingcatalog" || tool === "clothingpack" || tool === "pedstudio") content = <ClothingStudio initialModule={LEGACY_CLOTHING_TOOL_MODULE[tool] || clothingModule} onBack={back}/>;
  else content = <StudioRoute user={user} tab="uv" onBack={back}/>;

  const showCreditDock = Boolean(tool && tool !== "vehicle" && tool !== "armor");

  return <><ExperienceIntro/>{showCreditDock && <div className="atlas-credit-dock"><Coins size={13}/><span>{t("credits")}</span><b>{creditsBalance < 0 ? "∞ cr" : `${creditsBalance.toLocaleString(locale)} cr`}</b><em>{user.planLabel}</em><LanguageSwitcher compact/>{creditError && <small>{creditError}</small>}{clerkEnabled && <ClerkAccountButton enabled/>}</div>}{content}</>;
}
