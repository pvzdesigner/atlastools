"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowRight, BadgeCheck, BookOpen, Check, Coins, Crown, Eye, EyeOff, KeyRound, MessageSquareText, ShieldCheck, Sparkles, Star, Trash2, Zap } from "lucide-react";
import { ATLAS_CREDIT_PACKS, ATLAS_PLAN_TIERS, ATLAS_PUBLIC_PLANS, ATLAS_TOOL_CREDIT_COSTS, canUseTool, creditCostForTool, minimumPlanLabel, planDurationLabel } from "@/lib/plans";
import { BorderGlow, LightRays, SpotlightCard } from "./react-bits/compat";

const money = (value: number) => value.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const discordUrl = "https://discord.gg/BefrBmvtv6";

export type HubPage = "tools" | "reviews" | "guides" | "pricing";

export type HubUser = {
  username: string; durationLabel: string; keyHint: string; planTier: string; planLabel: string;
  creditsBalance: number; planCreditsBalance: number; packCreditsBalance: number; referralCreditsBalance: number;
};

type Review = { id: string; displayName: string; planTier: string; rating: number; body: string; createdAt: string; approved?: boolean };

export function ReviewsPage({ user }: { user: HubUser }) {
  const [reviews, setReviews] = useState<Review[]>([]);
  const [average, setAverage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [rating, setRating] = useState(5);
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState("");
  const [canModerate, setCanModerate] = useState(false);
  const [moderatingId, setModeratingId] = useState("");

  const load = async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/reviews?moderation=1", { cache: "no-store" });
      const data = await response.json() as { reviews?: Review[]; average?: number; canModerate?: boolean };
      setReviews(Array.isArray(data.reviews) ? data.reviews : []); setAverage(Number(data.average || 0)); setCanModerate(Boolean(data.canModerate));
    } finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);


  const moderate = async (review: Review, action: "toggle" | "delete") => {
    if (!canModerate || moderatingId) return;
    if (action === "delete" && !window.confirm("Remover esta avaliação permanentemente? Esta ação não pode ser desfeita.")) return;
    setModeratingId(review.id); setMessage("");
    try {
      const response = await fetch("/api/reviews", {
        method: action === "delete" ? "DELETE" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action === "delete" ? { id: review.id } : { id: review.id, approved: !review.approved }),
      });
      const data = await response.json() as { error?: string };
      if (!response.ok) throw new Error(data.error || "Não foi possível moderar.");
      setMessage(action === "delete" ? "Avaliação removida." : review.approved ? "Avaliação ocultada." : "Avaliação publicada.");
      await load();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Falha ao moderar."); }
    finally { setModeratingId(""); }
  };

  const submit = async () => {
    if (sending || body.trim().length < 8) return;
    setSending(true); setMessage("");
    try {
      const response = await fetch("/api/reviews", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rating, body }) });
      const data = await response.json() as { error?: string };
      if (!response.ok) throw new Error(data.error || "Não foi possível publicar.");
      setBody(""); setMessage("Avaliação publicada e marcada como conta verificada."); await load();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Falha ao publicar."); }
    finally { setSending(false); }
  };

  const publishedReviewCount = reviews.filter((review) => review.approved !== false).length;

  return <section className="v74-page v74-reviews-page">
    <header className="v74-page-hero"><span>ATLAS / AVALIAÇÕES</span><h1>Feedback de quem <em>realmente usa.</em></h1><p>Só contas com Google conectado e licença ATLAS ativa podem publicar. Nada de cards de depoimento inventados.</p></header>
    <div className="v74-review-score">
      <div><strong>{publishedReviewCount ? average.toFixed(1) : "—"}</strong><span>{[1,2,3,4,5].map(i => <Star key={i} size={18} fill={i <= Math.round(average || 0) ? "currentColor" : "none"}/>)}</span><small>{publishedReviewCount} avaliações verificadas</small></div>
      <div className="v74-review-form"><header><BadgeCheck size={16}/><div><strong>Avaliar como {user.username}</strong><small>{user.planLabel} · key •••••-{user.keyHint}</small></div></header><div className="v74-stars">{[1,2,3,4,5].map(i => <button key={i} className={i <= rating ? "active" : ""} onClick={() => setRating(i)}><Star size={18} fill={i <= rating ? "currentColor" : "none"}/></button>)}</div><textarea value={body} onChange={e => setBody(e.target.value)} maxLength={420} placeholder="Conte o que funcionou, o que economizou tempo e o que ainda pode melhorar…"/><footer><small>{body.length}/420</small><button disabled={sending || body.trim().length < 8} onClick={submit}>{sending ? "Publicando…" : "Publicar avaliação"}<ArrowRight size={14}/></button></footer>{message && <p className="v74-form-message">{message}</p>}</div>
    </div>
    <div className="v74-review-grid">{loading ? <div className="v74-empty-card">Carregando avaliações…</div> : reviews.length ? reviews.map(review => <article key={review.id} className={review.approved === false ? "moderation-hidden" : ""}><div className="v74-review-stars">{[1,2,3,4,5].map(i => <Star key={i} size={13} fill={i <= review.rating ? "currentColor" : "none"}/>)}</div><p>“{review.body}”</p><footer><span>{review.displayName.slice(0,1).toUpperCase()}</span><div><strong>{review.displayName}</strong><small><BadgeCheck size={11}/> Usuário verificado · {String(review.planTier).toUpperCase()}</small></div></footer>{canModerate && <div className="v75-review-moderation"><button disabled={moderatingId === review.id} onClick={() => void moderate(review, "toggle")}>{review.approved === false ? <><Eye size={12}/> Publicar</> : <><EyeOff size={12}/> Ocultar</>}</button><button className="danger" disabled={moderatingId === review.id} onClick={() => void moderate(review, "delete")}><Trash2 size={12}/> Remover</button></div>}</article>) : <div className="v74-empty-card">Ainda não há avaliações. A primeira pode ser sua.</div>}</div>
  </section>;
}

