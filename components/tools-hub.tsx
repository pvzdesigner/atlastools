"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Archive, BadgeDollarSign, BookOpen, Box, CarFront, Check, Coins, Copy, Download, FileImage, Gift, Grid3X3, Layers3, LoaderCircle, LockKeyhole, MessageSquareText, Palette, Rotate3D, Search, ShieldCheck, Shirt, Sparkles, Users, Zap } from "lucide-react";
import { ATLAS_TOOL_CREDIT_COSTS, canUseTool, creditCostForTool, isUnlimitedTool, minimumPlanLabel } from "@/lib/plans";
import { BrandMark } from "./brand-mark";
import { LanguageSwitcher, useAtlasLanguage, type AtlasLanguage } from "./language-provider";
import { usePerformanceMode } from "./use-performance-mode";
import { ClerkAccountButton } from "./clerk-auth-controls";
import { AccountLicenseMenu, GuidesPage, PricingPage, ReviewsPage, type HubPage, type HubUser } from "./hub-pages";
import { BorderGlow, GlassSurface, GooeyNav, ShapeBlur, SpotlightCard, TargetCursor } from "./react-bits/compat";

const discordUrl = "https://discord.gg/BefrBmvtv6";

export type AtlasToolId = keyof typeof ATLAS_TOOL_CREDIT_COSTS;
type Section = "core" | "shield" | "assets";
type IconName = "box" | "image" | "grid" | "palette" | "rotate" | "zap" | "download" | "layers" | "doctor" | "package" | "shirt" | "car" | "sparkles" | "archive";
type Tool = { id: AtlasToolId; title: string; description: string; status: "LIVE" | "BETA" | "NEW"; icon: IconName; section: Section; tags: string[]; feature?: boolean };

