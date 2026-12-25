"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

export type AtlasLanguage = "pt-BR" | "en-US" | "en-GB" | "es-ES";

type Dictionary = Record<string, string>;

const pt: Dictionary = {
  lang: "Idioma", navProduct: "Produto", navWorkflow: "Workflow", navPlans: "Planos", navTools: "Ferramentas", navReviews: "Avaliações", navGuides: "Guias", navPricing: "Planos",
  landingKicker: "RageCore · FERRAMENTAS PARA FIVEM", landingSeo: "Ferramentas online para desenvolvimento FiveM", landingWarp: "RageCore TOOLS", landingHeadline: "Ferramentas para FiveM. Sem depender de vários programas.",
  landingText: "Blindagem de veículos, extração de UV Map, conversores, catálogo de roupas, troca de texturas e outras ferramentas em um único workspace no navegador.",
  seeFlow: "Ver o fluxo", linkKey: "Vincular minha key", localFiles: "arquivos locais", optimizedPreview: "preview otimizado", originalPreserved: "original preservado",
  modulesSpecialized: "módulos especializados", creditPlans: "planos de créditos", perExport: "cobrança por export", impactBeforeBreak: "impacto antes de quebrar",
  designedWork: "DESIGNED AROUND THE WORK", oneToolContext: "Uma ferramenta por contexto. Um pipeline para o arquivo real.", presentationEffects: "Os efeitos ficam na apresentação. No editor, prioridade é precisão, leitura e performance.",
  createVisually: "Crie visualmente. Exporte tecnicamente.", visualDoc: "O documento visual é separado da escrita do asset. Você trabalha com layers e preview; o RageCore resolve o rebake e a estrutura final no export.",
  canvasLayers: "Canvas em layers", canvasLayersText: "PNG, logos, escala, posição e composição sem editar bytes manualmente.", preview3d: "Preview 3D", preview3dText: "Veja o asset enquanto trabalha, sem precisar abrir o jogo a cada ajuste.", realExport: "Export real", realExportText: "Gere YTD, YFT, YDD, YDR, metas e resources prontos para continuar seu fluxo FiveM.",
  protectedAccess: "ACESSO PROTEGIDO", connectLicense: "VINCULAR LICENÇA", enterKey: "Digite sua key RageCore", keyWarning: "Depois de vinculada, essa key não poderá ser usada por outra conta Google enquanto estiver associada.", keyLabel: "KEY DE ACESSO", linking: "Vinculando…", linkAndOpen: "Vincular key e abrir",
  workspace: "RageCore WORKSPACE", workspaceTitle: "Ferramentas para produção FiveM.", workspaceText: "Roupas, veículos, props, mapas, UVs, texturas e diagnóstico de resources no mesmo workspace. Processamento local sempre que possível e créditos debitados somente no export final.",
  toolFinder: "TOOL FINDER", searchTool: "Buscar ferramenta, formato ou fluxo…", modules: "módulos", totalBalance: "saldo total", packCredits: "pack cr", releasedTools: "ferramentas liberadas", availableBalance: "saldo disponível", currentAccess: "acesso atual",
  toolLibrary: "TOOL LIBRARY", allTools: "Todas as ferramentas", createEdit: "Criar & editar", optimization: "Otimização", all: "Tudo", create: "Criar", unlocked: "liberadas", included: "INCLUSO", free: "GRÁTIS", credits: "CRÉDITOS", plan: "Plano", packs: "Packs", referrals: "Convites", debitExport: "Débito somente quando você exporta.", buyCredits: "Comprar créditos", logout: "Sair", hub: "Hub de ferramentas", loadingEditor: "Carregando editor…",
  tattooTitle: "Criador de Tatuagens", tattooImages: "TATTOO IMAGES", placement: "PLACEMENT", bodyZone: "BODY ZONE", gender: "GENDER", male: "Masculino", female: "Feminino", both: "BOTH", selectPosition: "Selecionar posição no corpo", reposition: "Reposicionar no corpo", size: "SIZE", rotation: "ROTATION", opacity: "OPACITY", mirror: "Espelhar", remove: "Remover", buildTattoo: "Gerar tattoo pack", gtaFinalScale: "GTA SCALE FINAL", gtaScaleWarning: "Escala alta para o GTA. Se quiser manter o tamanho próximo do preview, reduza WIDTH/HEIGHT.", visualSize: "TAMANHO VISUAL", uvPreview: "UV PREVIEW", resource: "RESOURCE",
  torso: "Torso", head: "Cabeça", leftArm: "Braço esquerdo", rightArm: "Braço direito", leftLeg: "Perna esquerda", rightLeg: "Perna direita",
  tool: "Ferramenta", formats: "Formatos", privacy: "Privacidade", uv: "UV Map", model3d: "Modelo 3D", designer: "Designer", texture: "Textura",
  front: "Frente", back: "Costas", left: "Esquerda", right: "Direita", loadingBody: "Carregando corpo", clickBody: "Clique no corpo onde a tattoo deve ficar", clickBodyText: "A tattoo é projetada sobre a superfície do corpo e acompanha a curvatura da malha.", addFirstTattoo: "Adicione a primeira tatuagem", pngBest: "PNG transparente dá o melhor resultado.", dragRotate: "arraste para girar · scroll para zoom · clique no corpo para posicionar", notPlaced: "não posicionada", selectImage: "selecione uma imagem", adjust3d: "Ajustar posição no 3D", matchShape: "Ajustar ao formato da imagem", reset: "Resetar", resourceName: "Nome do resource", positioned: "posicionadas",
  plansAtlas: "PLANOS RageCore", chooseBalance: "Escolha seu saldo. Crédito só sai no export.", plansExplain: "Toda conta FREE pode abrir e testar qualquer ferramenta. Importar, visualizar 3D e editar não gasta créditos; a cobrança acontece somente quando um arquivo final é exportado.", idealBalance: "equilíbrio ideal", creditsIncluded: "créditos incluídos", fullWorkspace: "Workspace completo em todos os planos", exportEconomy: "Economia de exportação", exportEconomyText: "Ferramentas básicas custam 10 créditos por exportação e módulos avançados custam de 15 a 20. O FREE pode testar tudo; os planos ampliam o saldo e adicionam benefícios.", extraCredits: "CRÉDITOS EXTRAS", nonExpiringPacks: "Packs que não expiram", packExplain: "Top-up para continuar exportando sem trocar de plano.", buyPack: "Comprar pack", signInAtlas: "Entrar no RageCore", signInText: "Use sua conta Google. No primeiro acesso o RageCore cria sua conta FREE automaticamente com créditos de boas-vindas.", freeStart: "Você começa no FREE e pode testar as ferramentas antes de comprar mais créditos.",
  deckEyebrow: "RAGECORE // ESTÚDIO ATIVO", deckTitleA: "Edite, blinde e entregue", deckTitleB: "sem sair do painel.", deckLead: "Blindagem direto no modelo 3D, tatuagens no corpo e packs de roupa prontos para o servidor. Cada módulo abre aqui mesmo, e o crédito só sai quando você exporta.",
  deckLaunchLabel: "Atalhos principais", deckLaunchArmor: "Abrir Blindagem 3D", deckLaunchTattoo: "Criar Tatuagem", deckLaunchClothing: "Estúdio de Roupas", deckOpen: "Abrir",
  deckSearchTitle: "BUSCA RÁPIDA", deckSearchPlaceholder: "Digite o nome, formato ou tarefa…", deckSearchClear: "Limpar busca", deckSearchHint: "Enter leva aos resultados", deckResultOne: "resultado", deckResultMany: "resultados",
  deckLedgerTitle: "STATUS DA CONTA", deckLedgerPlan: "Plano ativo", deckLedgerCredits: "Saldo de créditos", deckLedgerEngine: "Motor local", deckLedgerEngineReady: "Pronto",
  deckCatalogEyebrow: "CATÁLOGO", deckCatalogTitle: "Escolha por onde começar", deckTabAll: "Todos", deckFlagshipTitle: "Destaques 3D", deckFlagshipText: "Os estúdios visuais para veículos, tatuagens, roupas e packs.", deckModulesTitle: "Módulos do Sistema", deckModulesText: "Conversão, diagnóstico, proteção e utilitários para o dia a dia do servidor.",
  deckEmptyTitle: "Nada encontrado", deckEmptyText: "Tente outro termo ou volte para Todos.", deckEmptyReset: "Limpar filtros",
};

