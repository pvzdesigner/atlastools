export type AtlasPlanTier = "free" | "legacy" | "basic" | "pro" | "titan";
export type AtlasDurationCode = "30d" | "90d" | "365d" | "lifetime";

export const ATLAS_PLAN_TIERS = {
  basic: { code: "basic" as const, name: "RageCore BASIC", description: "Mais créditos para explorar e exportar em qualquer módulo do RageCore sem mudar seu fluxo de trabalho." },
  pro: { code: "pro" as const, name: "RageCore PRO", description: "Reserva maior para produção frequente, Tattoo Creator ilimitado e mais fôlego para módulos avançados." },
  titan: { code: "titan" as const, name: "RageCore TITAN", description: "Maior reserva de créditos para produção pesada em todo o workspace, mantendo os benefícios de PRO." },
};

export const ATLAS_CHECKOUT_URLS = {
  basic: "https://zyrocheckout.com/checkout/checkout-atlas-basic",
  pro: "https://zyrocheckout.com/checkout/atlas-pro",
  titan: "https://zyrocheckout.com/checkout/checkout-atlas-titan1",
} as const;

export const ATLAS_PUBLIC_PLANS = {
  basic: {
    "30d": { price: 39.90, credits: 240 },
    "90d": { price: 57.90, credits: 600 },
    "365d": { price: 79.90, credits: 1800 },
  },
  pro: {
    "30d": { price: 89.90, credits: 650 },
    "90d": { price: 107.90, credits: 1600 },
    "365d": { price: 139.90, credits: 4800 },
  },
  titan: {
    "30d": { price: 157.90, credits: 1500 },
    "90d": { price: 189.90, credits: 3600 },
    "365d": { price: 249.90, credits: 10500 },
  },
} as const;

/**
 * Custos-base por exportação. Abrir uma ferramenta, importar arquivos, analisar,
 * editar ou visualizar não consome crédito. O débito acontece somente quando
 * um arquivo final é exportado/baixado.
 */
export const ATLAS_TOOL_CREDIT_COSTS = {
  // Ferramentas básicas: 10 cr por export.
  files: 0,
  sirens: 10,
  extractor: 10,
  clothingstudio: 10,
  clothing: 10,
  clothingcatalog: 0,
  textures: 10,
  textureeditor: 10,
  clothingpack: 10,
  vehiclepack: 12,
  pedstudio: 18,
  handlinglab: 15,
  doctor: 10,
  builder: 10,
  rpfconverter: 10,

  // Ferramentas intermediárias / avançadas: 15–20 cr por export.
  vehicle: 15,
  tattoo: 15,
  xray: 16,
  optimiser: 17,
  armor: 18,
  weapons: 18,
  addon: 18,
  mapopt: 20,
  vehicleopt: 20,

  // Ferramentas do painel RageCore (Core, Shield e Assets).
  manifest: 10,
  luaperf: 10,
  frameworks: 10,
  converters: 10,
  scriptaudit: 10,
  servercfg: 10,
  eventguard: 10,
  escrow: 10,
  metaarmor: 10,
  compliance: 10,
  uvmodel: 10,
  ytdstudio: 10,
  rageformats: 10,
  metaxml: 10,

} as const;

export type AtlasCreditToolId = keyof typeof ATLAS_TOOL_CREDIT_COSTS;

/** Todos os módulos podem ser abertos no FREE. O plano aumenta saldo e benefícios; os créditos continuam sendo consumidos por exportação. */
export const ATLAS_TOOL_MIN_PLAN: Record<AtlasCreditToolId, Exclude<AtlasPlanTier, "legacy">> = {
  files: "free",
  sirens: "free",
  extractor: "free",
  clothingstudio: "free",
  clothing: "free",
  clothingcatalog: "free",
  textures: "free",
  textureeditor: "free",
  clothingpack: "free",
  vehiclepack: "free",
  pedstudio: "free",
  handlinglab: "free",
  doctor: "free",
  builder: "free",
  rpfconverter: "free",
  vehicle: "free",
  tattoo: "free",
  armor: "free",
  weapons: "free",
  addon: "free",
  xray: "free",
  optimiser: "free",
  mapopt: "free",
  vehicleopt: "free",
  manifest: "free",
  luaperf: "free",
  frameworks: "free",
  converters: "free",
  scriptaudit: "free",
  servercfg: "free",
  eventguard: "free",
  escrow: "free",
  metaarmor: "free",
  compliance: "free",
  uvmodel: "free",
  ytdstudio: "free",
  rageformats: "free",
  metaxml: "free",
};