const tools: Tool[] = [
  { id: "vehicle", title: "Vehicle Editor", description: "Inspecione o veículo ao vivo, remova peças, configure blindagem, ajuste LODs e exporte o resource sem misturar edição de textura.", status: "LIVE", icon: "car", section: "shield", tags: ["PARTS", "ARMOR", "YFT"] },
  { id: "handlinglab", title: "RageCore Handling Lab", description: "Edite handling.meta em modo Basic ou Advanced, compare veículos, aplique presets, valide e exporte preservando entradas não alteradas.", status: "LIVE", icon: "car", section: "shield", tags: ["HANDLING.META", "PHYSICS", "DIFF"] },
  { id: "vehiclepack", title: "Vehicle Pack Builder", description: "Importe vários veículos, agrupe YFT/YTD/META e revise o carro selecionado antes de gerar um pack FiveM organizado.", status: "LIVE", icon: "car", section: "assets", tags: ["ZIP", "YFT", "YTD"] },
  { id: "sirens", title: "Siren Studio", description: "Monte padrões de luz em 32 etapas, importe carcols.meta, visualize o veículo e gere o sequencer pronto para FiveM.", status: "NEW", icon: "zap", section: "assets", tags: ["CARCOLS", "SIREN", "32 STEP"] },
  { id: "clothingstudio", title: "RageCore Clothing Studio", description: "Catálogo e criação de packs de roupas em um workspace mais limpo, sem editor de Ped ou pintura de textura.", status: "LIVE", icon: "shirt", section: "assets", tags: ["CATALOG", "YDD", "PACK"] },
  { id: "tattoo", title: "Tattoo Creator", description: "Crie tattoos nos corpos masculino/feminino e gere o pack FiveM. PRO+ exporta sem gastar créditos.", status: "BETA", icon: "layers", section: "assets", tags: ["PED", "YTD"] },
  { id: "weapons", title: "Weapon Studio", description: "Arsenal local, preview 3D, UV, camadas de textura e exportação Replace Vanilla em um único fluxo.", status: "LIVE", icon: "zap", section: "assets", tags: ["WEAPONS", "PNG", "UV"] },
  { id: "textureeditor", title: "Texture Studio", description: "Edite a livery pela camada real do YTD: o RageCore detecta o slot e o canal UV nativo, mostra o wireframe correto, posiciona sua arte com preview 3D ao vivo e exporta sem inventar UV.", status: "LIVE", icon: "image", section: "assets", tags: ["YFT", "YTD", "UV REAL"] },
  { id: "extractor", title: "Asset Extractor", description: "Inspecione YDD/YDR/YFT/YTD e extraia OBJ, UV, PNG ou DDS sem alterar o asset original.", status: "LIVE", icon: "box", section: "assets", tags: ["YDD", "YDR", "OBJ"] },
  { id: "xray", title: "RageCore X-Ray", description: "Analise dependências, arquivos órfãos, duplicados e risco de remoção dentro do resource.", status: "LIVE", icon: "doctor", section: "shield", tags: ["DEPENDENCIES", "SCAN", "SAFE DELETE"] },
  { id: "addon", title: "GTA5-Mods → FiveM", description: "Cole o link, extraia formatos compatíveis e gere o addon FiveM organizado automaticamente.", status: "LIVE", icon: "download", section: "core", tags: ["ADD-ON", "RESOURCE"] },
  { id: "rpfconverter", title: "DLC.RPF Converter", description: "Abra dlc.rpf, navegue por RPFs internos e extraia assets compatíveis para FiveM.", status: "LIVE", icon: "archive", section: "core", tags: ["RPF7", "DLC", "FIVEM"] },
  { id: "textures", title: "YTD Texture Explorer", description: "Abra um YTD, visualize todas as texturas e extraia PNG/DDS em lote.", status: "LIVE", icon: "image", section: "assets", tags: ["YTD", "DDS"] },
  { id: "files", title: "Biblioteca de Arquivos", description: "Reutilize uploads salvos localmente no navegador, pesquise assets e mantenha seus arquivos de trabalho organizados.", status: "NEW", icon: "archive", section: "core", tags: ["STORAGE", "LOCAL", "FILES"] },
  { id: "doctor", title: "Resource Doctor", description: "Encontre manifest ausente, META não declarado, pares quebrados e arquivos pesados.", status: "LIVE", icon: "doctor", section: "shield", tags: ["REPAIR", "SCAN"] },
  { id: "builder", title: "Resource Builder", description: "Transforme arquivos soltos, ZIPs ou pastas em uma estrutura limpa com fxmanifest.", status: "LIVE", icon: "package", section: "core", tags: ["BUILD", "FXMANIFEST"] },
  { id: "optimiser", title: "RageCore Optimiser", description: "Um único optimizador para veículos, mapas/MLOs e resources, com ações conservadoras e relatório.", status: "LIVE", icon: "zap", section: "core", tags: ["CAR", "MAP", "MEMORY"] },
  { id: "manifest", title: "Manifest", description: "Gere o fxmanifest.lua a partir da pasta, confira um existente ou baixe um resource base.", status: "NEW", icon: "package", section: "core", tags: ["FXMANIFEST"] },
  { id: "luaperf", title: "Desempenho Lua", description: "Encontre loops por quadro, natives pesadas e eventos em excesso. Lê também o resmon.", status: "NEW", icon: "zap", section: "core", tags: ["LUA", "RESMON"] },
  { id: "frameworks", title: "Frameworks", description: "QBCore, Qbox, ESX, vRP e Creative lado a lado, com bridge automática.", status: "NEW", icon: "grid", section: "core", tags: ["BRIDGE", "FRAMEWORK"] },
  { id: "converters", title: "Conversores", description: "Hash joaat, coordenadas em cinco formatos e tempo em milissegundos.", status: "NEW", icon: "grid", section: "core", tags: ["JOAAT", "COORDS"] },
  { id: "scriptaudit", title: "Auditor de scripts", description: "Ache triggers abertos, SQL injection, webhooks e backdoors. Baixe a versão blindada.", status: "NEW", icon: "doctor", section: "shield", tags: ["LUA", "BACKDOOR"] },
  { id: "servercfg", title: "Servidor", description: "Gere o server.cfg blindado, confira o atual e revise o txAdmin.", status: "NEW", icon: "package", section: "shield", tags: ["SERVER.CFG", "TXADMIN"] },
  { id: "eventguard", title: "Anticheat de eventos", description: "Resource pronto contra explosões, armas, entidades e tarefas forjadas.", status: "NEW", icon: "doctor", section: "shield", tags: ["ANTICHEAT", "EVENTOS"] },
  { id: "escrow", title: "Escrow e anti-dump", description: "Decida o que fica editável e baixe o pacote pronto para o portal do Cfx.re.", status: "NEW", icon: "archive", section: "shield", tags: ["ESCROW", "ANTI-DUMP"] },
  { id: "metaarmor", title: "Blindagem por META", description: "Resistência no handling.meta e flags de vidro no vehicles.meta.", status: "NEW", icon: "car", section: "shield", tags: ["HANDLING", "VEHICLES.META"] },
  { id: "compliance", title: "Regras do Cfx.re", description: "Marcas reais, mecânicas proibidas e pagamento fora da Tebex.", status: "NEW", icon: "grid", section: "shield", tags: ["CFX", "REGRAS"] },
  { id: "uvmodel", title: "UV e modelo", description: "Mapa UV, modelo 3D com textura, ajuste de UV e exportação em PNG e OBJ.", status: "NEW", icon: "box", section: "assets", tags: ["UV", "OBJ", "PNG"] },
  { id: "ytdstudio", title: "YTD Studio", description: "Extraia, troque e reduza texturas, com a memória de streaming ao vivo.", status: "NEW", icon: "image", section: "assets", tags: ["YTD", "STREAMING"] },
  { id: "rageformats", title: "Formatos RAGE", description: "Tipo, edição, memória e integridade de qualquer arquivo do jogo.", status: "NEW", icon: "box", section: "assets", tags: ["RSC7", "FORMATO"] },
  { id: "metaxml", title: "META e XML", description: "Valide com a linha exata do erro, formate e descubra o data_file.", status: "NEW", icon: "grid", section: "core", tags: ["META", "XML"] },
 ];