const us: Dictionary = {
  ...pt,
  lang: "Language", navProduct: "Product", navPlans: "Plans", navTools: "Tools", navReviews: "Reviews", navGuides: "Guides", navPricing: "Plans",
  landingSeo: "Online tools for FiveM development", landingHeadline: "FiveM tools. Without depending on a stack of separate programs.", landingText: "Vehicle armor, UV Map extraction, converters, a clothing catalog, texture replacement and other tools inside one browser workspace.",
  seeFlow: "See workflow", linkKey: "Link my key", localFiles: "local files", optimizedPreview: "optimized preview", originalPreserved: "original preserved", modulesSpecialized: "specialized modules", creditPlans: "credit plans", perExport: "charged per export", impactBeforeBreak: "impact before breaking",
  oneToolContext: "One tool per context. One pipeline for the real file.", presentationEffects: "Effects stay in the presentation. Inside editors, precision, readability and performance come first.", createVisually: "Design visually. Export technically.", visualDoc: "The visual document stays separate from asset writing. You work with layers and previews; RageCore handles rebaking and final resource structure on export.",
  canvasLayers: "Layered canvas", canvasLayersText: "PNG, logos, scale, position and composition without manually editing bytes.", preview3d: "3D Preview", preview3dText: "See the asset while you work without opening the game for every adjustment.", realExport: "Real export", realExportText: "Generate YTD, YFT, YDD, YDR, metas and resources ready for your FiveM workflow.",
  protectedAccess: "PROTECTED ACCESS", connectLicense: "LINK LICENSE", enterKey: "Enter your RageCore key", keyWarning: "After linking, this key cannot be used by another Google account while it remains associated.", keyLabel: "ACCESS KEY", linking: "Linking…", linkAndOpen: "Link key and open",
  workspace: "RageCore WORKSPACE", workspaceTitle: "Tools for FiveM production.", workspaceText: "Clothing, vehicles, props, maps, UVs, textures and resource diagnostics in one workspace. Local processing whenever possible and credits charged only on final export.",
  toolFinder: "TOOL FINDER", searchTool: "Search tool, format or workflow…", modules: "modules", totalBalance: "total balance", packCredits: "pack cr", releasedTools: "unlocked tools", availableBalance: "available balance", currentAccess: "current access", toolLibrary: "TOOL LIBRARY", allTools: "All tools", createEdit: "Create & edit", optimization: "Optimization", all: "All", create: "Create", unlocked: "unlocked", included: "INCLUDED", free: "FREE", credits: "CREDITS", plan: "Plan", packs: "Packs", referrals: "Referrals", debitExport: "Credits are charged only when you export.", buyCredits: "Buy credits", logout: "Log out", hub: "Tools hub", loadingEditor: "Loading editor…",
  tattooTitle: "Tattoo Creator", tattooImages: "TATTOO IMAGES", placement: "PLACEMENT", bodyZone: "BODY ZONE", gender: "GENDER", male: "Male", female: "Female", both: "BOTH", selectPosition: "Select position on body", reposition: "Reposition on body", size: "SIZE", rotation: "ROTATION", opacity: "OPACITY", mirror: "Mirror", remove: "Remove", buildTattoo: "Build tattoo pack", gtaFinalScale: "FINAL GTA SCALE", gtaScaleWarning: "Large GTA scale. Reduce WIDTH/HEIGHT if you want the in-game result closer to the preview.", visualSize: "VISUAL SIZE", uvPreview: "UV PREVIEW", resource: "RESOURCE", torso: "Torso", head: "Head", leftArm: "Left arm", rightArm: "Right arm", leftLeg: "Left leg", rightLeg: "Right leg",
  tool: "Tool", formats: "Formats", privacy: "Privacy", uv: "UV Map", model3d: "3D Model", designer: "Designer", texture: "Texture",
  front: "Front", back: "Back", left: "Left", right: "Right", loadingBody: "Loading body", clickBody: "Click the body where the tattoo should go", clickBodyText: "The tattoo is projected onto the body surface and follows the mesh curvature.", addFirstTattoo: "Add your first tattoo", pngBest: "Transparent PNG gives the best result.", dragRotate: "drag to rotate · scroll to zoom · click the body to place", notPlaced: "not placed", selectImage: "select an image", adjust3d: "Adjust position in 3D", matchShape: "Match image shape", reset: "Reset", resourceName: "Resource name", positioned: "placed",
  plansAtlas: "RageCore PLANS", chooseBalance: "Choose your balance. Credits are charged only on export.", plansExplain: "Every FREE account can open and test any tool. Importing, 3D preview and editing do not consume credits; charging happens only on final export.", idealBalance: "best balance", creditsIncluded: "credits included", fullWorkspace: "Full workspace on every plan", exportEconomy: "Export economy", exportEconomyText: "Basic tools cost 10 credits per export and advanced modules cost 15 to 20. FREE can test everything; plans expand your balance and add benefits.", extraCredits: "EXTRA CREDITS", nonExpiringPacks: "Non-expiring packs", packExplain: "Top up your balance and keep exporting without switching plans.", buyPack: "Buy pack", signInAtlas: "Sign in to RageCore", signInText: "Use your Google account. On first access RageCore automatically creates your FREE account with welcome credits.", freeStart: "You start on FREE and can test the tools before buying more credits.",
  deckEyebrow: "RAGECORE // STUDIO ONLINE", deckTitleA: "Edit, armor and ship", deckTitleB: "without leaving the panel.", deckLead: "Armor straight on the 3D model, tattoos on the body and clothing packs ready for the server. Every module opens right here, and credits are only used when you export.",
  deckLaunchLabel: "Main shortcuts", deckLaunchArmor: "Open 3D Armor", deckLaunchTattoo: "Create Tattoo", deckLaunchClothing: "Clothing Studio", deckOpen: "Open",
  deckSearchTitle: "QUICK SEARCH", deckSearchPlaceholder: "Type a name, format or task…", deckSearchClear: "Clear search", deckSearchHint: "Enter jumps to results", deckResultOne: "result", deckResultMany: "results",
  deckLedgerTitle: "ACCOUNT STATUS", deckLedgerPlan: "Active plan", deckLedgerCredits: "Credit balance", deckLedgerEngine: "Local engine", deckLedgerEngineReady: "Ready",
  deckCatalogEyebrow: "CATALOG", deckCatalogTitle: "Pick where to start", deckTabAll: "All", deckFlagshipTitle: "3D Highlights", deckFlagshipText: "Visual studios for vehicles, tattoos, clothing and packs.", deckModulesTitle: "System Modules", deckModulesText: "Conversion, diagnostics, protection and utilities for everyday server work.",
  deckEmptyTitle: "Nothing found", deckEmptyText: "Try another term or go back to All.", deckEmptyReset: "Clear filters",
};

