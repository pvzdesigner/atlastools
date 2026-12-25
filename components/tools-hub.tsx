"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Archive, BadgeDollarSign, BookOpen, Box, CarFront, Check, Coins, Copy, Download, FileImage, Gift, Grid3X3, Layers3, LoaderCircle, LockKeyhole, MessageSquareText, Palette, Rotate3D, Search, ShieldCheck, Shirt, Sparkles, Users, Zap } from "lucide-react";
import { ATLAS_TOOL_CREDIT_COSTS, canUseTool, creditCostForTool, isUnlimitedTool, minimumPlanLabel } from "@/lib/plans";
import { BrandMark } from "./brand-mark";
import { LanguageSwitcher, useAtlasLanguage, type AtlasLanguage } from "./language-provider";
import { usePerformanceMode } from "./use-performance-mode";
import { ClerkAccountButton } from "./clerk-auth-controls";
import { AccountLicenseMenu, GuidesPage, PricingPage, ReviewsPage, type HubPage, type HubUser } from "./hub-pages";
import { GlassSurface, GooeyNav, SpotlightCard, TargetCursor } from "./react-bits/compat";

const discordUrl = "https://discord.gg/BefrBmvtv6";

export type AtlasToolId = keyof typeof ATLAS_TOOL_CREDIT_COSTS;
type Section = "core" | "shield" | "assets";
type IconName = "box" | "image" | "grid" | "palette" | "rotate" | "zap" | "download" | "layers" | "doctor" | "package" | "shirt" | "car" | "sparkles" | "archive";
type Tool = { id: AtlasToolId; title: string; description: string; status: "LIVE" | "BETA" | "NEW"; icon: IconName; section: Section; tags: string[]; feature?: boolean };

