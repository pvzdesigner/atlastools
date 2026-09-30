import fs from "node:fs";

const app = fs.readFileSync("components/atlas-app.tsx", "utf8");
const gate = fs.readFileSync("components/access-gate.tsx", "utf8");
const signIn = fs.readFileSync("app/sign-in/[[...sign-in]]/page.tsx", "utf8");

const checks = [
  [app.includes('if (!clerkConfigured)'), "Clerk ausente é tratado separadamente"],
  [app.includes('if (!userId) return <AccessGate clerkConfigured clerkSignedIn={false} />'), "Visitante com Clerk configurado recebe login ativo"],
  [app.includes('if (!accessConfigured)'), "Configuração de licença só é checada após autenticação"],
  [app.includes('clerkSignedIn unavailableReason="access-config"'), "Usuário autenticado não perde estado quando licença não está configurada"],
  [gate.includes('<ClerkGoogleSignIn enabled={clerkConfigured}'), "Botão Google não depende do banco/licença"],
  [!gate.includes('enabled={clerkConfigured && !unavailable}'), "Flag unavailable não desativa mais o Clerk"],
  [signIn.includes('const clerkConfigured = isClerkConfigured()'), "Rota /sign-in valida configuração do Clerk"],
];

let failed = 0;
for (const [ok, label] of checks) {
  console.log(`${ok ? "PASS" : "FAIL"} ${label}`);
  if (!ok) failed++;
}
if (failed) process.exit(1);
console.log(`Login/Clerk regression OK: ${checks.length}/${checks.length}`);