const guideData = [
  { id: "start", group: "COMECE AQUI", title: "Primeiros 3 minutos", icon: "01", intro: "Do login ao primeiro export sem gastar crédito por engano.", steps: ["Entre com Google. No primeiro acesso sua conta FREE recebe 25 créditos automaticamente.", "No FREE, abra qualquer ferramenta e importe o asset. Explorar e editar não consome créditos.", "Confira o custo mostrado no card e só então exporte o arquivo final."], note: "Créditos são debitados somente no export/download final." },
  { id: "uv", group: "UV & TEXTURAS", title: "Extrair UV de roupa", icon: "02", intro: "Fluxo recomendado para YDD + YTD, inclusive roupas com UV difícil.", steps: ["Abra Clothing Textures e carregue o YDD.", "Anexe o YTD correspondente para conferir a textura real.", "Troque entre malhas até achar a peça correta e exporte apenas a UV que precisa."], note: "Se a UV vier vazia, use o ATLAS X-Ray para verificar submeshes e dependências." },
  { id: "vehicle", group: "VEÍCULOS", title: "Vehicle Editor", icon: "03", intro: "Edição estrutural, materiais e arte com UV Real ou UV Organizado no mesmo editor.", steps: ["Carregue o ZIP/YFT + YTD e clique numa peça para localizar o material e a texture sheet.", "Use UV Organizado para posicionar artes em laterais/frente/traseira/teto; o ATLAS rebakeia para o UV original.", "Exporte: o ATLAS reconstrói YFT/YTD e preserva os demais arquivos do resource."], note: "UV Real e UV Organizado ficam no mesmo fluxo para evitar ferramentas duplicadas." },
  { id: "clothingstudio", group: "CHARACTER", title: "ATLAS Clothing Studio", icon: "03A", intro: "Catálogo, texturas, arquivo próprio, preview de Ped e criação de packs no mesmo workspace.", steps: ["Escolha uma peça no Catálogo e use Texturizar sem trocar de ferramenta, ou abra seu próprio YDD/YTD/ZIP.", "Aplique PNGs no Texture Workspace compartilhado, usando UV, layers, posição, escala, rotação, opacity, flip e blend.", "Gere o YTD validado ou abra o Pack Builder para organizar vários YDD/YTD em um resource FiveM."], note: "Navegar e visualizar o catálogo não consome crédito; a cobrança permanece na ação efetiva de exportação configurada." },
  { id: "weapons", group: "ARMAS", title: "Weapon Skins", icon: "03D", intro: "Selecione uma arma nativa, abra 3D + UV automaticamente e aplique somente sua arte PNG.", steps: ["Instale sua cópia extraída dos YDR/YTD uma única vez na biblioteca local.", "Depois, escolher a arma abre automaticamente o 3D e o UV; arraste a arte e pinte por layers.", "Use Replace Vanilla para gerar o resource de troca de textura."], note: "O catálogo tem 113 armas/15 grupos; os binários nativos permanecem locais no navegador." },
  { id: "rpf", group: "DLC & RPF", title: "Converter dlc.rpf", icon: "04", intro: "Extraia um DLC de mod sem abrir OpenIV e transforme a estrutura em arquivos soltos ou resource FiveM.", steps: ["Abra DLC.RPF Converter e envie o dlc.rpf ou um ZIP contendo ele.", "O ATLAS entra automaticamente nos RPFs internos e recupera YFT, YTD, YDR, YMAP, META e outros arquivos.", "Baixe a estrutura original ou gere um resource FiveM organizado com stream, data e fxmanifest."], note: "O conversor web trabalha com RPF7 OPEN/NONE. Arquivos oficiais AES/NG continuam protegidos." },
  { id: "xray", group: "DIAGNÓSTICO", title: "ATLAS X-Ray", icon: "05", intro: "Entenda o resource antes de remover ou substituir qualquer arquivo.", steps: ["Importe o resource ou ZIP completo.", "Leia o grafo de dependências e os arquivos órfãos.", "Use Safe Delete Preview antes de qualquer remoção definitiva."], note: "O X-Ray pode ser testado no FREE. O custo só é cobrado quando houver export/download final." },
  { id: "credits", group: "CONTA", title: "Planos e créditos", icon: "06", intro: "Você começa FREE com 25 créditos e acesso a todas as ferramentas; os planos aumentam o saldo e adicionam benefícios.", steps: ["O primeiro login Google cria 25 créditos de boas-vindas uma única vez por conta.", "Quando o saldo acabar, vincule uma key somente de créditos, compre um pack ou escolha um plano.", "Todas as ferramentas ficam disponíveis para teste. BASIC, PRO e TITAN servem principalmente para ampliar o saldo e benefícios."], note: "Uma key somente de créditos mantém o plano FREE e aumenta o saldo; o acesso às ferramentas já está disponível no FREE." },
];

