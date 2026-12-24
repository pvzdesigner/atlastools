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
import { ATLAS_CHECKOUT_URLS, ATLAS_CREDIT_PACKS, ATLAS_PLAN_TIERS, ATLAS_PUBLIC_PLANS } from "@/lib/plans";
import { BrandMark } from "./brand-mark";
import { ClerkAccountButton, ClerkGoogleSignIn } from "./clerk-auth-controls";
import { LanguageSwitcher, useAtlasLanguage } from "./language-provider";
import ClickSpark from "./react-bits/ClickSpark/ClickSpark";
import GradualBlur from "./react-bits/GradualBlur/GradualBlur";
import PillNav from "./react-bits/PillNav/PillNav";
import ShapeWaves from "./react-bits/ShapeWaves/ShapeWaves";
import { LandingArmorDemo, LandingCatalogDemo, LandingUvDemo, VehicleRealPreview } from "./landing-live-demos";

const discordUrl = "https://discord.gg/BefrBmvtv6";
const money = (value: number, locale: string) => value.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

type AccessUnavailableReason = "clerk" | "clerk-runtime" | "access-config" | "access-runtime";

export function AccessGate({ unavailable = false, clerkConfigured = true, clerkSignedIn = false, needsKey = false, unavailableReason }: { unavailable?: boolean; clerkConfigured?: boolean; clerkSignedIn?: boolean; needsKey?: boolean; unavailableReason?: AccessUnavailableReason }) {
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

  return <ClickSpark sparkColor="#f2f0ea" sparkSize={9} sparkRadius={18} sparkCount={8} duration={380}>
  <main className="atlas-landing-clean">
    <div className="atlas-shape-waves-bg" aria-hidden><ShapeWaves text="RAGECORE" fontFamily='Geist, "Geist Sans", system-ui, sans-serif' fontWeight={600} textSize={0.42} shapes="mixed" cellSize={13} dotSize={0.62} color="#727b80" hoverColor="#f2f0ea" backgroundColor="#080a0b" speed={0.28} scale={1} contrast={0.9} brightness={0.22} flow={0.12} direction={0.25} fade={0.52} interactive splashRadius={45} splashStrength={0.35} glow={0.25} intro introDuration={1.4}/></div>
    <div className="atlas-landing-noise" aria-hidden/>
    <div className="atlas-landing-orb orb-a" aria-hidden/>
    <div className="atlas-landing-orb orb-b" aria-hidden/>

    <header className="atlas-clean-header">
      <div className="atlas-clean-brand"><BrandMark/></div>
      <PillNav items={navItems} activeHref="#product" baseColor="#0d1113" pillColor="#151a1d" pillTextColor="#9ba4a8" hoveredPillTextColor="#ffffff" ease="power2.easeOut"/>
      <div className="atlas-clean-account">
        <LanguageSwitcher compact/>
        {clerkSignedIn ? <ClerkAccountButton enabled={clerkConfigured}/> : <ClerkGoogleSignIn enabled={clerkConfigured} compact/>}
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
            : <span className="atlas-clean-google"><ClerkGoogleSignIn enabled={clerkConfigured}/></span>}
        </div>
        <div className="atlas-clean-trust">
          <span><LockKeyhole size={14}/> {t("localFiles")}</span>
          <span><Zap size={14}/> {t("optimizedPreview")}</span>
          <span><ShieldCheck size={14}/> {t("originalPreserved")}</span>
        </div>
      </div>

      <div className="atlas-app-preview atlas-real-hero-preview" aria-label="Preview 3D real de um YFT no RageCore">
        <div className="atlas-real-preview-bar"><span><i/><i/><i/></span><b>RageCore / VEHICLE PREVIEW</b><em>REAL YFT</em></div>
        <div className="atlas-real-preview-stage"><VehicleRealPreview/></div>
        <GradualBlur target="parent" position="bottom" height="5rem" strength={1.5} divCount={5} curve="bezier" exponential opacity={0.72}/>
      </div>
    </section>

    <section className="atlas-clean-strip" aria-label="Principais recursos">
      <div><CarFront size={18}/><span><b>Blindagem</b><small>Veículos</small></span></div>
      <div><ScanLine size={18}/><span><b>UV Map</b><small>Extração</small></span></div>
      <div><Box size={18}/><span><b>Conversores</b><small>DLC e modelos</small></span></div>
      <div><Shirt size={18}/><span><b>Catálogo</b><small>OBJ e YDD</small></span></div>
    </section>

    <section className="atlas-clean-tools atlas-showcase-tools" id="tools">
      <header>
        <span>PREVIEWS REAIS</span>
        <h2>Veja o fluxo antes de abrir o workspace.</h2>
        <p>Três ferramentas centrais do RageCore mostradas com assets reais do próprio projeto.</p>
      </header>

      <div className="atlas-showcase-stack">
        <article className="atlas-showcase-row armor">
          <div className="atlas-showcase-copy">
            <span>01 / VEHICLE</span>
            <h3>Blindagem de veículos.</h3>
            <p>Selecione os vidros, escolha o perfil e acompanhe o veículo em 3D antes de exportar. O preview abaixo usa um YFT real do RageCore.</p>
            <div className="atlas-showcase-points"><b><Check size={13}/> Vidros independentes</b><b><Check size={13}/> Perfis 16T e FULL</b><b><Check size={13}/> Preview 3D ao vivo</b></div>
          </div>
          <LandingArmorDemo/>
        </article>

        <article className="atlas-showcase-row catalog reverse">
          <LandingCatalogDemo/>
          <div className="atlas-showcase-copy">
            <span>02 / CLOTHING</span>
            <h3>Catálogo de roupas.</h3>
            <p>Encontre peças prontas em OBJ e YDD visualmente, sem procurar arquivo por arquivo em pastas. As miniaturas abaixo vêm do catálogo real do RageCore.</p>
            <div className="atlas-showcase-points"><b><Check size={13}/> OBJ e YDD</b><b><Check size={13}/> Busca visual</b><b><Check size={13}/> Asset pronto para abrir</b></div>
          </div>
        </article>

        <article className="atlas-showcase-row uv">
          <div className="atlas-showcase-copy">
            <span>03 / UV MAP</span>
            <h3>Asset + UV Map.</h3>
            <p>Abra o asset e visualize o UV Map extraído para trabalhar a textura com referência real da malha.</p>
            <div className="atlas-showcase-points"><b><Check size={13}/> UV real do asset</b><b><Check size={13}/> OBJ / YDD / YFT</b><b><Check size={13}/> Visualização limpa</b></div>
          </div>
          <LandingUvDemo/>
        </article>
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
            <a href={ATLAS_CHECKOUT_URLS[tier]} target="_blank" rel="noreferrer">
              <div><strong>1 mês</strong><span><Coins size={11}/>{options["30d"].credits.toLocaleString(locale)} cr</span></div>
              <b>R$ {money(options["30d"].price, locale)}</b>
              <ArrowRight size={15}/>
            </a>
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
        <span>RageCore ACCOUNT</span>
        <h2>{clerkSignedIn ? "Conta conectada.\nAgora vincule sua key." : "Entre com Google.\nComece pelo FREE."}</h2>
        <p>{clerkSignedIn ? "Sua conta Google já pode abrir o workspace. Vincular uma key adiciona seu plano e os créditos correspondentes." : "Crie sua conta, conheça as ferramentas e use créditos apenas quando for finalizar seus exports."}</p>
        <div><span><Check size={14}/> Conta FREE</span><span><Check size={14}/> Ferramentas disponíveis</span><span><Check size={14}/> Créditos por export</span></div>
      </div>
      <div className="atlas-clean-auth-panel">
        {unavailable ? <>
          <div className="atlas-clean-key-icon"><LockKeyhole size={24}/></div>
          <span>{unavailableReason === "access-config" || unavailableReason === "access-runtime" ? "ACESSO RageCore" : "CONFIGURAÇÃO"}</span>
          <h3>{clerkSignedIn ? "Conta Google conectada" : "Login temporariamente indisponível"}</h3>
          <p>{
            unavailableReason === "clerk"
              ? "Configure NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY e CLERK_SECRET_KEY na Vercel para ativar o login Google."
              : unavailableReason === "clerk-runtime"
                ? "O Clerk está configurado, mas a autenticação falhou no servidor. Verifique as chaves e o domínio autorizado no painel do Clerk."
                : unavailableReason === "access-config"
                  ? "Seu Google já está conectado. Agora configure DATABASE_URL, KEY_PEPPER e SESSION_SECRET para liberar plano, créditos e keys."
                  : unavailableReason === "access-runtime"
                    ? "Seu Google já está conectado, mas o banco/sistema de licenças não respondeu. Verifique a DATABASE_URL e os logs da aplicação."
                    : !clerkConfigured
                      ? "Adicione as chaves do Clerk na Vercel para ativar o login Google."
                      : "O sistema de acesso ainda precisa ser configurado."
          }</p>
          {clerkConfigured && !clerkSignedIn ? <ClerkGoogleSignIn enabled/> : null}
        </> : !clerkSignedIn ? <>
          <div className="atlas-clean-key-icon"><ShieldCheck size={24}/></div><span>CLERK AUTH</span><h3>{t("signInAtlas")}</h3><p>{t("signInText")}</p><ClerkGoogleSignIn enabled={clerkConfigured}/><small>{t("freeStart")}</small>
        </> : needsKey ? <>
          <div className="atlas-clean-auth-account"><span><ShieldCheck size={14}/> Google conectado</span><ClerkAccountButton enabled={clerkConfigured}/></div>
          <div className="atlas-clean-key-icon"><KeyRound size={24}/></div><span>{t("connectLicense")}</span><h3>{t("enterKey")}</h3><p>{t("keyWarning")}</p>
          <form onSubmit={submit}><label htmlFor="access-key">{t("keyLabel")}</label><div><KeyRound size={17}/><input id="access-key" autoComplete="off" spellCheck={false} placeholder="RAGECORE-XXXX-XXXXX-XXXX" value={accessKey} onChange={event => setAccessKey(event.target.value.toUpperCase())} maxLength={27}/></div>{error && <aside>{error}</aside>}<button type="submit" disabled={loading || accessKey.length < 20}>{loading ? <LoaderCircle className="spin" size={17}/> : <KeyRound size={17}/>} {loading ? t("linking") : t("linkAndOpen")}<ArrowRight size={16}/></button></form>
        </> : null}
      </div>
    </section>

    <footer className="atlas-clean-footer"><BrandMark/><span>RageCore FiveM Tools</span><small>FiveM · RAGE · Asset Workflow</small></footer>
  </main>
  </ClickSpark>;
}