/** Packs são top-ups. Ficam na wallet do Discord e não expiram; exigem uma key ativa para serem usados. */
export const ATLAS_CREDIT_PACKS = {
  starter: { code: "starter", name: "Pack Starter", credits: 150, price: 24.90 },
  builder: { code: "builder", name: "Pack Builder", credits: 450, price: 59.90 },
  pro: { code: "pro", name: "Pack Pro", credits: 1200, price: 129.90 },
} as const;

export type AtlasCreditPackCode = keyof typeof ATLAS_CREDIT_PACKS;


export function normalizePlanTier(value?: string): AtlasPlanTier {
  if (value === "free" || value === "basic" || value === "pro" || value === "titan" || value === "legacy") return value;
  return "legacy";
}

export function planTierLabel(value?: string) {
  const tier = normalizePlanTier(value);
  if (tier === "free") return "RageCore FREE";
  if (tier === "basic") return ATLAS_PLAN_TIERS.basic.name;
  if (tier === "pro") return ATLAS_PLAN_TIERS.pro.name;
  if (tier === "titan") return ATLAS_PLAN_TIERS.titan.name;
  return "RageCore LEGACY";
}

export function normalizePlanDuration(value?: string): AtlasDurationCode {
  if (value === "30d" || value === "90d" || value === "365d" || value === "lifetime") return value;
  return "30d";
}

export function planDurationLabel(value?: string) {
  const code = normalizePlanDuration(value);
  if (code === "30d") return "30 dias";
  if (code === "90d") return "Trimestral";
  if (code === "365d") return "1 ano";
  return "Vitalício";
}

export function creditsForPlan(tierValue?: string, durationValue?: string) {
  const tier = normalizePlanTier(tierValue);
  const duration = normalizePlanDuration(durationValue);
  if (duration === "lifetime") return -1;
  if (tier === "legacy") return -1;
  if (tier === "free") return 0;
  return ATLAS_PUBLIC_PLANS[tier][duration].credits;
}

export function priceForPlan(tierValue?: string, durationValue?: string) {
  const tier = normalizePlanTier(tierValue);
  const duration = normalizePlanDuration(durationValue);
  if (tier === "legacy" || tier === "free" || duration === "lifetime") return null;
  return ATLAS_PUBLIC_PLANS[tier][duration].price;
}

export function canUseTool(planValue: string | undefined, toolId: AtlasCreditToolId) {
  const tier = normalizePlanTier(planValue);
  if (tier === "legacy") return true;
  const rank: Record<Exclude<AtlasPlanTier, "legacy">, number> = { free: 0, basic: 1, pro: 2, titan: 3 };
  return rank[tier] >= rank[ATLAS_TOOL_MIN_PLAN[toolId]];
}

export function minimumPlanLabel(toolId: AtlasCreditToolId) {
  const minimum = ATLAS_TOOL_MIN_PLAN[toolId];
  return minimum === "free" ? "RageCore FREE" : ATLAS_PLAN_TIERS[minimum].name;
}

/** PRO e TITAN têm Tattoo Creator ilimitado. */
export function isUnlimitedTool(planValue: string | undefined, toolId: AtlasCreditToolId) {
  const tier = normalizePlanTier(planValue);
  return toolId === "tattoo" && (tier === "pro" || tier === "titan" || tier === "legacy");
}

/**
 * O custo é fixo por ferramenta para a economia ficar previsível: básicas usam
 * 10 cr e módulos mais avançados usam de 15 a 20 cr. Todas as contas podem
 * testar qualquer módulo; planos aumentam saldo e benefícios.
 */
export function creditCostForTool(toolId: AtlasCreditToolId, planValue?: string) {
  if (isUnlimitedTool(planValue, toolId)) return 0;
  const tier = normalizePlanTier(planValue);
  if (tier === "legacy") return 0;
  return ATLAS_TOOL_CREDIT_COSTS[toolId];
}