const tools: Tool[] = [
  { id: "vehicle", title: "Vehicle Editor", description: "Clique direto nos vidros, escolha o nível de blindagem e exporte o carro pronto para o servidor.", status: "LIVE", icon: "car", section: "shield", tags: ["PARTS", "ARMOR", "YFT"] },
  { id: "handlinglab", title: "RageCore Handling Lab", description: "Ajuste o handling.meta no modo básico ou avançado e compare veículos antes de salvar.", status: "LIVE", icon: "car", section: "shield", tags: ["HANDLING.META", "PHYSICS", "DIFF"] },
  { id: "vehiclepack", title: "Vehicle Pack Builder", description: "Junte vários carros, revise cada um em 3D e gere um pack FiveM organizado.", status: "LIVE", icon: "car", section: "assets", tags: ["ZIP", "YFT", "YTD"] },
  { id: "sirens", title: "Siren Studio", description: "Desenhe padrões de giroflex em 32 etapas e exporte o carcols.meta pronto.", status: "NEW", icon: "zap", section: "assets", tags: ["CARCOLS", "SIREN", "32 STEP"] },
  { id: "clothingstudio", title: "RageCore Clothing Studio", description: "Navegue pelo catálogo, pinte as peças e monte seu pack de roupas.", status: "LIVE", icon: "shirt", section: "assets", tags: ["CATALOG", "YDD", "PACK"] },
  { id: "tattoo", title: "Tattoo Creator", description: "Envie seu PNG, posicione no corpo masculino ou feminino e gere o pack de tatuagens.", status: "BETA", icon: "layers", section: "assets", tags: ["PED", "YTD"] },
  { id: "weapons", title: "Weapon Studio", description: "Catálogo de armas com preview 3D, UV e skins em PNG para Replace Vanilla.", status: "LIVE", icon: "zap", section: "assets", tags: ["WEAPONS", "PNG", "UV"] },
  { id: "textureeditor", title: "Texture Studio", description: "Pinte a livery sobre a camada real do YTD, com UV nativo e preview 3D ao vivo.", status: "LIVE", icon: "image", section: "assets", tags: ["YFT", "YTD", "UV REAL"] },
  { id: "extractor", title: "Asset Extractor", description: "Abra YDD, YDR, YFT e YTD e extraia OBJ, UV, PNG ou DDS sem tocar no original.", status: "LIVE", icon: "box", section: "assets", tags: ["YDD", "YDR", "OBJ"] },
  { id: "xray", title: "RageCore X-Ray", description: "Mapeie dependências, arquivos órfãos e duplicados antes de remover qualquer coisa.", status: "LIVE", icon: "doctor", section: "shield", tags: ["DEPENDENCIES", "SCAN", "SAFE DELETE"] },
  { id: "addon", title: "GTA5-Mods → FiveM", description: "Cole o link do mod e receba um addon FiveM organizado automaticamente.", status: "LIVE", icon: "download", section: "core", tags: ["ADD-ON", "RESOURCE"] },
  { id: "rpfconverter", title: "DLC.RPF Converter", description: "Abra dlc.rpf, navegue pelos RPFs internos e extraia os assets para FiveM.", status: "LIVE", icon: "archive", section: "core", tags: ["RPF7", "DLC", "FIVEM"] },
  { id: "textures", title: "YTD Texture Explorer", description: "Veja todas as texturas de um YTD e extraia PNG ou DDS em lote.", status: "LIVE", icon: "image", section: "assets", tags: ["YTD", "DDS"] },
  { id: "files", title: "Biblioteca de Arquivos", description: "Seus uploads ficam salvos no navegador para reutilizar em qualquer módulo.", status: "NEW", icon: "archive", section: "core", tags: ["STORAGE", "LOCAL", "FILES"] },
  { id: "doctor", title: "Resource Doctor", description: "Detecte manifest ausente, META não declarado, pares quebrados e arquivos pesados.", status: "LIVE", icon: "doctor", section: "shield", tags: ["REPAIR", "SCAN"] },
  { id: "builder", title: "Resource Builder", description: "Transforme arquivos soltos, ZIPs ou pastas em um resource limpo com fxmanifest.", status: "LIVE", icon: "package", section: "core", tags: ["BUILD", "FXMANIFEST"] },
  { id: "optimiser", title: "RageCore Optimiser", description: "Reduza peso de veículos, mapas e resources com ajustes conservadores e relatório.", status: "LIVE", icon: "zap", section: "core", tags: ["CAR", "MAP", "MEMORY"] },
  { id: "manifest", title: "Manifest", description: "Gere ou confira o fxmanifest.lua a partir da pasta do resource.", status: "NEW", icon: "package", section: "core", tags: ["FXMANIFEST"] },
  { id: "luaperf", title: "Desempenho Lua", description: "Encontre loops por quadro, natives pesadas e eventos em excesso, com leitura do resmon.", status: "NEW", icon: "zap", section: "core", tags: ["LUA", "RESMON"] },
  { id: "frameworks", title: "Frameworks", description: "QBCore, Qbox, ESX, vRP e Creative lado a lado, com bridge automática.", status: "NEW", icon: "grid", section: "core", tags: ["BRIDGE", "FRAMEWORK"] },
  { id: "converters", title: "Conversores", description: "Hash joaat, coordenadas em cinco formatos e tempo em milissegundos.", status: "NEW", icon: "grid", section: "core", tags: ["JOAAT", "COORDS"] },
  { id: "scriptaudit", title: "Auditor de scripts", description: "Ache triggers abertos, SQL injection, webhooks e backdoors e baixe a versão blindada.", status: "NEW", icon: "doctor", section: "shield", tags: ["LUA", "BACKDOOR"] },
  { id: "servercfg", title: "Servidor", description: "Gere um server.cfg blindado, confira o atual e revise o txAdmin.", status: "NEW", icon: "package", section: "shield", tags: ["SERVER.CFG", "TXADMIN"] },
  { id: "eventguard", title: "Anticheat de eventos", description: "Resource pronto contra explosões, armas, entidades e tarefas forjadas.", status: "NEW", icon: "doctor", section: "shield", tags: ["ANTICHEAT", "EVENTOS"] },
  { id: "escrow", title: "Escrow e anti-dump", description: "Escolha o que fica editável e baixe o pacote pronto para o portal do Cfx.re.", status: "NEW", icon: "archive", section: "shield", tags: ["ESCROW", "ANTI-DUMP"] },
  { id: "metaarmor", title: "Blindagem por META", description: "Resistência no handling.meta e flags de vidro no vehicles.meta.", status: "NEW", icon: "car", section: "shield", tags: ["HANDLING", "VEHICLES.META"] },
  { id: "compliance", title: "Regras do Cfx.re", description: "Confira marcas reais, mecânicas proibidas e regras de pagamento da Tebex.", status: "NEW", icon: "grid", section: "shield", tags: ["CFX", "REGRAS"] },
  { id: "uvmodel", title: "UV e modelo", description: "Veja o mapa UV e o modelo 3D texturizado, ajuste o UV e exporte PNG e OBJ.", status: "NEW", icon: "box", section: "assets", tags: ["UV", "OBJ", "PNG"] },
  { id: "ytdstudio", title: "YTD Studio", description: "Extraia, troque e reduza texturas acompanhando a memória de streaming.", status: "NEW", icon: "image", section: "assets", tags: ["YTD", "STREAMING"] },
  { id: "rageformats", title: "Formatos RAGE", description: "Tipo, versão, memória e integridade de qualquer arquivo do jogo.", status: "NEW", icon: "box", section: "assets", tags: ["RSC7", "FORMATO"] },
  { id: "metaxml", title: "META e XML", description: "Valide META e XML com a linha exata do erro, formate e descubra o data_file.", status: "NEW", icon: "grid", section: "core", tags: ["META", "XML"] },
 ];