const gb: Dictionary = {
  ...us,
  optimizedPreview: "optimised preview",
  optimization: "Optimisation",
  presentationEffects: "Effects stay in the presentation. Inside editors, precision, readability and performance come first.",
};

const es: Dictionary = {
  ...pt,
  lang: "Idioma", navProduct: "Producto", navPlans: "Planes", navTools: "Herramientas", navReviews: "Reseñas", navGuides: "Guías", navPricing: "Planes",
  landingSeo: "Herramientas online para desarrollo FiveM", landingHeadline: "Herramientas para FiveM. Sin depender de varios programas.", landingText: "Blindaje de vehículos, extracción de UV Map, conversores, catálogo de ropa, reemplazo de texturas y otras herramientas en un único workspace del navegador.", seeFlow: "Ver flujo", linkKey: "Vincular mi key", localFiles: "archivos locales", optimizedPreview: "preview optimizado", originalPreserved: "original preservado",
  modulesSpecialized: "módulos especializados", creditPlans: "planes de créditos", perExport: "cobro por exportación", impactBeforeBreak: "impacto antes de romper", oneToolContext: "Una herramienta por contexto. Un pipeline para el archivo real.", presentationEffects: "Los efectos quedan en la presentación. Dentro del editor, la prioridad es precisión, lectura y rendimiento.", createVisually: "Crea visualmente. Exporta técnicamente.", visualDoc: "El documento visual se mantiene separado de la escritura del asset. Trabajas con layers y preview; RageCore resuelve el rebake y la estructura final al exportar.",
  canvasLayers: "Canvas por capas", canvasLayersText: "PNG, logos, escala, posición y composición sin editar bytes manualmente.", preview3d: "Preview 3D", preview3dText: "Mira el asset mientras trabajas sin abrir el juego en cada ajuste.", realExport: "Exportación real", realExportText: "Genera YTD, YFT, YDD, YDR, metas y resources listos para FiveM.",
  protectedAccess: "ACCESO PROTEGIDO", connectLicense: "VINCULAR LICENCIA", enterKey: "Introduce tu key RageCore", keyWarning: "Después de vincularla, esta key no podrá ser usada por otra cuenta Google mientras siga asociada.", keyLabel: "KEY DE ACCESO", linking: "Vinculando…", linkAndOpen: "Vincular key y abrir",
  workspace: "RageCore WORKSPACE", workspaceTitle: "Herramientas para producción FiveM.", workspaceText: "Ropa, vehículos, props, mapas, UVs, texturas y diagnóstico de resources en el mismo workspace. Procesamiento local cuando sea posible y créditos descontados solo al exportar.",
  toolFinder: "BUSCADOR DE HERRAMIENTAS", searchTool: "Buscar herramienta, formato o flujo…", modules: "módulos", totalBalance: "saldo total", packCredits: "pack cr", releasedTools: "herramientas disponibles", availableBalance: "saldo disponible", currentAccess: "acceso actual", toolLibrary: "BIBLIOTECA", allTools: "Todas las herramientas", createEdit: "Crear y editar", optimization: "Optimización", all: "Todo", create: "Crear", unlocked: "disponibles", included: "INCLUIDO", free: "GRATIS", credits: "CRÉDITOS", plan: "Plan", packs: "Packs", referrals: "Invitaciones", debitExport: "Los créditos se descuentan solo al exportar.", buyCredits: "Comprar créditos", logout: "Salir", hub: "Hub de herramientas", loadingEditor: "Cargando editor…",
  tattooTitle: "Creador de Tatuajes", male: "Masculino", female: "Femenino", selectPosition: "Seleccionar posición en el cuerpo", reposition: "Reposicionar en el cuerpo", mirror: "Espejar", remove: "Eliminar", buildTattoo: "Generar tattoo pack", gtaFinalScale: "ESCALA GTA FINAL", gtaScaleWarning: "Escala alta para GTA. Reduce WIDTH/HEIGHT si quieres que el resultado del juego se acerque al preview.", visualSize: "TAMAÑO VISUAL", torso: "Torso", head: "Cabeza", leftArm: "Brazo izquierdo", rightArm: "Brazo derecho", leftLeg: "Pierna izquierda", rightLeg: "Pierna derecha",
  tool: "Herramienta", formats: "Formatos", privacy: "Privacidad", uv: "UV Map", model3d: "Modelo 3D", designer: "Diseñador", texture: "Textura",
  front: "Frente", back: "Espalda", left: "Izquierda", right: "Derecha", loadingBody: "Cargando cuerpo", clickBody: "Haz clic en el cuerpo donde debe ir el tatuaje", clickBodyText: "El tatuaje se proyecta sobre la superficie del cuerpo y sigue la curvatura de la malla.", addFirstTattoo: "Añade tu primer tatuaje", pngBest: "PNG transparente ofrece el mejor resultado.", dragRotate: "arrastra para girar · scroll para zoom · clic para posicionar", notPlaced: "sin posicionar", selectImage: "selecciona una imagen", adjust3d: "Ajustar posición en 3D", matchShape: "Ajustar a la forma", reset: "Restablecer", resourceName: "Nombre del resource", positioned: "posicionadas",
  plansAtlas: "PLANES RageCore", chooseBalance: "Elige tu saldo. Los créditos solo se descuentan al exportar.", plansExplain: "Toda cuenta FREE puede abrir y probar cualquier herramienta. Importar, visualizar en 3D y editar no consume créditos; el cobro ocurre solo en la exportación final.", idealBalance: "equilibrio ideal", creditsIncluded: "créditos incluidos", fullWorkspace: "Workspace completo en todos los planes", exportEconomy: "Economía de exportación", exportEconomyText: "Las herramientas básicas cuestan 10 créditos por exportación y los módulos avanzados de 15 a 20. FREE permite probar todo; los planes amplían el saldo y añaden beneficios.", extraCredits: "CRÉDITOS EXTRA", nonExpiringPacks: "Packs sin vencimiento", packExplain: "Recarga tu saldo para seguir exportando sin cambiar de plan.", buyPack: "Comprar pack", signInAtlas: "Entrar en RageCore", signInText: "Usa tu cuenta Google. En el primer acceso RageCore crea automáticamente tu cuenta FREE con créditos de bienvenida.", freeStart: "Empiezas en FREE y puedes probar las herramientas antes de comprar más créditos.",
  deckEyebrow: "RAGECORE // ESTUDIO ACTIVO", deckTitleA: "Edita, blinda y entrega", deckTitleB: "sin salir del panel.", deckLead: "Blindaje directo en el modelo 3D, tatuajes en el cuerpo y packs de ropa listos para el servidor. Cada módulo se abre aquí mismo y los créditos solo se usan al exportar.",
  deckLaunchLabel: "Accesos principales", deckLaunchArmor: "Abrir Blindaje 3D", deckLaunchTattoo: "Crear Tatuaje", deckLaunchClothing: "Estudio de Ropa", deckOpen: "Abrir",
  deckSearchTitle: "BÚSQUEDA RÁPIDA", deckSearchPlaceholder: "Escribe el nombre, formato o tarea…", deckSearchClear: "Limpiar búsqueda", deckSearchHint: "Enter lleva a los resultados", deckResultOne: "resultado", deckResultMany: "resultados",
  deckLedgerTitle: "ESTADO DE LA CUENTA", deckLedgerPlan: "Plan activo", deckLedgerCredits: "Saldo de créditos", deckLedgerEngine: "Motor local", deckLedgerEngineReady: "Listo",
  deckCatalogEyebrow: "CATÁLOGO", deckCatalogTitle: "Elige por dónde empezar", deckTabAll: "Todos", deckFlagshipTitle: "Destacados 3D", deckFlagshipText: "Los estudios visuales para vehículos, tatuajes, ropa y packs.", deckModulesTitle: "Módulos del Sistema", deckModulesText: "Conversión, diagnóstico, protección y utilidades para el día a día del servidor.",
  deckEmptyTitle: "Nada encontrado", deckEmptyText: "Prueba otro término o vuelve a Todos.", deckEmptyReset: "Limpiar filtros",
};

