"use client";

import { useState, type FormEvent } from "react";
import {
  ArrowRight,
  Box,
  CarFront,
  Check,
  Coins,
  KeyRound,
  Layers3,
  LoaderCircle,
  LockKeyhole,
  ScanLine,
  ShieldCheck,
  Shirt,
  Sparkles,
  Upload,
  Zap,
} from "lucide-react";
import { ATLAS_CREDIT_PACKS, ATLAS_PLAN_TIERS, ATLAS_PUBLIC_PLANS, planDurationLabel } from "@/lib/plans";
import { BrandMark } from "./brand-mark";
import { ClerkAccountButton, ClerkGoogleSignIn } from "./clerk-auth-controls";
import { LanguageSwitcher, useAtlasLanguage } from "./language-provider";

const discordUrl = "https://discord.gg/BefrBmvtv6";
const money = (value: number, locale: string) => value.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const featureCards = [
  {
    id: "armor",
    label: "VEHICLE",
    title: "Blindagem de veículos",
    text: "Prepare veículos para o FiveM com fluxo de blindagem e exportação em um só lugar.",
    icon: CarFront,
  },
  {
    id: "uv",
    label: "UV MAP",
    title: "Extrator de UV Map",
    text: "Visualize e extraia UVs para acelerar a criação e o ajuste de texturas.",
    icon: ScanLine,
  },
  {
    id: "dlc",
    label: "CONVERTER",
    title: "Conversor de DLC",
    text: "Transforme estruturas de add-on em resources organizados para seu fluxo FiveM.",
    icon: Box,
  },
  {
    id: "ydd",
    label: "MODEL",
    title: "YDD para OBJ",
    text: "Converta modelos compatíveis para um formato mais simples de editar e revisar.",
    icon: Layers3,
  },
  {
    id: "catalog",
    label: "CLOTHING",
    title: "Catálogo de roupas",
    text: "Consulte roupas em OBJ e YDD sem depender de pastas desorganizadas ou buscas manuais.",
    icon: Shirt,
  },
  {
    id: "texture",
    label: "TEXTURE",
    title: "Troca de texturas",
    text: "Substitua texturas de assets sem transformar o processo em um editor cheio de ferramentas desnecessárias.",
    icon: Upload,
  },
] as const;

function FeaturePreview({ id }: { id: (typeof featureCards)[number]["id"] }) {
  if (id === "armor") {
    return <div className="atlas-feature-preview armor-preview" aria-hidden>
      <CarFront size={62} strokeWidth={1.25}/>
      <div className="armor-glass-row"><span>VIDRO</span><b>READY</b></div>
      <div className="armor-bars"><i/><i/><i/><i/></div>
    </div>;
  }
  if (id === "uv") {
    return <div className="atlas-feature-preview uv-preview" aria-hidden>
      <div className="uv-island one"/><div className="uv-island two"/><div className="uv-island three"/>
      <span>UV 2048 × 2048</span>
    </div>;
  }
  if (id === "dlc") {
    return <div className="atlas-feature-preview convert-preview" aria-hidden>
      <span>DLC</span><ArrowRight size={16}/><span>STREAM</span><ArrowRight size={16}/><b>FIVEM</b>
    </div>;
  }
  if (id === "ydd") {
    return <div className="atlas-feature-preview ydd-preview" aria-hidden>
      <div><b>YDD</b><small>drawable</small></div><ArrowRight size={20}/><div><b>OBJ</b><small>editable</small></div>
    </div>;
  }
  if (id === "catalog") {
    return <div className="atlas-feature-preview catalog-preview" aria-hidden>
      {Array.from({ length: 6 }).map((_, index) => <span key={index}><Shirt size={19} strokeWidth={1.25}/></span>)}
    </div>;
  }
  return <div className="atlas-feature-preview texture-preview" aria-hidden>
    <div className="texture-slots"><span className="active"/><span/><span/><span/></div>
    <div className="texture-image"><i/><b>YTD</b></div>
  </div>;
}