const toolDescriptionsEn: Partial<Record<AtlasToolId, string>> = {
  files: "Reuse files saved locally in this browser across RageCore workflows.",
  sirens: "Build 32-step emergency light patterns, import carcols.meta and export a valid siren setting.",
  extractor: "Extract clothing UVs from YDD plus OBJ, PNG and DDS. For vehicles, use Organized UV in Vehicle Editor.",
  clothingstudio: "Clothing catalog and pack creation in a cleaner workspace, without ped or texture-paint editors.",
  xray: "Analyze dependencies, orphan files, duplicates and removal risk inside a resource.",
  vehicle: "Inspect the live vehicle, remove parts, configure armor, tune LODs and export without mixing in texture editing.",
  textureeditor: "Edit the real YTD livery layer with native shader UV detection, accurate wireframe, live 3D placement and FiveM-safe export.",
  weapons: "Local weapon catalog with 3D preview, automatic UV and direct PNG skin import.",
  clothing: "Open YDD, import a PNG layer and rebuild the YTD with the texture name expected by the clothing item.",
  clothingcatalog: "Catalog of YDD and OBJ clothing with 3D preview and free individual downloads.",
  tattoo: "Place tattoos on male/female peds and build a FiveM tattoo pack. PRO+ exports without credits.",
  addon: "Import compatible ZIP/OIV/RPF packages and generate an organized FiveM addon resource.",
  rpfconverter: "Open dlc.rpf, browse nested RPFs and extract YFT, YTD, YDR, META and other FiveM files.",
  textures: "Open a YTD, preview every texture and batch extract PNG/DDS.",
  clothingpack: "Import clothing ZIPs, pair GTA YDD/YTD naming correctly and review the garment itself in a textured 3D preview before export.",
  vehiclepack: "Import vehicle ZIPs, group YFT/YTD/META files and review only the selected car in a lazy-loaded 3D preview before export.",
  pedstudio: "Ped texture creator with real YDD UVs, PNG layers, live 3D preview and validated YTD export.",
  handlinglab: "Edit handling.meta in Basic or Advanced mode, compare vehicles, apply presets, validate and preserve untouched entries.",
  doctor: "Find missing manifests, undeclared META files, broken pairs and oversized files.",
  builder: "Turn loose files, ZIPs or folders into a clean resource structure with fxmanifest.",
  optimiser: "Optimize vehicles, maps/MLOs and resources: memory, textures, duplicates and action reports.",
};