const dictionaries: Record<AtlasLanguage, Dictionary> = { "pt-BR": pt, "en-US": us, "en-GB": gb, "es-ES": es };

export function localeForLanguage(language: AtlasLanguage) {
  return language;
}

function migrateLanguage(value: string | null): AtlasLanguage | null {
  if (!value) return null;
  if (value in dictionaries) return value as AtlasLanguage;
  if (value === "pt") return "pt-BR";
  if (value === "en") return "en-GB";
  if (value === "es") return "es-ES";
  if (value === "us") return "en-US";
  if (value === "eu") return "es-ES";
  return null;
}

function detectLanguage(): AtlasLanguage {
  if (typeof navigator === "undefined") return "pt-BR";
  const value = navigator.language.toLowerCase();
  if (value.startsWith("pt")) return "pt-BR";
  if (value.startsWith("es")) return "es-ES";
  if (value === "en-us") return "en-US";
  if (value.startsWith("en")) return "en-GB";
  return "pt-BR";
}

type LanguageContextValue = {
  language: AtlasLanguage;
  locale: string;
  setLanguage: (language: AtlasLanguage) => void;
  t: (key: string) => string;
};

const LanguageContext = createContext<LanguageContextValue | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<AtlasLanguage>("pt-BR");

  useEffect(() => {
    const saved = migrateLanguage(window.localStorage.getItem("atlas-language"));
    const next = saved || detectLanguage();
    setLanguageState(next);
    document.documentElement.lang = next;
  }, []);

  const setLanguage = (value: AtlasLanguage) => {
    setLanguageState(value);
    window.localStorage.setItem("atlas-language", value);
    document.documentElement.lang = value;
  };

  const value = useMemo<LanguageContextValue>(() => ({
    language,
    locale: localeForLanguage(language),
    setLanguage,
    t: (key) => dictionaries[language][key] || dictionaries["pt-BR"][key] || key,
  }), [language]);

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useAtlasLanguage() {
  const context = useContext(LanguageContext);
  if (!context) throw new Error("useAtlasLanguage must be used inside LanguageProvider");
  return context;
}

export function LanguageSwitcher({ compact = false }: { compact?: boolean }) {
  const { language, setLanguage, t } = useAtlasLanguage();
  return (
    <label className={`language-switcher ${compact ? "compact" : ""}`}>
      <span>{t("lang")}</span>
      <select value={language} onChange={(event) => setLanguage(event.target.value as AtlasLanguage)} aria-label={t("lang")}>
        <option value="pt-BR">PT-BR</option>
        <option value="en-US">US</option>
        <option value="en-GB">EN</option>
        <option value="es-ES">EUROPA</option>
      </select>
    </label>
  );
}