const toolDescriptionsEn: Partial<Record<AtlasToolId, string>> = {
  manifest: "Generate or check fxmanifest.lua from the resource folder.",
  luaperf: "Find per-frame loops, heavy natives and excessive events, with resmon reading.",
  frameworks: "QBCore, Qbox, ESX, vRP and Creative side by side, with automatic bridge.",
  converters: "joaat hash, coordinates in five formats and time in milliseconds.",
  scriptaudit: "Find open triggers, SQL injection, webhooks and backdoors, then download the hardened version.",
  servercfg: "Generate a hardened server.cfg, check the current one and review txAdmin.",
  eventguard: "Ready resource against forged explosions, weapons, entities and tasks.",
  escrow: "Choose what stays editable and download the package ready for the Cfx.re portal.",
  metaarmor: "Resistance in handling.meta and glass flags in vehicles.meta.",
  compliance: "Check real brands, forbidden mechanics and Tebex payment rules.",
  uvmodel: "View the UV map and textured 3D model, adjust UVs and export PNG and OBJ.",
  ytdstudio: "Extract, replace and downscale textures while watching streaming memory.",
  rageformats: "Type, version, memory and integrity of any game file.",
  metaxml: "Validate META and XML with the exact error line, format and find the data_file.",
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
  manifest: "Genera o revisa el fxmanifest.lua desde la carpeta del resource.",
  luaperf: "Encuentra bucles por frame, natives pesadas y eventos excesivos, con lectura del resmon.",
  frameworks: "QBCore, Qbox, ESX, vRP y Creative lado a lado, con bridge automática.",
  converters: "Hash joaat, coordenadas en cinco formatos y tiempo en milisegundos.",
  scriptaudit: "Encuentra triggers abiertos, SQL injection, webhooks y backdoors y descarga la versión blindada.",
  servercfg: "Genera un server.cfg blindado, revisa el actual y el txAdmin.",
  eventguard: "Resource listo contra explosiones, armas, entidades y tareas falsificadas.",
  escrow: "Elige qué queda editable y descarga el paquete listo para el portal de Cfx.re.",
  metaarmor: "Resistencia en handling.meta y flags de cristales en vehicles.meta.",
  compliance: "Revisa marcas reales, mecánicas prohibidas y reglas de pago de Tebex.",
  uvmodel: "Ve el mapa UV y el modelo 3D texturizado, ajusta el UV y exporta PNG y OBJ.",
  ytdstudio: "Extrae, cambia y reduce texturas viendo la memoria de streaming.",
  rageformats: "Tipo, versión, memoria e integridad de cualquier archivo del juego.",
  metaxml: "Valida META y XML con la línea exacta del error, formatea y descubre el data_file.",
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

function statusLabel(status: Tool["status"], language: AtlasLanguage) {
  if (language === "pt-BR" || language === "es-ES") return status === "LIVE" ? "ATIVO" : status === "NEW" ? "NOVO" : "BETA";
  return status;
}

function ToolCard({ tool, planTier, onOpen, opening, variant = "module", index = 0 }: { tool: Tool; planTier: string; onOpen: (id: AtlasToolId) => void; opening: boolean; variant?: "flagship" | "module"; index?: number }) {
  const { t, language } = useAtlasLanguage();
  const unlocked = canUseTool(planTier, tool.id);
  const unlimited = isUnlimitedTool(planTier, tool.id);
  const cost = creditCostForTool(tool.id, planTier);
  const flagship = variant === "flagship";
  return <SpotlightCard className={`v892-tool-spotlight rc-card-spot ${flagship ? "rc-card-spot-flagship" : ""}`} spotlightColor="rgba(242,240,234,0.11)">
    <button className={`v7-tool-card rc-card ${flagship ? "rc-card-flagship" : "rc-card-module"} ${unlocked ? "" : "locked"}`} onClick={() => onOpen(tool.id)} disabled={opening} data-tool={tool.id}>
      <div className="rc-card-top">
        <span className="rc-card-index">{String(index + 1).padStart(2, "0")}</span>
        <span className="v7-tool-icon rc-card-icon"><ToolIcon name={tool.icon}/></span>
        <div className="v7-card-badges rc-card-badges">{!unlocked ? <b className="v7-plan-lock"><LockKeyhole size={11}/>{minimumPlanLabel(tool.id).replace("RageCore ", "")}+</b> : <b className="v7-credit-cost"><Coins size={11}/>{unlimited ? t("included") : cost === 0 ? t("free") : `${cost} cr/export`}</b>}<b className={`v7-status rc-status ${tool.status.toLowerCase()}`}>{statusLabel(tool.status, language)}</b></div>
      </div>
      <div className="v7-tool-copy rc-card-copy"><h3>{tool.title}</h3><p>{tool.description}</p></div>
      <div className="v7-tool-bottom rc-card-bottom"><div>{tool.tags.slice(0, 3).map(tag => <span key={tag}>{tag}</span>)}</div><i className="rc-card-open">{opening ? <LoaderCircle className="spin" size={15}/> : unlocked ? <>{flagship && <em>{t("deckOpen")}</em>}<span aria-hidden>↗</span></> : <LockKeyhole size={14}/>}</i></div>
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

const FLAGSHIP_IDS: AtlasToolId[] = ["vehicle", "tattoo", "clothingstudio", "vehiclepack"];
const FLAGSHIP_LAUNCH: Array<{ id: AtlasToolId; key: string; icon: ReactNode }> = [
  { id: "vehicle", key: "deckLaunchArmor", icon: <ShieldCheck size={15}/> },
  { id: "tattoo", key: "deckLaunchTattoo", icon: <Layers3 size={15}/> },
  { id: "clothingstudio", key: "deckLaunchClothing", icon: <Shirt size={15}/> },
];

function ToolsDashboard({ user, onOpen, creditError, openingTool }: { user: HubUser; onOpen: (tool: AtlasToolId) => void; creditError: string; openingTool: AtlasToolId | null }) {
  const { t, language, locale } = useAtlasLanguage();
  const localizedTools = useMemo(() => tools.map((tool) => localizeTool(tool, language)), [language]);
  const [query, setQuery] = useState("");
  const [section, setSection] = useState<"all" | Section>("all");
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const matches = (tool: Tool, term: string) => !term || `${tool.title} ${tool.description} ${tool.tags.join(" ")} ${tool.section}`.toLowerCase().includes(term);
  const term = query.trim().toLowerCase();
  const searched = useMemo(() => localizedTools.filter(tool => matches(tool, term)), [localizedTools, term]);
  const visible = useMemo(() => searched.filter(tool => section === "all" || tool.section === section), [searched, section]);
  const flagship = FLAGSHIP_IDS.map(id => visible.find(tool => tool.id === id)).filter((tool): tool is Tool => Boolean(tool));
  const modules = visible.filter(tool => !FLAGSHIP_IDS.includes(tool.id));
  const counts: Record<"all" | Section, number> = {
    all: searched.length,
    core: searched.filter(tool => tool.section === "core").length,
    shield: searched.filter(tool => tool.section === "shield").length,
    assets: searched.filter(tool => tool.section === "assets").length,
  };
  const tabs: Array<{ id: "all" | Section; label: string }> = [
    { id: "all", label: t("deckTabAll") },
    { id: "core", label: "Core" },
    { id: "shield", label: "Shield" },
    { id: "assets", label: "Assets" },
  ];
  const planName = user.planLabel.replace("RageCore ", "");
  return <>
    <section className="rc-deck" aria-labelledby="rc-deck-title">
      <div className="rc-deck-main">
        <span className="rc-eyebrow"><i aria-hidden/>{t("deckEyebrow")}</span>
        <h1 id="rc-deck-title">{t("deckTitleA")}<br/><em>{t("deckTitleB")}</em></h1>
        <p className="rc-deck-lead">{t("deckLead")}</p>
        <div className="rc-launch" aria-label={t("deckLaunchLabel")}>
          {FLAGSHIP_LAUNCH.map((item, i) => <button key={item.id} className={`rc-launch-btn ${i === 0 ? "primary" : ""}`} onClick={() => onOpen(item.id)} disabled={openingTool === item.id}>
            <span className="rc-launch-icon">{openingTool === item.id ? <LoaderCircle className="spin" size={15}/> : item.icon}</span>
            <span>{t(item.key)}</span>
            <b aria-hidden>↗</b>
          </button>)}
        </div>
        {creditError && <div className="v7-credit-error">{creditError}</div>}
      </div>
      <aside className="rc-deck-side">
        <div className="rc-command">
          <div className="rc-command-head"><span>{t("deckSearchTitle")}</span><kbd>⌘ K</kbd></div>
          <label className="rc-command-input">
            <Search size={16}/>
            <input ref={searchRef} value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === "Escape") setQuery(""); if (event.key === "Enter") document.getElementById("tools")?.scrollIntoView({ behavior: "smooth", block: "start" }); }} placeholder={t("deckSearchPlaceholder")} aria-label={t("deckSearchTitle")}/>
            {query && <button type="button" onClick={() => { setQuery(""); searchRef.current?.focus(); }} aria-label={t("deckSearchClear")}>×</button>}
          </label>
          <div className="rc-command-foot"><span>{searched.length} {searched.length === 1 ? t("deckResultOne") : t("deckResultMany")}</span><span>{t("deckSearchHint")}</span></div>
        </div>
        <dl className="rc-ledger" aria-label={t("deckLedgerTitle")}>
          <div className="rc-ledger-title"><span>{t("deckLedgerTitle")}</span><b>{String(tools.length).padStart(2, "0")} {t("modules")}</b></div>
          <div><dt>{t("deckLedgerPlan")}</dt><dd><ShieldCheck size={13}/>{planName}</dd></div>
          <div><dt>{t("deckLedgerCredits")}</dt><dd><Coins size={13}/>{creditText(user.creditsBalance, locale)}</dd></div>
          <div><dt>{t("deckLedgerEngine")}</dt><dd className="rc-ledger-ok"><i aria-hidden/>{t("deckLedgerEngineReady")}</dd></div>
        </dl>
      </aside>
    </section>

    <section className="rc-catalog" id="tools">
      <header className="rc-catalog-bar">
        <div className="rc-catalog-heading"><span className="rc-eyebrow">{t("deckCatalogEyebrow")}</span><h2>{t("deckCatalogTitle")}</h2></div>
        <div className="rc-tabs" role="tablist" aria-label={t("deckCatalogEyebrow")}>
          {tabs.map(tab => <button key={tab.id} role="tab" aria-selected={section === tab.id} className={section === tab.id ? "active" : ""} onClick={() => setSection(tab.id)}>{tab.label}<b>{counts[tab.id]}</b></button>)}
        </div>
      </header>

      {flagship.length > 0 && <div className="rc-flagship">
        <div className="rc-section-head"><span className="rc-section-no">01</span><div><h3>{t("deckFlagshipTitle")}</h3><p>{t("deckFlagshipText")}</p></div><b>{String(flagship.length).padStart(2, "0")}</b></div>
        <div className="rc-flagship-grid">{flagship.map((tool, i) => <ToolCard key={tool.id} tool={tool} planTier={user.planTier} onOpen={onOpen} opening={openingTool === tool.id} variant="flagship" index={i}/>)}</div>
      </div>}

      {modules.length > 0 && <div className="rc-modules">
        <div className="rc-section-head"><span className="rc-section-no">02</span><div><h3>{t("deckModulesTitle")}</h3><p>{t("deckModulesText")}</p></div><b>{String(modules.length).padStart(2, "0")}</b></div>
        <div className="rc-modules-grid">{modules.map((tool, i) => <ToolCard key={tool.id} tool={tool} planTier={user.planTier} onOpen={onOpen} opening={openingTool === tool.id} index={i}/>)}</div>
      </div>}

      {visible.length === 0 && <div className="rc-empty"><Search size={18}/><strong>{t("deckEmptyTitle")}</strong><span>{t("deckEmptyText")}</span><button onClick={() => { setQuery(""); setSection("all"); }}>{t("deckEmptyReset")}</button></div>}
    </section>

    <section className="v8103-referral-bottom" aria-label="Programa de indicação">
      <ReferralCard/>
    </section>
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