export function AccessGate({ unavailable = false, clerkConfigured = true, clerkSignedIn = false, needsKey = false }: { unavailable?: boolean; clerkConfigured?: boolean; clerkSignedIn?: boolean; needsKey?: boolean }) {
  const [accessKey, setAccessKey] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const { t, locale } = useAtlasLanguage();

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (unavailable || loading) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: accessKey }),
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) {
        setError(result.error || "Não foi possível entrar.");
        return;
      }
      window.location.reload();
    } catch {
      setError("Falha de conexão. Tente novamente.");
    } finally {
      setLoading(false);
    }
  };

  const tiers = (["basic", "pro", "titan"] as const).map((tier) => ({
    ...ATLAS_PLAN_TIERS[tier],
    tier,
    options: ATLAS_PUBLIC_PLANS[tier],
  }));
  const perks = {
    basic: ["Acesso a todas as ferramentas", "240+ créditos conforme duração escolhida", "Saldo para testar e exportar"],
    pro: ["Acesso a todas as ferramentas", "Saldo maior para produção frequente", "Tattoo Creator ilimitado"],
    titan: ["Acesso a todas as ferramentas", "Maior reserva para produção pesada", "Tattoo Creator ilimitado"],
  } as const;
  const packs = Object.values(ATLAS_CREDIT_PACKS);
  const navItems = [
    { label: t("navProduct"), href: "#product" },
    { label: t("navTools"), href: "#tools" },
    { label: t("navWorkflow"), href: "#workflow" },
    { label: t("navPlans"), href: "#plans" },
  ];

  return <main className="atlas-landing-clean">
    <div className="atlas-landing-noise" aria-hidden/>
    <div className="atlas-landing-orb orb-a" aria-hidden/>
    <div className="atlas-landing-orb orb-b" aria-hidden/>

    <header className="atlas-clean-header">
      <div className="atlas-clean-brand"><BrandMark/></div>
      <nav aria-label="Navegação principal">
        {navItems.map((item) => <a key={item.href} href={item.href}>{item.label}</a>)}
      </nav>
      <div className="atlas-clean-account">
        <LanguageSwitcher compact/>
        {clerkSignedIn ? <ClerkAccountButton enabled={clerkConfigured}/> : <ClerkGoogleSignIn enabled={clerkConfigured && !unavailable} compact/>}
      </div>
    </header>

    <section className="atlas-clean-hero" id="product">
      <div className="atlas-clean-hero-copy">
        <span className="atlas-clean-kicker"><i/> {t("landingKicker")}</span>
        <h1>{t("landingHeadline")}</h1>
        <p>{t("landingText")}</p>
        <div className="atlas-clean-actions">
          <a href="#tools" className="primary">Explorar ferramentas <ArrowRight size={16}/></a>
          {clerkSignedIn
            ? <a href="#access" className="secondary"><KeyRound size={15}/> {t("linkKey")}</a>
            : <span className="atlas-clean-google"><ClerkGoogleSignIn enabled={clerkConfigured && !unavailable}/></span>}
        </div>
        <div className="atlas-clean-trust">
          <span><LockKeyhole size={14}/> {t("localFiles")}</span>
          <span><Zap size={14}/> {t("optimizedPreview")}</span>
          <span><ShieldCheck size={14}/> {t("originalPreserved")}</span>
        </div>
      </div>

      <div className="atlas-app-preview" aria-label="Preview da interface ATLAS">
        <div className="atlas-preview-titlebar">
          <div><i/><i/><i/></div>
          <span>ATLAS / WORKSPACE</span>
          <b>LIVE</b>
        </div>
        <div className="atlas-preview-body">
          <aside>
            <strong>A</strong>
            <span className="active"><CarFront size={14}/></span>
            <span><ScanLine size={14}/></span>
            <span><Shirt size={14}/></span>
            <span><Box size={14}/></span>
          </aside>
          <section>
            <header><div><small>VEHICLE EDITOR</small><b>Preview do asset</b></div><span>READY</span></header>
            <div className="atlas-preview-stage">
              <div className="atlas-preview-car"><CarFront size={112} strokeWidth={1}/><i className="scan-line"/></div>
              <div className="atlas-preview-floating left"><small>ARQUIVO</small><b>vehicle.yft</b><span>YTD conectado</span></div>
              <div className="atlas-preview-floating right"><small>STATUS</small><b>Resource pronto</b><span>preview + export</span></div>
            </div>
            <footer><span><i/> Estrutura detectada</span><span>YFT</span><span>YTD</span><span>META</span></footer>
          </section>
        </div>
      </div>
    </section>

    <section className="atlas-clean-strip" aria-label="Principais recursos">
      <div><CarFront size={18}/><span><b>Blindagem</b><small>Veículos</small></span></div>
      <div><ScanLine size={18}/><span><b>UV Map</b><small>Extração</small></span></div>
      <div><Box size={18}/><span><b>Conversores</b><small>DLC e modelos</small></span></div>
      <div><Shirt size={18}/><span><b>Catálogo</b><small>OBJ e YDD</small></span></div>
    </section>

    <section className="atlas-clean-tools" id="tools">
      <header>
        <span>FERRAMENTAS ATLAS</span>
        <h2>O que você usa no dia a dia,<br/>sem lotar sua área de trabalho.</h2>
        <p>Ferramentas focadas no fluxo real de quem desenvolve e cria assets para FiveM.</p>
      </header>
      <div className="atlas-clean-feature-grid">
        {featureCards.map((feature) => {
          const Icon = feature.icon;
          return <article key={feature.id} className={`atlas-clean-feature ${feature.id}`}>
            <div className="atlas-feature-head"><span><Icon size={15}/>{feature.label}</span><ArrowRight size={15}/></div>
            <FeaturePreview id={feature.id}/>
            <div className="atlas-feature-copy"><h3>{feature.title}</h3><p>{feature.text}</p></div>
          </article>;
        })}
      </div>
    </section>

    <section className="atlas-clean-workflow" id="workflow">
      <div className="atlas-workflow-heading">
        <span>FLUXO SIMPLES</span>
        <h2>Importe. Trabalhe. Exporte.</h2>
        <p>Sem transformar tarefas básicas em um processo cheio de etapas desnecessárias.</p>
      </div>
      <div className="atlas-workflow-steps">
        <article><b>01</b><div><Upload size={19}/><h3>Importe o asset</h3><p>Envie os arquivos compatíveis ou o resource que você já usa.</p></div></article>
        <article><b>02</b><div><Layers3 size={19}/><h3>Use a ferramenta certa</h3><p>Abra apenas o módulo necessário para aquele trabalho.</p></div></article>
        <article><b>03</b><div><ArrowRight size={19}/><h3>Exporte o resultado</h3><p>Finalize o arquivo e continue seu fluxo no FiveM.</p></div></article>
      </div>
    </section>

    <section className="atlas-clean-plans" id="plans">
      <header>
        <span>{t("plansAtlas")}</span>
        <h2>{t("chooseBalance")}</h2>
        <p>{t("plansExplain")}</p>
      </header>
      <div className="atlas-clean-plan-grid">
        {tiers.map(({ tier, name, description, options }) => <article key={tier} className={`atlas-clean-plan-card ${tier === "pro" ? "featured" : ""}`}>
          {tier === "pro" && <span className="atlas-clean-plan-badge"><Sparkles size={12}/> MAIS ESCOLHIDO</span>}
          <small>{tier.toUpperCase()}</small>
          <h3>{name}</h3>
          <p>{description}</p>
          <div className="atlas-clean-plan-perks">{perks[tier].map((perk) => <span key={perk}><Check size={13}/>{perk}</span>)}</div>
          <div className="atlas-clean-plan-options">
            {(["30d", "90d", "365d"] as const).map((duration) => {
              const option = options[duration];
              return <a key={duration} href={discordUrl} target="_blank" rel="noreferrer">
                <div><strong>{planDurationLabel(duration)}</strong><span><Coins size={11}/>{option.credits.toLocaleString(locale)} cr</span></div>
                <b>R$ {money(option.price, locale)}</b>
                <ArrowRight size={15}/>
              </a>;
            })}
          </div>
          <footer><Check size={14}/> {t("fullWorkspace")}</footer>
        </article>)}
      </div>

      <div className="atlas-clean-credit-note"><Coins size={18}/><div><strong>{t("exportEconomy")}</strong><p>{t("exportEconomyText")}</p></div></div>

      <div className="atlas-clean-pack-head"><span>{t("extraCredits")}</span><h3>{t("nonExpiringPacks")}</h3><p>{t("packExplain")}</p></div>
      <div className="atlas-clean-pack-grid">{packs.map((pack, index) => <article key={pack.code} className={index === 1 ? "featured" : ""}>
        <small>{index === 0 ? "STARTER" : index === 1 ? "MAIS ESCOLHIDO" : "HEAVY USE"}</small>
        <strong>{pack.credits.toLocaleString(locale)} <i>cr</i></strong>
        <b>R$ {money(pack.price, locale)}</b>
        <a href={discordUrl} target="_blank" rel="noreferrer">{t("buyPack")} <ArrowRight size={14}/></a>
      </article>)}</div>
    </section>

    <section className="atlas-clean-access" id="access">
      <div className="atlas-clean-access-copy">
        <span>ATLAS ACCOUNT</span>
        <h2>{clerkSignedIn ? "Conta conectada.\nAgora vincule sua key." : "Entre com Google.\nComece pelo FREE."}</h2>
        <p>{clerkSignedIn ? "Sua conta Google já pode abrir o workspace. Vincular uma key adiciona seu plano e os créditos correspondentes." : "Crie sua conta, conheça as ferramentas e use créditos apenas quando for finalizar seus exports."}</p>
        <div><span><Check size={14}/> Conta FREE</span><span><Check size={14}/> Ferramentas disponíveis</span><span><Check size={14}/> Créditos por export</span></div>
      </div>
      <div className="atlas-clean-auth-panel">
        {unavailable ? <>
          <div className="atlas-clean-key-icon"><LockKeyhole size={24}/></div><span>CONFIGURAÇÃO</span><h3>Login temporariamente indisponível</h3><p>{!clerkConfigured ? "Adicione as chaves do Clerk na Vercel para ativar o login Google." : "O banco/sistema de licenças ainda precisa ser configurado."}</p>
        </> : !clerkSignedIn ? <>
          <div className="atlas-clean-key-icon"><ShieldCheck size={24}/></div><span>CLERK AUTH</span><h3>{t("signInAtlas")}</h3><p>{t("signInText")}</p><ClerkGoogleSignIn enabled={clerkConfigured}/><small>{t("freeStart")}</small>
        </> : needsKey ? <>
          <div className="atlas-clean-auth-account"><span><ShieldCheck size={14}/> Google conectado</span><ClerkAccountButton enabled={clerkConfigured}/></div>
          <div className="atlas-clean-key-icon"><KeyRound size={24}/></div><span>{t("connectLicense")}</span><h3>{t("enterKey")}</h3><p>{t("keyWarning")}</p>
          <form onSubmit={submit}><label htmlFor="access-key">{t("keyLabel")}</label><div><KeyRound size={17}/><input id="access-key" autoComplete="off" spellCheck={false} placeholder="ATL-XXXXX-XXXXX-XXXXX-XXXXX" value={accessKey} onChange={event => setAccessKey(event.target.value.toUpperCase())} maxLength={27}/></div>{error && <aside>{error}</aside>}<button type="submit" disabled={loading || accessKey.length < 20}>{loading ? <LoaderCircle className="spin" size={17}/> : <KeyRound size={17}/>} {loading ? t("linking") : t("linkAndOpen")}<ArrowRight size={16}/></button></form>
        </> : null}
      </div>
    </section>

    <footer className="atlas-clean-footer"><BrandMark/><span>ATLAS FiveM Tools</span><small>FiveM · RAGE · Asset Workflow</small></footer>
  </main>;
}
