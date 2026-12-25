"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { ArrowLeft } from "lucide-react";
import type { StageTab } from "./asset-studio";
import { ExperienceIntro } from "./experience-intro";
import { ToolsHub, type AtlasToolId } from "./tools-hub";
import { useAtlasLanguage } from "./language-provider";
import { LEGACY_CLOTHING_TOOL_MODULE, normalizeClothingStudioModule, type ClothingStudioModule } from "@/lib/clothing-studio";
import { ATLAS_TOOL_CREDIT_COSTS } from "@/lib/plans";
import { isPanelTool } from "./panel-tools/panel-tools";
import ThoughtLine from "./react-bits/ThoughtLine/ThoughtLine";

function ToolLoading() {
  const { t } = useAtlasLanguage();
  return <div className="clean-tool-center atlas-thought-loading" role="status" aria-live="polite"><ThoughtLine working label={t("loadingEditor")} steps={["Abrindo módulo", "Restaurando sessão", "Preparando preview"]} fontSize={13} breathPeriod={1.6} breathDepth={0.45} showTimer/></div>;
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
const TextureReplacer = dynamic(() => import("./texture-replacer").then(module => module.TextureReplacer), { ssr: false, loading: ToolLoading });
const WeaponStudio = dynamic(() => import("./weapon-studio").then(module => module.WeaponStudio), { ssr: false, loading: ToolLoading });
const HandlingLab = dynamic(() => import("./handling-lab").then(module => module.HandlingLab), { ssr: false, loading: ToolLoading });
const ClothingStudio = dynamic(() => import("./clothing-studio").then(module => module.ClothingStudio), { ssr: false, loading: ToolLoading });
const VehicleWorkshop = dynamic(() => import("./vehicle-workshop").then(module => module.VehicleWorkshop), { ssr: false, loading: ToolLoading });
const TattooCreator = dynamic(() => import("./tattoo-creator").then(module => module.TattooCreator), { ssr: false, loading: ToolLoading });
const SirenStudio = dynamic(() => import("./siren-studio").then(module => module.SirenStudio), { ssr: false, loading: ToolLoading });
const PanelTool = dynamic(() => import("./panel-tools/panel-tools").then(module => module.PanelTool), { ssr: false, loading: ToolLoading });
const AssetLibraryTool = dynamic(() => import("./uploaded-file-library").then(module => module.AssetLibraryTool), { ssr: false, loading: ToolLoading });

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
  const { t } = useAtlasLanguage();
  const legacyModule = initialTool ? LEGACY_CLOTHING_TOOL_MODULE[initialTool] : undefined;
  const normalizedInitialTool = legacyModule ? "clothingstudio" : initialTool;
  const [tool, setTool] = useState<AtlasToolId | null>(normalizedInitialTool);
  const [sessionRestored, setSessionRestored] = useState(Boolean(normalizedInitialTool));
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
    if (typeof window !== "undefined") {
      window.localStorage.removeItem("atlas:workspace-route:v1");
      window.history.replaceState(null, "", "/");
    }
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
    if (normalizedInitialTool) {
      setSessionRestored(true);
      return;
    }
    try {
      const routeTool = new URL(window.location.href).searchParams.get("tool");
      if (routeTool && Object.prototype.hasOwnProperty.call(ATLAS_TOOL_CREDIT_COSTS, routeTool)) {
        const restored = routeTool as AtlasToolId;
        setTool(LEGACY_CLOTHING_TOOL_MODULE[restored] ? "clothingstudio" : restored);
      } else {
        const raw = window.localStorage.getItem("atlas:workspace-route:v1");
        if (raw) {
          const saved = JSON.parse(raw) as { tool?: string; updatedAt?: number };
          const fresh = typeof saved.updatedAt === "number" && Date.now() - saved.updatedAt < 12 * 60 * 60 * 1000;
          if (fresh && saved.tool && Object.prototype.hasOwnProperty.call(ATLAS_TOOL_CREDIT_COSTS, saved.tool)) {
            const restored = saved.tool as AtlasToolId;
            setTool(LEGACY_CLOTHING_TOOL_MODULE[restored] ? "clothingstudio" : restored);
          } else {
            window.localStorage.removeItem("atlas:workspace-route:v1");
          }
        }
      }
    } catch {
      window.localStorage.removeItem("atlas:workspace-route:v1");
    } finally {
      setSessionRestored(true);
    }
  }, [normalizedInitialTool]);

  useEffect(() => {
    if (!sessionRestored || !tool) return;
    window.localStorage.setItem("atlas:workspace-route:v1", JSON.stringify({ tool, updatedAt: Date.now() }));
    const url = new URL(window.location.href);
    url.searchParams.set("tool", tool);
    window.history.replaceState(null, "", `${url.pathname}?${url.searchParams.toString()}${url.hash}`);
  }, [tool, sessionRestored]);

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
  if (!sessionRestored) content = <ToolLoading/>;
  else if (!tool) content = <ToolsHub user={user} onOpen={openTool} onLogout={logout} onUnlinkLicense={unlinkLicense} creditError={creditError} openingTool={openingTool} clerkEnabled={clerkEnabled}/>;
  else if (isPanelTool(tool)) content = <PanelTool tool={tool} onBack={back}/>;
  else if (tool === "xray") content = <ResourceXray onBack={back}/>;
  else if (tool === "vehicle" || tool === "armor") content = <VehicleWorkshop onBack={back} start={tool === "armor" ? "armor" : "parts"}/>;
  else if (tool === "weapons") content = <WeaponStudio onBack={back}/>;
  else if (tool === "handlinglab") content = <HandlingLab onBack={back}/>;
  else if (tool === "sirens") content = <SirenStudio onBack={back}/>;
  else if (tool === "files") content = <AssetLibraryTool onBack={back}/>;
  else if (tool === "addon") content = <AddonImporter onBack={back}/>;
  else if (tool === "doctor") content = <ResourceDoctor onBack={back}/>;
  else if (tool === "builder") content = <ResourceBuilder onBack={back}/>;
  else if (tool === "rpfconverter") content = <RpfConverter onBack={back}/>;
  else if (tool === "textures") content = <TextureExplorer onBack={back}/>;
  else if (tool === "textureeditor") content = <TextureReplacer onBack={back}/>;
  else if (tool === "clothing" || tool === "pedstudio") content = <TextureReplacer onBack={back}/>;
  else if (tool === "vehiclepack") content = <VehiclePackBuilder onBack={back}/>;
  else if (tool === "mapopt") content = <ResourceOptimizer mode="map" onBack={back}/>;
  else if (tool === "vehicleopt") content = <ResourceOptimizer mode="vehicle" onBack={back}/>;
  else if (tool === "optimiser") content = <ResourceOptimizer mode="general" onBack={back}/>;
  else if (tool === "tattoo") content = <TattooRoute onBack={back}/>;
  else if (tool === "clothingstudio" || tool === "clothingcatalog" || tool === "clothingpack") content = <ClothingStudio initialModule={LEGACY_CLOTHING_TOOL_MODULE[tool] || clothingModule} onBack={back}/>;
  else content = <StudioRoute user={user} tab="uv" onBack={back}/>;

  // Editors keep the full canvas/toolbar area unobstructed. Credit/account
  // controls live in the hub; export flows still display cost before charging.
  return <><ExperienceIntro/>{content}</>;
}