const toolDescriptionsEs: Partial<Record<AtlasToolId, string>> = {
  files: "Reutiliza archivos guardados localmente en este navegador dentro de RageCore.",
  sirens: "Crea patrones de luces de emergencia de 32 pasos, importa carcols.meta y exporta el ajuste de sirena.",
  extractor: "Extrae UV de ropa YDD además de OBJ, PNG y DDS. Para vehículos, usa UV Organizado en Vehicle Editor.",
  clothingstudio: "Catálogo y creación de packs de ropa en un workspace más limpio, sin editor de Ped ni pintura de texturas.",
  xray: "Analiza dependencias, archivos huérfanos, duplicados y riesgo de eliminación dentro del resource.",
  vehicle: "Inspecciona el vehículo en vivo, elimina piezas, configura blindaje, ajusta LODs y exporta sin mezclar edición de texturas.",
  textureeditor: "Edita la capa real de livery del YTD con detección del UV nativo del shader, wireframe correcto, preview 3D en vivo y exportación segura para FiveM.",
  weapons: "Catálogo local de armas con preview 3D, UV automático e importación directa de skins PNG.",
  clothing: "Abre YDD, importa un PNG como layer y reconstruye el YTD con el nombre de textura esperado.",
  clothingcatalog: "Catálogo de ropa YDD/OBJ con preview 3D y descarga individual gratuita.",
  tattoo: "Crea tattoos en peds masculino/femenino y genera el pack FiveM. PRO+ exporta sin gastar créditos.",
  addon: "Importa paquetes ZIP/OIV/RPF compatibles y genera automáticamente un addon FiveM organizado.",
  rpfconverter: "Abre dlc.rpf, navega por RPF internos y extrae YFT, YTD, YDR, META y otros archivos FiveM.",
  textures: "Abre un YTD, visualiza todas las texturas y extrae PNG/DDS por lote.",
  clothingpack: "Importa ZIPs de ropa, agrupa correctamente YDD/YTD de GTA y revisa solo la prenda 3D con texturas antes de exportar.",
  vehiclepack: "Importa ZIPs con varios vehículos, agrupa YFT/YTD/META y revisa solo el coche seleccionado en 3D antes de exportar.",
  pedstudio: "Creador de texturas para Peds con UV real del YDD, layers PNG, preview 3D en vivo y exportación YTD validada.",
  handlinglab: "Edita handling.meta en modo Basic o Advanced, compara vehículos, aplica presets, valida y preserva entradas sin cambios.",
  doctor: "Encuentra manifests ausentes, META no declarados, pares rotos y archivos pesados.",
  builder: "Convierte archivos, ZIPs o carpetas en una estructura limpia con fxmanifest.",
  optimiser: "Optimiza vehículos, mapas/MLOs y resources: memoria, texturas, duplicados e informe de acciones.",
};

function localizeTool(tool: Tool, language: AtlasLanguage): Tool {
  if (language === "pt-BR") return tool;
  if (language === "es-ES") return { ...tool, description: toolDescriptionsEs[tool.id] || tool.description };
  return { ...tool, description: toolDescriptionsEn[tool.id] || tool.description };
}

function ToolIcon({ name }: { name: IconName }) {
  const props = { size: 18 };
  if (name === "sparkles") return <Sparkles {...props} />;
  if (name === "archive") return <Archive {...props} />;
  if (name === "image") return <FileImage {...props} />;
  if (name === "grid") return <Grid3X3 {...props} />;
  if (name === "palette") return <Palette {...props} />;
  if (name === "rotate") return <Rotate3D {...props} />;
  if (name === "zap") return <Zap {...props} />;
  if (name === "download") return <Download {...props} />;
  if (name === "layers") return <Layers3 {...props} />;
  if (name === "doctor") return <Search {...props} />;
  if (name === "shirt") return <Shirt {...props} />;
  if (name === "car") return <CarFront {...props} />;
  return <Box {...props} />;
}

function creditText(balance: number, locale = "pt-BR") { return balance < 0 ? "∞ cr" : `${balance.toLocaleString(locale)} cr`; }