export function GuidesPage() {
  const [selected, setSelected] = useState(guideData[0].id);
  const guide = guideData.find(item => item.id === selected) || guideData[0];
  return <section className="v74-page v74-guides-page">
    <header className="v74-page-hero"><span>ATLAS / GUIAS</span><h1>Menos tentativa. <em>Mais pipeline.</em></h1><p>Guias curtos para chegar ao resultado sem transformar a ferramenta em um manual de 80 páginas.</p></header>
    <div className="v74-guide-layout"><aside>{guideData.map(item => <button key={item.id} className={selected === item.id ? "active" : ""} onClick={() => setSelected(item.id)}><small>{item.group}</small><span><i>{item.icon}</i>{item.title}</span></button>)}</aside><article><span className="v74-guide-kicker"><BookOpen size={14}/>{guide.group}</span><h2>{guide.title}</h2><p>{guide.intro}</p><ol>{guide.steps.map((step, index) => <li key={step}><b>{String(index + 1).padStart(2,"0")}</b><span>{step}</span></li>)}</ol><div className="v74-guide-note"><Sparkles size={16}/><div><strong>ATLAS NOTE</strong><p>{guide.note}</p></div></div></article></div>
  </section>;
}

const toolNames: Record<string,string> = { texturelive: "Texture Editor Live", extractor: "Asset Extractor", vehicle: "Vehicle Editor", armor: "Vehicle Editor", weapons: "Weapon Studio", clothingstudio: "ATLAS Clothing Studio", clothing: "ATLAS Clothing Studio · Texturizar", clothingcatalog: "ATLAS Clothing Studio · Catálogo", tattoo: "Tattoo Creator", addon: "GTA5-Mods → FiveM", rpfconverter: "DLC.RPF Converter", textures: "YTD Explorer", clothingpack: "ATLAS Clothing Studio · Pack Builder", vehiclepack: "Vehicle Pack Builder", pedstudio: "ATLAS Clothing Studio · Ped", doctor: "Resource Doctor", builder: "Resource Builder", xray: "ATLAS X-Ray", mapopt: "ATLAS Optimiser", vehicleopt: "ATLAS Optimiser", optimiser: "ATLAS Optimiser" };

