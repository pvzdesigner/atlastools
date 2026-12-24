import { SignIn } from "@clerk/nextjs";
import { BrandMark } from "@/components/brand-mark";
import { ragecoreClerkAppearance } from "@/lib/clerk-appearance";
import { isClerkConfigured } from "@/lib/clerk";

export const dynamic = "force-dynamic";

export default function AtlasSignInPage() {
  const clerkConfigured = isClerkConfigured();
  return (
    <main className="atlas-clerk-auth-page">
      <div className="atlas-clerk-auth-grid" aria-hidden />
      <section className="atlas-clerk-auth-shell">
        <div className="atlas-clerk-auth-brand">
          <BrandMark />
          <span>CONTA RAGECORE</span>
          <h1>Entre com sua conta Google</h1>
          <p>O Google identifica sua conta. A key RageCore continua controlando plano, validade, módulos e créditos.</p>
          <a href="/">← Voltar para o RageCore</a>
        </div>
        <div className="atlas-clerk-auth-card">
          {clerkConfigured ? (
            <SignIn
              routing="path"
              path="/sign-in"
              oauthFlow="redirect"
              withSignUp
              fallbackRedirectUrl="/"
              signUpFallbackRedirectUrl="/"
              appearance={ragecoreClerkAppearance}
            />
          ) : (
            <div className="atlas-clerk-config-warning">
              <strong>Clerk não configurado</strong>
              <p>Adicione NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY e CLERK_SECRET_KEY nas Environment Variables da Vercel e faça um novo deploy.</p>
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
