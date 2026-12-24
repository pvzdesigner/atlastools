"use client";

import { useState, type FormEvent } from "react";
import { ArrowRight, Check, Coins, KeyRound, LoaderCircle, LockKeyhole, ShieldCheck } from "lucide-react";
import { ATLAS_CHECKOUT_URLS, ATLAS_CREDIT_PACKS, ATLAS_PLAN_TIERS, ATLAS_PUBLIC_PLANS } from "@/lib/plans";
import { BrandMark } from "./brand-mark";
import { ClerkAccountButton, ClerkGoogleSignIn } from "./clerk-auth-controls";
import { LanguageSwitcher, useAtlasLanguage } from "./language-provider";
import { StudioCar } from "./studio-car";
import { ArmorShowcase, HandlingSliders, SirenPattern } from "./landing-showcase";
import s from "./landing.module.css";

const catalogThumbs = [
  { src: "/clothing-catalog/thumbs/obj-016-jaqueta-m.png", name: "Jaqueta masculina", format: "OBJ" },
  { src: "/clothing-catalog/thumbs/obj-005-blusa-f.png", name: "Blusa feminina", format: "OBJ" },
  { src: "/clothing-catalog/thumbs/obj-009-calca-m-pvp-1.png", name: "Calça PVP", format: "OBJ" },
  { src: "/clothing-catalog/thumbs/ydd-002-jbib-098-u.png", name: "JBIB 098", format: "YDD" },
];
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

  return <main className={s.page}>
    <header className={s.header}>
      <a href="#product" className={s.brand}><BrandMark/></a>
      <nav aria-label="Principal">{navItems.map(item => <a key={item.href} href={item.href}>{item.label}</a>)}</nav>
      <div className={s.account}>
        <LanguageSwitcher compact/>
        {clerkSignedIn ? <ClerkAccountButton enabled={clerkConfigured}/> : <ClerkGoogleSignIn enabled={clerkConfigured} compact/>}
      </div>
    </header>

    <section className={s.hero} id="product">
      <div className={s.heroStage}><StudioCar hero label="Sedã em argila cinza estacionado em um estúdio 3D"/></div>
      <div className={s.heroCopy}>
        <h1>{t("landingHeadline")}</h1>
        <p>{t("landingText")}</p>
        <div className={s.actions}>
          <a href="#tools" className={s.primary}>Explorar ferramentas <ArrowRight size={16}/></a>
          {clerkSignedIn
            ? <a href="#access" className={s.secondary}><KeyRound size={15}/> {t("linkKey")}</a>
            : <span className={s.google}><ClerkGoogleSignIn enabled={clerkConfigured}/></span>}
        </div>
      </div>
      <ul className={s.formats} aria-label="Formatos compatíveis">{["YFT", "YTD", "YDD", "OBJ", "RPF", "META"].map(format => <li key={format}>.{format.toLowerCase()}</li>)}</ul>
    </section>

    <section className={s.section} id="tools">
      <header className={s.heading}>
        <h2>Clicou no vidro, ele fica azul. Escolheu o nível, está blindado.</h2>
        <p>O RageCore Shield marca cada vidro direto no carro. Teste aqui: é a mesma lógica do editor.</p>
      </header>
      <ArmorShowcase/>
    </section>

    <section className={s.section}>
      <header className={s.heading}>
        <h2>A malha de um lado, o UV do outro.</h2>
        <p>Abra um OBJ, YDD ou YFT e pinte a textura sobre o UV Map extraído do próprio arquivo.</p>
      </header>
      <div className={s.uv}>
        <figure><img src="/demo/mesh-blusa-m.svg" alt="Malha 3D de uma camiseta do catálogo RageCore" loading="lazy"/><figcaption><b>Malha</b><span>obj-006-blusa-m.obj</span></figcaption></figure>
        <figure><img src="/demo/uv-blusa-m.svg" alt="UV Map extraído da mesma camiseta" loading="lazy"/><figcaption><b>UV Map</b><span>1.414 faces</span></figcaption></figure>
      </div>
    </section>

    <section className={s.section}>
      <header className={s.heading}>
        <h2>O resto do trabalho também cabe aqui.</h2>
        <p>Veículos, roupas, tatuagens e armas no mesmo workspace, cada um com seu editor.</p>
      </header>
      <div className={s.bento}>
        <article className={s.tattoo}>
          <div className={s.cardCopy}><h3>Tattoo Creator</h3><p>Solte o PNG no corpo 3D, ajuste a posição e exporte o pack para FiveM.</p></div>
          <div className={s.body}><img src="/demo/mesh-body.svg" alt="Corpo masculino em 3D usado no Tattoo Creator" loading="lazy"/></div>
        </article>
        <article className={s.clothing}>
          <div className={s.cardCopy}><h3>Clothing Studio</h3><p>Ache a peça pela imagem no catálogo de OBJ e YDD e monte seu pack.</p></div>
          <div className={s.thumbs}>{catalogThumbs.map(item => <figure key={item.src}><img src={item.src} alt={item.name} loading="lazy"/><figcaption>{item.name}<span>{item.format}</span></figcaption></figure>)}</div>
        </article>
        <article>
          <div className={s.cardCopy}><h3>Handling Lab</h3><p>Ajuste o handling.meta e compare com outro veículo.</p></div>
          <HandlingSliders/>
        </article>
        <article>
          <div className={s.cardCopy}><h3>Siren Studio</h3><p>Desenhe o padrão de luz em 32 etapas e gere o carcols.meta.</p></div>
          <SirenPattern/>
        </article>
      </div>
      <dl className={s.more}>
        <div><dt>Vehicle 3D Studio</dt><dd>Clique em uma peça ou logo do veículo para remover.</dd></div>
        <div><dt>Pack Builder</dt><dd>Junte vários carros em um resource organizado.</dd></div>
        <div><dt>Texture e Weapon 3D</dt><dd>Troque texturas vendo o resultado no modelo.</dd></div>
        <div><dt>Conversores</dt><dd>Transforme DLC e RPF em resource para FiveM.</dd></div>
      </dl>
    </section>

    <section className={s.section}>
      <div className={s.desktop}>
        <div>
          <h2>No navegador ou no Windows.</h2>
          <p>O RageCore também roda como programa no PC. Sua key chega pelo Discord e libera plano e créditos na sua conta.</p>
          <div className={s.actions}>
            <a href={discordUrl} target="_blank" rel="noreferrer" className={s.primary}>Abrir o Discord <ArrowRight size={16}/></a>
            <a href="#access" className={s.secondary}><KeyRound size={15}/> Acessar minha conta</a>
          </div>
        </div>
        <div className={s.key}><span>RageCore-1.0.0.exe</span><code>RAGECORE-XXXX-XXXXX-XXXX</code><small>Formato da key de acesso</small></div>
      </div>
    </section>

    <section className={s.section} id="workflow">
      <header className={s.heading}><h2>Importe. Trabalhe. Exporte.</h2></header>
      <ol className={s.steps}>
        <li><h3>Importe o asset</h3><p>Envie os arquivos compatíveis ou o resource que você já usa.</p></li>
        <li><h3>Use a ferramenta certa</h3><p>Abra apenas o módulo necessário para aquele trabalho.</p></li>
        <li><h3>Exporte o resultado</h3><p>O original fica preservado. Você só gasta créditos ao exportar.</p></li>
      </ol>
    </section>

    <section className={s.section} id="plans">
      <header className={s.heading}><h2>{t("chooseBalance")}</h2><p>{t("plansExplain")}</p></header>
      <div className={s.plans}>
        {tiers.map(({ tier, name, description, options }) => <article key={tier} data-featured={tier === "pro" || undefined}>
          <h3>{name}{tier === "pro" ? <span>Mais escolhido</span> : null}</h3>
          <p>{description}</p>
          <div className={s.price}><b>R$ {money(options["30d"].price, locale)}</b><span>1 mês, {options["30d"].credits.toLocaleString(locale)} créditos</span></div>
          <a href={ATLAS_CHECKOUT_URLS[tier]} target="_blank" rel="noreferrer" className={tier === "pro" ? s.primary : s.secondary}>Assinar {tier.toUpperCase()} <ArrowRight size={15}/></a>
          <ul>{perks[tier].map(perk => <li key={perk}><Check size={14}/>{perk}</li>)}<li><Check size={14}/>{t("fullWorkspace")}</li></ul>
        </article>)}
      </div>

      <div className={s.note}><Coins size={18}/><p><strong>{t("exportEconomy")}</strong> {t("exportEconomyText")}</p></div>

      <div className={s.packHead}><h3>{t("nonExpiringPacks")}</h3><p>{t("packExplain")}</p></div>
      <div className={s.packs}>{packs.map(pack => <article key={pack.code}>
        <strong>{pack.credits.toLocaleString(locale)} <span>créditos</span></strong>
        <b>R$ {money(pack.price, locale)}</b>
        <a href={discordUrl} target="_blank" rel="noreferrer">{t("buyPack")} <ArrowRight size={14}/></a>
      </article>)}</div>
    </section>

    <section className={s.access} id="access">
      <div className={s.accessCopy}>
        <h2>{clerkSignedIn ? "Conta conectada.\nAgora vincule sua key." : "Entre com Google.\nComece pelo FREE."}</h2>
        <p>{clerkSignedIn ? "Sua conta Google já pode abrir o workspace. Vincular uma key adiciona seu plano e os créditos correspondentes." : "Crie sua conta, conheça as ferramentas e use créditos apenas quando for finalizar seus exports."}</p>
        <div><span><Check size={14}/> Conta FREE</span><span><Check size={14}/> Ferramentas disponíveis</span><span><Check size={14}/> Créditos por export</span></div>
      </div>
      <div className={s.auth}>
        {unavailable ? <>
          <div className={s.keyIcon}><LockKeyhole size={24}/></div>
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
          <div className={s.keyIcon}><ShieldCheck size={24}/></div><h3>{t("signInAtlas")}</h3><p>{t("signInText")}</p><ClerkGoogleSignIn enabled={clerkConfigured}/><small>{t("freeStart")}</small>
        </> : needsKey ? <>
          <div className={s.authAccount}><span><ShieldCheck size={14}/> Google conectado</span><ClerkAccountButton enabled={clerkConfigured}/></div>
          <div className={s.keyIcon}><KeyRound size={24}/></div><span>{t("connectLicense")}</span><h3>{t("enterKey")}</h3><p>{t("keyWarning")}</p>
          <form onSubmit={submit}><label htmlFor="access-key">{t("keyLabel")}</label><div><KeyRound size={17}/><input id="access-key" autoComplete="off" spellCheck={false} placeholder="RAGECORE-XXXX-XXXXX-XXXX" value={accessKey} onChange={event => setAccessKey(event.target.value.toUpperCase())} maxLength={27}/></div>{error && <aside>{error}</aside>}<button type="submit" disabled={loading || accessKey.length < 20}>{loading ? <LoaderCircle className="spin" size={17}/> : <KeyRound size={17}/>} {loading ? t("linking") : t("linkAndOpen")}<ArrowRight size={16}/></button></form>
        </> : null}
      </div>
    </section>

    <footer className={s.footer}><BrandMark/><nav aria-label="Rodapé">{navItems.map(item => <a key={item.href} href={item.href}>{item.label}</a>)}<a href={discordUrl} target="_blank" rel="noreferrer">Discord</a></nav></footer>
  </main>;
}
