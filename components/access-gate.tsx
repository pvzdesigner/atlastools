"use client";

import { useState, type FormEvent } from "react";
import { ArrowRight, Check, Coins, ExternalLink, KeyRound, LoaderCircle, LockKeyhole, ShieldCheck, Sparkles, Zap, Box, CarFront, Shirt, ScanLine, Search } from "lucide-react";
import { ATLAS_CREDIT_PACKS, ATLAS_PLAN_TIERS, ATLAS_PUBLIC_PLANS, planDurationLabel } from "@/lib/plans";
import { BrandMark } from "./brand-mark";
import { ClerkAccountButton, ClerkGoogleSignIn } from "./clerk-auth-controls";
import { LanguageSwitcher, useAtlasLanguage } from "./language-provider";
import { usePerformanceMode } from "./use-performance-mode";
import {
  AcidSquares,
  LightRays,
  WarpText,
  TargetCursor,
  GradualBlur,
  ShapeBlur,
  MagicBento,
  TiltedCard,
  GlassSurface,
  PixelCard,
  SpotlightCard,
  BorderGlow,
} from "./react-bits/compat";

const discordUrl = "https://discord.gg/BefrBmvtv6";
const money = (value: number, locale: string) => value.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function AccessGate({ unavailable = false, clerkConfigured = true, clerkSignedIn = false, needsKey = false }: { unavailable?: boolean; clerkConfigured?: boolean; clerkSignedIn?: boolean; needsKey?: boolean }) {
  const [accessKey, setAccessKey] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const { t, locale } = useAtlasLanguage();
  const performance = usePerformanceMode();

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (unavailable || loading) return;
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: accessKey }) });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) { setError(result.error || "Não foi possível entrar."); return; }
      window.location.reload();
    } catch { setError("Falha de conexão. Tente novamente."); }
    finally { setLoading(false); }
  };

  const tiers = (["basic", "pro", "titan"] as const).map((tier) => ({ ...ATLAS_PLAN_TIERS[tier], tier, options: ATLAS_PUBLIC_PLANS[tier] }));
  const perks = {
    basic: ["Acesso a todas as ferramentas", "240+ créditos conforme duração escolhida", "Mais saldo para testar e exportar"],
    pro: ["Acesso a todas as ferramentas", "Saldo maior para produção frequente", "Tattoo Creator ilimitado"],
    titan: ["Acesso a todas as ferramentas", "Maior reserva para produção pesada", "Tattoo Creator ilimitado"],
  } as const;
  const packs = Object.values(ATLAS_CREDIT_PACKS);
  const navItems = [
    { label: t("navProduct"), href: "#product" },
    { label: t("navWorkflow"), href: "#workflow" },
    { label: t("navPlans"), href: "#plans" },
  ];

  return <main className="v7-landing v88-landing v89-landing">
    {!performance.lite && <TargetCursor spinDuration={2} hideDefaultCursor={true} parallaxOn={true} cursorColor="#ff7656" cursorColorOnTarget="#ffd7cc" />}
    <div className="v88-acid-bg" aria-hidden>
      {!performance.lite && <AcidSquares
        color1="#24100c"
        color2="#ff6846"
        color3="#ffd3c8"
        detail="low"
        speed={0.45}
        waveDepth={0.7}
        zoom={1.2}
        density={7.0}
        glow={0.7}
        exposure={2200}
        spread={0.3}
        stepSize={0.003}
        colorShift={0}
        contrast={1}
        brightness={0.95}
        opacity={0.8}
        mouseInteraction={false}
        mouseStrength={0}
        mouseRadius={0.25}
        blur={0}
        grain={false}
        grainIntensity={0}
      />}
    </div>
    <div className="v7-landing-grid" aria-hidden/><div className="v7-landing-glow glow-one"/><div className="v7-landing-glow glow-two"/>
    <header className="v7-landing-header v89-landing-header"><div className="v892-landing-brand"><BrandMark/></div><div className="v89-glass-nav"><GlassSurface width={360} height={46} borderRadius={17} displace={7} distortionScale={-105} redOffset={7} greenOffset={12} blueOffset={18} brightness={52} opacity={0.76} mixBlendMode="screen" className="v89-glass-surface"><nav className="v892-landing-nav" aria-label="Navegação principal">{navItems.map(item => <a key={item.href} href={item.href} className="cursor-target">{item.label}</a>)}</nav></GlassSurface></div><div className="v892-landing-actions"><LanguageSwitcher compact/>{clerkSignedIn ? <ClerkAccountButton enabled={clerkConfigured}/> : <ClerkGoogleSignIn enabled={clerkConfigured && !unavailable} compact/>}</div></header>

    <section className="v7-landing-hero" id="product">
      <div className="v7-landing-copy v89-landing-copy"><span className="v7-landing-pill"><i/> {t("landingKicker")}</span><h1 className="v89-seo-title">{t("landingSeo")}</h1><div className="v89-warp-hero">{performance.lite ? <div className="v816-lite-hero-text">{t("landingWarp")}</div> : <WarpText text={t("landingWarp")} color="#f8f5ff" warpStrength={0.055} warpScale={1.45} speed={0.38} pointerInfluence={0.28} pointerStrength={0.22} refraction={0.012} ripple fontSize="clamp(3rem, 10vw, 9rem)" fontWeight={800} style={{ height: "290px" }} />}</div><h2>{t("landingHeadline")}</h2><p>{t("landingText")}</p><div className="v7-landing-actions"><a href="#workflow" className="primary cursor-target">{t("seeFlow")} <ArrowRight size={16}/></a>{clerkSignedIn ? <a href="#access" className="secondary cursor-target"><KeyRound size={15}/> {t("linkKey")}</a> : <span className="v73-hero-login cursor-target"><ClerkGoogleSignIn enabled={clerkConfigured && !unavailable}/></span>}</div><div className="v7-trust-row"><span><LockKeyhole size={14}/> {t("localFiles")}</span><span><Zap size={14}/> {t("optimizedPreview")}</span><span><ShieldCheck size={14}/> {t("originalPreserved")}</span></div></div>
      <div className="v7-product-stage v89-product-stage" aria-hidden>
        {!performance.lite && <div className="v89-shape-blur"><ShapeBlur variation={0} pixelRatioProp={performance.pixelRatio} shapeSize={0.5} roundness={0.5} borderSize={0.05} circleSize={0.5} circleEdge={1} /></div>}
        {!performance.lite && <div className="v89-tilted-logo"><TiltedCard imageSrc="/atlas-logo.png" altText="ATLAS FiveM Tools" captionText="ATLAS Texture OS" containerHeight="260px" containerWidth="260px" imageHeight="260px" imageWidth="260px" rotateAmplitude={12} scaleOnHover={1.12} showMobileWarning={false} showTooltip={true} displayOverlayContent={true} overlayContent={<p className="v89-tilted-label">TEXTURE OS</p>} /></div>}
        <div className="v7-stage-orbit orbit-one"/><div className="v7-stage-orbit orbit-two"/>
        <div className="v7-stage-window back"><header><i/><i/><i/><span>ATLAS / resource</span></header><div className="mini-grid"><span/><span/><span/><span/></div></div>
        <div className="v7-stage-window front"><header><i/><i/><i/><span>ATLAS X-Ray</span><b>LIVE</b></header><div className="v7-stage-content"><aside><span/><span/><span/><span/></aside><main><div className="xray-mini-core"><Search size={24}/><i/><i/><i/></div><div className="xray-mini-lines"><span/><span/><span/><span/><span/></div></main></div><footer><span>72 nodes</span><span>8 relations</span><b>98 health</b></footer></div>
        <div className="v7-float-chip chip-a"><CarFront size={16}/> Vehicle Workshop</div><div className="v7-float-chip chip-b"><Shirt size={16}/> Clothing</div><div className="v7-float-chip chip-c"><ScanLine size={16}/> Tattoo</div>
      </div>
      {!performance.lite && <GradualBlur target="parent" position="bottom" height="5rem" strength={1.5} divCount={3} curve="bezier" exponential={true} opacity={0.8} />}
    </section>

    <section className="v7-value-strip"><div><strong>19+</strong><span>{t("modulesSpecialized")}</span></div><div><strong>3</strong><span>{t("creditPlans")}</span></div><div><strong>CR</strong><span>{t("perExport")}</span></div><div><strong>X-RAY</strong><span>{t("impactBeforeBreak")}</span></div></section>

    <section className="v7-feature-section v89-feature-section"><header><span>{t("designedWork")}</span><h2>{t("oneToolContext")}</h2><p>{t("presentationEffects")}</p></header><div className="v89-magic-bento"><MagicBento textAutoHide={true} enableStars={!performance.lite} enableSpotlight={!performance.lite} enableBorderGlow={true} enableTilt={!performance.lite} enableMagnetism={false} clickEffect={!performance.lite} spotlightRadius={260} particleCount={performance.lite ? 0 : 6} glowColor="255, 104, 70" /></div></section>

    <section className="v89-workflow" id="workflow"><header><span>PHOTOSHOP + OPENIV</span><h2>{t("createVisually")}</h2><p>{t("visualDoc")}</p></header><div className="v89-workflow-grid">
      <PixelCard variant="pink" colors="#ff6846,#ff8f73,#ffd2c7" className="v89-pixel-card cursor-target"><div className="v89-pixel-content"><span>01 / DESIGN</span><h3>{t("canvasLayers")}</h3><p>{t("canvasLayersText")}</p></div></PixelCard>
      <PixelCard variant="pink" colors="#ff6846,#d64c32,#ffe0d8" className="v89-pixel-card cursor-target"><div className="v89-pixel-content"><span>02 / PREVIEW</span><h3>UV + 3D sincronizados</h3><p>O que você posiciona no documento precisa aparecer no modelo antes do export.</p></div></PixelCard>
      <PixelCard variant="pink" colors="#ff7656,#ffb19d,#ffffff" className="v89-pixel-card cursor-target"><div className="v89-pixel-content"><span>03 / WRITE</span><h3>YTD/YFT/YDD reais</h3><p>O pipeline grava a textura no container correto e fecha o resource FiveM.</p></div></PixelCard>
      <SpotlightCard className="v89-core-spotlight cursor-target" spotlightColor="rgba(255, 104, 70, 0.22)"><small>CORE PIPELINE</small><h3>Visual na frente.<br/>RAGE por baixo.</h3><p>Design Studio → UV mapping → preview → rebake → dictionary → resource.</p><div className="v89-mini-pipeline"><span>PNG</span><ArrowRight size={13}/><span>UV</span><ArrowRight size={13}/><span>YTD</span><ArrowRight size={13}/><span>FiveM</span></div></SpotlightCard>
    </div></section>

    <section className="v7-plans v71-plans" id="plans"><header><span>{t("plansAtlas")}</span><h2>{t("chooseBalance")}</h2><p>{t("plansExplain")}</p></header><div className="v71-tier-grid">{tiers.map(({ tier, name, description, options }) => <BorderGlow key={tier} edgeSensitivity={30} glowColor="12 100 68" backgroundColor="#0e1114" borderRadius={22} glowRadius={34} glowIntensity={0.85} coneSpread={25} animated={false} colors={["#ff6846", "#ff9b82", "#ffd6cc"]} className={`v89-plan-glow cursor-target ${tier === "pro" ? "featured" : ""}`}><details className={`v71-tier-card v88-ray-card ${tier === "pro" ? "featured" : ""}`} open={tier === "pro"}><summary><div><small>{tier.toUpperCase()}</small><h3>{name}</h3><p>{description}</p></div><span className="v71-plan-arrow"><ArrowRight size={18}/></span></summary>{!performance.lite && <div className="v88-card-rays" aria-hidden><LightRays raysOrigin="top-center" raysColor="#ff7656" raysSpeed={1.0} lightSpread={0.7} rayLength={1.0} followMouse={false} mouseInfluence={0} noiseAmount={0.05} distortion={0.03} className="custom-rays"/></div>}{tier === "pro" && <span className="v7-plan-pop"><Sparkles size={12}/> {t("idealBalance")}</span>}<div className="v72-plan-perks">{perks[tier].map((perk) => <span key={perk}><Check size={13}/>{perk}</span>)}</div><div className="v71-duration-list">{(["30d", "90d", "365d"] as const).map((duration) => { const option = options[duration]; return <a key={duration} href={discordUrl} target="_blank" rel="noreferrer"><div><strong>{planDurationLabel(duration)}</strong><span><Coins size={12}/>{option.credits.toLocaleString(locale)} {t("creditsIncluded")}</span></div><b>R$ {money(option.price, locale)}</b><ArrowRight size={15}/></a>; })}</div><footer><Check size={14}/> {t("fullWorkspace")}</footer></details></BorderGlow>)}</div><div className="v71-credit-note"><Coins size={17}/><div><strong>{t("exportEconomy")}</strong><p>{t("exportEconomyText")}</p></div></div><div className="v72-pack-head"><span>{t("extraCredits")}</span><h3>{t("nonExpiringPacks")}</h3><p>{t("packExplain")}</p></div><div className="v72-pack-grid">{packs.map((pack, index) => <article key={pack.code} className={index === 1 ? "featured" : ""}><small>{index === 0 ? "STARTER" : index === 1 ? "MAIS ESCOLHIDO" : "HEAVY USE"}</small><strong>{pack.credits.toLocaleString(locale)} <i>cr</i></strong><b>R$ {money(pack.price, locale)}</b><p>{index === 0 ? "Para completar alguns exports sem trocar de plano." : index === 1 ? "Melhor equilíbrio para projetos frequentes." : "Reserva grande para produção e lotes pesados."}</p><a href={discordUrl} target="_blank" rel="noreferrer" className="cursor-target">{t("buyPack")} <ArrowRight size={14}/></a></article>)}</div></section>

    <section className="v7-access" id="access">
      <div className="v7-access-copy">
        <span>ATLAS ACCOUNT</span>
        <h2>{clerkSignedIn ? "Conta conectada.\nAgora vincule sua key." : "Entre com Google.\nGanhe 25 créditos grátis."}</h2>
        <p>{clerkSignedIn ? "Sua conta Google já pode abrir todo o workspace. Vincular uma key é opcional e serve para adicionar plano ou mais créditos." : "O Clerk cuida do login e da sessão. Sua primeira conta recebe 25 créditos sem plano; quando o saldo acabar, você pode comprar créditos, assinar um plano ou vincular uma key."}</p>
        <div><span><Check size={14}/> 25 créditos no primeiro login</span><span><Check size={14}/> Todas as ferramentas liberadas no FREE</span><span><Check size={14}/> +10 créditos por convite válido</span></div>
      </div>
      <div className="v7-key-panel v73-auth-panel">
        {unavailable ? <>
          <div className="v7-key-icon"><LockKeyhole size={24}/></div><span>CONFIGURAÇÃO</span><h3>Login temporariamente indisponível</h3><p>{!clerkConfigured ? "Adicione as chaves do Clerk na Vercel para ativar o login Google." : "O banco/sistema de licenças ainda precisa ser configurado."}</p>
        </> : !clerkSignedIn ? <>
          <div className="v7-key-icon"><ShieldCheck size={24}/></div><span>CLERK AUTH</span><h3>{t("signInAtlas")}</h3><p>{t("signInText")}</p><ClerkGoogleSignIn enabled={clerkConfigured}/><small className="v73-auth-note">{t("freeStart")}</small>
        </> : needsKey ? <>
          <div className="v73-auth-account"><span><ShieldCheck size={14}/> Google conectado</span><ClerkAccountButton enabled={clerkConfigured}/></div>
          <div className="v7-key-icon"><KeyRound size={24}/></div><span>{t("connectLicense")}</span><h3>{t("enterKey")}</h3><p>{t("keyWarning")}</p>
          <form onSubmit={submit}><label htmlFor="access-key">{t("keyLabel")}</label><div><KeyRound size={17}/><input id="access-key" autoComplete="off" spellCheck={false} placeholder="ATL-XXXXX-XXXXX-XXXXX-XXXXX" value={accessKey} onChange={event => setAccessKey(event.target.value.toUpperCase())} maxLength={27}/></div>{error && <aside>{error}</aside>}<button type="submit" className="cursor-target" disabled={loading || accessKey.length < 20}>{loading ? <LoaderCircle className="spin" size={17}/> : <KeyRound size={17}/>} {loading ? t("linking") : t("linkAndOpen")}<ArrowRight size={16}/></button></form>
        </> : null}
      </div>
    </section>

    <footer className="v7-landing-footer"><BrandMark/><span>ATLAS FiveM Creator System</span><small>Clerk · RSC7 · FiveM · Export Credits</small></footer>
  </main>;
}