function ToolCard({ tool, planTier, onOpen, opening }: { tool: Tool; planTier: string; onOpen: (id: AtlasToolId) => void; opening: boolean }) {
  const { t } = useAtlasLanguage();
  const unlocked = canUseTool(planTier, tool.id);
  const unlimited = isUnlimitedTool(planTier, tool.id);
  const cost = creditCostForTool(tool.id, planTier);
  return <SpotlightCard className="v892-tool-spotlight" spotlightColor="rgba(242,240,234,0.099)">
    <button className={`v7-tool-card ${tool.feature ? "v74-ai-feature-card" : ""} ${unlocked ? "" : "locked"}`} onClick={() => onOpen(tool.id)} disabled={opening}>
      {tool.feature && <div className="v74-ai-card-orbit" aria-hidden><i/><i/><i/></div>}
      <div className="v7-tool-card-top"><span className="v7-tool-icon"><ToolIcon name={tool.icon}/></span><div className="v7-card-badges">{!unlocked ? <b className="v7-plan-lock"><LockKeyhole size={11}/>{minimumPlanLabel(tool.id).replace("RageCore ", "")}+</b> : <b className="v7-credit-cost"><Coins size={11}/>{unlimited ? t("included") : cost === 0 ? t("free") : `${cost} cr/export`}</b>}<b className={`v7-status ${tool.status.toLowerCase()}`}>{tool.status}</b></div></div>
      <div className="v7-tool-copy"><h3>{tool.title}</h3><p>{tool.description}</p></div>
      <div className="v7-tool-bottom"><div>{tool.tags.slice(0,3).map(tag => <span key={tag}>{tag}</span>)}</div><i>{opening ? <LoaderCircle className="spin" size={15}/> : unlocked ? "↗" : <LockKeyhole size={14}/>}</i></div>
    </button>
  </SpotlightCard>;
}

function PageNav({ page, setPage }: { page: HubPage; setPage: (page: HubPage) => void }) {
  const { t } = useAtlasLanguage();
  const items: Array<{ id: HubPage; label: string; icon: ReactNode }> = [
    { id: "tools", label: t("navTools"), icon: <Grid3X3 size={14}/> },
    { id: "reviews", label: t("navReviews"), icon: <MessageSquareText size={14}/> },
    { id: "guides", label: t("navGuides"), icon: <BookOpen size={14}/> },
    { id: "pricing", label: t("navPricing"), icon: <BadgeDollarSign size={14}/> },
  ];
  return <nav>{items.map(item => <button key={item.id} className={page === item.id ? "active" : ""} onClick={() => setPage(item.id)}>{item.icon}{item.label}</button>)}</nav>;
}

function ReactPageNav({ page, setPage }: { page: HubPage; setPage: (page: HubPage) => void }) {
  const { t } = useAtlasLanguage();
  const pages: HubPage[] = ["tools", "reviews", "guides", "pricing"];
  const items = [
    { label: t("navTools"), href: "#workspace-tools" },
    { label: t("navReviews"), href: "#workspace-reviews" },
    { label: t("navGuides"), href: "#workspace-guides" },
    { label: t("navPlans"), href: "#workspace-pricing" },
  ];
  const activeIndex = Math.max(0, pages.indexOf(page));
  return <div className="v892-hub-react-nav">
    <GlassSurface width={430} height={46} borderRadius={17} displace={6} distortionScale={-95} redOffset={6} greenOffset={10} blueOffset={16} brightness={50} opacity={0.72} mixBlendMode="screen" className="v892-hub-glass">
      <GooeyNav items={items} initialActiveIndex={activeIndex} particleCount={10} particleDistances={[58, 8]} particleR={64} animationTime={420} timeVariance={180} colors={[1,2,3,1,2,3,4]} onSelect={(index: number) => setPage(pages[index] || "tools")}/>
    </GlassSurface>
  </div>;
}

type ReferralSummary = { code: string; invites: number; earnedCredits: number; balance: number; rewardPerInvite: number; referralPath: string };