export function PricingPage({ user }: { user: HubUser }) {
  const [duration, setDuration] = useState<"30d"|"90d"|"365d">("30d");
  const tiers = ["basic","pro","titan"] as const;
  const tools = (Object.keys(ATLAS_TOOL_CREDIT_COSTS) as Array<keyof typeof ATLAS_TOOL_CREDIT_COSTS>).filter((id) => id !== "texturelive");
  return <section className="v74-page v74-pricing-page v892-system-pricing">
    <header className="v74-page-hero center"><span>ATLAS / PRECIFICAÇÃO</span><h1>Escolha o tamanho do <em>seu fluxo.</em></h1><p>Sua conta FREE começa com 25 créditos e pode abrir todas as ferramentas. BASIC, PRO e TITAN aumentam a reserva de créditos e benefícios para quem quer produzir com mais frequência.</p><div className="v74-duration-tabs">{(["30d","90d","365d"] as const).map(code => <button key={code} onClick={() => setDuration(code)} className={duration === code ? "active" : ""}>{planDurationLabel(code)}</button>)}</div></header>
    <div className="v74-pricing-grid v892-system-plan-grid">{tiers.map(tier => {
      const option = ATLAS_PUBLIC_PLANS[tier][duration];
      const active = user.planTier === tier;
      return <BorderGlow key={tier} className={`v892-system-plan-glow ${tier === "pro" ? "featured" : ""} ${active ? "current" : ""}`} edgeSensitivity={30} glowColor="116 121 255" backgroundColor="#0d1119" borderRadius={19} glowRadius={28} glowIntensity={0.82} coneSpread={24} colors={["#7479ff", "#9b67eb", "#c89bff"]}>
        <article className={`v88-ray-card ${tier === "pro" ? "featured" : ""} ${active ? "current" : ""}`}>
          <div className="v88-card-rays" aria-hidden><LightRays raysOrigin="top-center" raysColor="#7d83ff" raysSpeed={1.15} lightSpread={0.72} rayLength={1.05} followMouse={true} mouseInfluence={0.08} noiseAmount={0.08} distortion={0.035} className="custom-rays"/></div>
          <header><span>{tier === "basic" ? <Zap size={18}/> : tier === "pro" ? <Sparkles size={18}/> : <Crown size={18}/>}</span>{active && <b>SEU PLANO</b>}</header><small>{ATLAS_PLAN_TIERS[tier].name}</small><h2>{option.credits.toLocaleString("pt-BR")} <i>cr</i></h2><strong>R$ {money(option.price)}</strong><p>{ATLAS_PLAN_TIERS[tier].description}</p><ul><li><Check size={13}/> custos de 10 a 20 cr por exportação</li><li><Check size={13}/> {tier === "basic" ? "workspace completo + saldo ampliado" : tier === "pro" ? "workspace completo + Tattoo ilimitado" : "workspace completo + maior reserva"}</li><li><Check size={13}/> {tier === "basic" ? "Tattoo com créditos" : "Tattoo Creator ilimitado"}</li></ul><a href={discordUrl} target="_blank" rel="noreferrer">{active ? "Renovar plano" : "Escolher plano"}<ArrowRight size={14}/></a>
        </article>
      </BorderGlow>;
    })}</div>
    <SpotlightCard className="v892-system-pack-spotlight" spotlightColor="rgba(116, 121, 255, 0.12)"><div className="v74-pack-strip"><header><div><span>PACK WALLET</span><h3>Créditos que não expiram</h3></div><p>Use para continuar exportando em qualquer ferramenta. Comprar créditos aumenta o saldo sem obrigar você a assinar um plano.</p></header><div>{Object.values(ATLAS_CREDIT_PACKS).map(pack => <article key={pack.code}><Coins size={17}/><strong>{pack.credits.toLocaleString("pt-BR")} cr</strong><span>R$ {money(pack.price)}</span><a href={discordUrl} target="_blank" rel="noreferrer">Comprar</a></article>)}</div></div></SpotlightCard>
    <div className="v74-cost-table"><header><div><span>EXPORT MATRIX</span><h3>Quanto custa cada export</h3></div><p>Ferramentas básicas custam 10 cr por export. As avançadas custam de 15 a 20 cr. Todos os níveis podem abrir e testar todos os módulos.</p></header><div className="v74-cost-grid">{tools.map(id => <article key={id}><strong>{toolNames[id] || id}</strong><small>CRÉDITOS / EXPORT</small><div>{(["free", ...tiers] as const).map(tier => { const allowed = canUseTool(tier, id); return <span key={tier}><i>{tier.toUpperCase()}</i><b>{allowed ? `${creditCostForTool(id,tier)} cr` : `🔒 ${minimumPlanLabel(id).replace("ATLAS ", "")}`}</b></span>; })}</div></article>)}</div></div>
  </section>;
}

