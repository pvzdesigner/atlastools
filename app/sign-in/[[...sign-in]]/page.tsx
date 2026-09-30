import { SignIn } from "@clerk/nextjs";
import { BrandMark } from "@/components/brand-mark";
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
          <span>CONTA ATLAS</span>
          <h1>Entre com sua conta Google</h1>
          <p>O Google identifica sua conta. A key ATLAS continua controlando plano, validade, módulos e créditos.</p>
          <a href="/">← Voltar para o ATLAS</a>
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
              appearance={{
                variables: {
                  colorPrimary: "#ff7559",
                  colorBackground: "#0b0f12",
                  colorForeground: "#f5f7f8",
                  colorMutedForeground: "#98a2ad",
                  colorInput: "#11171c",
                  colorInputForeground: "#f5f7f8",
                  borderRadius: "12px",
                },
                elements: {
                  rootBox: "atlas-clerk-root",
                  cardBox: "atlas-clerk-box",
                  card: "atlas-clerk-card",
                  footer: "atlas-clerk-footer",
                },
              }}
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