function ReferralCard() {
  const [summary, setSummary] = useState<ReferralSummary | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void fetch("/api/referrals", { cache: "no-store" }).then(async response => {
      const data = await response.json() as ReferralSummary & { error?: string };
      if (!response.ok) throw new Error(data.error || "Não foi possível carregar seu convite.");
      if (active) setSummary(data);
    }).catch(err => { if (active) setError(err instanceof Error ? err.message : "Falha ao carregar convite."); });
    return () => { active = false; };
  }, []);
  const link = summary && typeof window !== "undefined" ? `${window.location.origin}${summary.referralPath}` : "";
  const copy = async () => {
    if (!link) return;
    try { await navigator.clipboard.writeText(link); setCopied(true); window.setTimeout(() => setCopied(false), 1800); }
    catch { setError("Não foi possível copiar automaticamente. Selecione o link manualmente."); }
  };
  return <SpotlightCard className="v8102-referral-card" spotlightColor="rgba(242,240,234,0.112)">
    <div className="v8102-referral-inner">
      <div className="v8102-referral-copy"><span><Gift size={14}/> CONVIDE E GANHE</span><h3>+10 créditos por novo usuário</h3><p>Compartilhe seu link. Quando uma conta nova entrar pela primeira vez, os 10 créditos caem na sua carteira de convites. Auto-convite e contas já ativadas não geram recompensa.</p></div>
      <div className="v8102-referral-stats"><div><Users size={15}/><strong>{summary?.invites ?? "—"}</strong><small>convites válidos</small></div><div><Coins size={15}/><strong>{summary?.earnedCredits ?? "—"}</strong><small>cr ganhos</small></div><div><Zap size={15}/><strong>{summary?.balance ?? "—"}</strong><small>cr disponíveis</small></div></div>
      <div className="v8102-referral-link">
        <input aria-label="Seu link de convite" readOnly value={link || (error ? "Convite indisponível" : "Gerando seu link…")}/><button onClick={() => void copy()} disabled={!link}>{copied ? <Check size={14}/> : <Copy size={14}/>} {copied ? "Copiado" : "Copiar link"}</button>
      </div>
      {error && <small className="v8102-referral-error">{error}</small>}
    </div>
  </SpotlightCard>;
}

function ToolsDashboard({ user, onOpen, creditError, openingTool }: { user: HubUser; onOpen: (tool: AtlasToolId) => void; creditError: string; openingTool: AtlasToolId | null }) {
  const { t, language, locale } = useAtlasLanguage();
  const performance = usePerformanceMode();
  const localizedTools = useMemo(() => tools.map((tool) => localizeTool(tool, language)), [language]);
  const [query, setQuery] = useState("");
  const [section, setSection] = useState<"all" | Section>("all");
  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    return localizedTools.filter(tool => (section === "all" || tool.section === section) && (!term || `${tool.title} ${tool.description} ${tool.tags.join(" ")}`.toLowerCase().includes(term)));
  }, [query, section, localizedTools]);
  return <>
    <section className="v7-dashboard v892-dashboard">
      {!performance.lite && <div className="v892-hub-shape" aria-hidden><ShapeBlur variation={0} pixelRatioProp={performance.pixelRatio} shapeSize={0.42} roundness={0.58} borderSize={0.035} circleSize={0.42} circleEdge={1}/></div>}
      <div className="v7-hero-copy"><span className="v7-eyebrow"><i/> {t("workspace")}</span><h1>{t("workspaceTitle")}</h1><p>{t("workspaceText")}</p><div className="v7-hero-chips"><span>{user.planLabel}</span><span>{creditText(user.creditsBalance, locale)}</span><span>EXPORT CREDITS</span></div>{creditError && <div className="v7-credit-error">{creditError}</div>}</div>
      <BorderGlow className="v892-command-glow" edgeSensitivity={34} glowColor="11 100 64" backgroundColor="#0e1114" borderRadius={18} glowRadius={26} glowIntensity={0.72} coneSpread={22} colors={["#f2f0ea", "#f2f0ea", "#f2f0ea"]}>
        <div className="v7-command-card"><div className="v7-command-head"><span>{t("toolFinder")}</span><b>⌘ K</b></div><div className="v7-search"><Search size={17}/><input value={query} onChange={event => setQuery(event.target.value)} placeholder={t("searchTool")}/></div><div className="v7-command-stats"><div><strong>FOCO</strong><small>workflows integrados</small></div><div><strong>{creditText(user.creditsBalance, locale)}</strong><small>{t("totalBalance")}</small></div><div><strong>{user.packCreditsBalance.toLocaleString(locale)}</strong><small>{t("packCredits")}</small></div></div></div>
      </BorderGlow>
    </section>

    <section className="v74-stat-strip"><article><Grid3X3 size={19}/><div><strong>SUÍTE</strong><span>workflows com função clara</span></div></article><article><Coins size={19}/><div><strong>{creditText(user.creditsBalance, locale)}</strong><span>{t("availableBalance")}</span></div></article><article><ShieldCheck size={19}/><div><strong>{user.planLabel.replace("RageCore ", "")}</strong><span>{t("currentAccess")}</span></div></article><article><Sparkles size={19}/><div><strong>RAGE / FiveM</strong><span>YDD · YFT · YDR · YTD · YMAP</span></div></article></section>

    <section className="v7-tools-section" id="tools"><header><div><span>{t("toolLibrary")}</span><h2>{section === "all" ? "Workflows RageCore" : section === "core" ? "RageCore Core" : section === "shield" ? "RageCore Shield" : "RageCore Assets"}</h2></div><div className="v74-tool-controls"><div><button className={section === "all" ? "active" : ""} onClick={() => setSection("all")}>{t("all")}</button><button className={section === "core" ? "active" : ""} onClick={() => setSection("core")}>Core</button><button className={section === "shield" ? "active" : ""} onClick={() => setSection("shield")}>Shield</button><button className={section === "assets" ? "active" : ""} onClick={() => setSection("assets")}>Assets</button></div><b>WORKFLOWS</b></div></header><div className="v7-tools-grid">{visible.map(tool => <ToolCard key={tool.id} tool={tool} planTier={user.planTier} onOpen={onOpen} opening={openingTool === tool.id}/>)}</div></section>

    <section className="v8103-referral-bottom" aria-label="Programa de indicação"><ReferralCard/></section>
  </>;
}