export function AccountLicenseMenu({ user, onUnlink }: { user: HubUser; onUnlink: () => Promise<void> | void }) {
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [keyValue, setKeyValue] = useState("");
  const [keyMessage, setKeyMessage] = useState("");
  const [linking, setLinking] = useState(false);
  const isFree = user.planTier === "free";

  const run = async () => {
    if (!confirming) { setConfirming(true); return; }
    setBusy(true); try { await onUnlink(); } finally { setBusy(false); }
  };
  const linkKey = async () => {
    if (linking || keyValue.trim().length < 20) return;
    setLinking(true); setKeyMessage("");
    try {
      const response = await fetch("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: keyValue.trim().toUpperCase() }) });
      const data = await response.json() as { error?: string };
      if (!response.ok) throw new Error(data.error || "Não foi possível vincular a key.");
      window.location.reload();
    } catch (error) { setKeyMessage(error instanceof Error ? error.message : "Falha ao vincular key."); }
    finally { setLinking(false); }
  };

  return <details className="v74-license-menu"><summary><ShieldCheck size={13}/><span>{isFree ? "CONTA FREE" : "LICENÇA"}</span></summary><div>
    <header><strong>{user.planLabel}</strong><small>{isFree ? "25 créditos iniciais · sem plano" : `Key •••••-${user.keyHint}`}</small></header>
    <p>{isFree ? "No FREE, você pode abrir e testar todas as ferramentas. Vincule uma key de plano ou uma key somente de créditos quando quiser aumentar o saldo para exportações." : "Sua conta Google continua conectada. Você pode trocar esta key sem perder sua conta FREE."}</p>
    <label className="v810-key-link"><span><KeyRound size={12}/> Vincular key / adicionar créditos</span><input value={keyValue} onChange={(event) => setKeyValue(event.target.value.toUpperCase())} placeholder="ATL-XXXXX-XXXXX-XXXXX-XXXXX" maxLength={27}/><button onClick={() => void linkKey()} disabled={linking || keyValue.trim().length < 20}>{linking ? "Vinculando…" : "Vincular"}</button>{keyMessage && <small>{keyMessage}</small>}</label>
    {!isFree && <><button className={confirming ? "danger" : ""} onClick={run} disabled={busy}>{busy ? "Saindo…" : confirming ? "Confirmar saída da key" : "Sair da licença / voltar ao FREE"}</button>{confirming && <button className="ghost" onClick={() => setConfirming(false)} disabled={busy}>Cancelar</button>}</>}
  </div></details>;
}