export function ToolsHub({ user, onOpen, onLogout, onUnlinkLicense, creditError = "", openingTool = null, clerkEnabled = true }: {
  user: HubUser;
  onOpen: (tool: AtlasToolId) => void;
  onLogout: () => void;
  onUnlinkLicense: () => Promise<void> | void;
  creditError?: string;
  openingTool?: AtlasToolId | null;
  clerkEnabled?: boolean;
}) {
  const [page, setPage] = useState<HubPage>("tools");
  const { t, locale } = useAtlasLanguage();
  const performance = usePerformanceMode();
  return <main className="v7-hub v74-hub v892-hub">
    {!performance.lite && <TargetCursor targetSelector=".v892-hub button, .v892-hub a, .v892-hub summary" spinDuration={2} hideDefaultCursor={true} parallaxOn={true} cursorColor="#f2f0ea" cursorColorOnTarget="#f2f0ea"/>}
    <div className="v7-ambient v7-ambient-a"/><div className="v7-ambient v7-ambient-b"/><div className="v74-grid-glow"/>
    <header className="v7-topbar v74-topbar v892-topbar">
      <BrandMark/>{performance.lite ? <PageNav page={page} setPage={setPage}/> : <ReactPageNav page={page} setPage={setPage}/>}<div className="v892-mobile-page-nav"><PageNav page={page} setPage={setPage}/></div>
      <div className="v7-user"><LanguageSwitcher compact/><details className="v73-credit-menu"><summary><Coins size={13}/><span>{t("credits")}</span><b>{creditText(user.creditsBalance, locale)}</b></summary><div className="v73-credit-popover"><header><span>Saldo RageCore</span><strong>{creditText(user.creditsBalance, locale)}</strong></header><div><span>{t("plan")}</span><b>{user.planCreditsBalance < 0 ? "∞" : `${user.planCreditsBalance} cr`}</b></div><div><span>{t("packs")}</span><b>{user.packCreditsBalance} cr</b></div><div><span>{t("referrals")}</span><b>{user.referralCreditsBalance} cr</b></div><small>{t("debitExport")}</small><a href={discordUrl} target="_blank" rel="noreferrer">{t("buyCredits")}</a></div></details><AccountLicenseMenu user={user} onUnlink={onUnlinkLicense}/><span><ShieldCheck size={13}/><b>{user.username}</b><small>{user.planLabel}</small></span>{clerkEnabled ? <ClerkAccountButton enabled/> : <button onClick={onLogout}>{t("logout")}</button>}</div>
    </header>

    {page === "tools" ? <ToolsDashboard user={user} onOpen={onOpen} creditError={creditError} openingTool={openingTool}/> : page === "reviews" ? <ReviewsPage user={user}/> : page === "guides" ? <GuidesPage/> : <PricingPage user={user}/>} 

    <footer className="v7-footer"><BrandMark/><span>{user.planTier === "free" && user.keyHint === "FREE" ? "Conta FREE" : `Key •••••-${user.keyHint}`}</span><small>{user.planLabel} · {creditText(user.creditsBalance, locale)}</small></footer>
  </main>;
}
