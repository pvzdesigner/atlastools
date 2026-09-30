import fs from "node:fs";

const db = fs.readFileSync(new URL("../lib/auth/database.ts", import.meta.url), "utf8");
const login = fs.readFileSync(new URL("../app/api/auth/login/route.ts", import.meta.url), "utf8");
const bot = fs.readFileSync(new URL("../app/api/bot/access/route.ts", import.meta.url), "utf8");

const checks = [];
function check(name, condition) {
  checks.push([name, Boolean(condition)]);
  if (!condition) process.exitCode = 1;
}

const verifyStart = db.indexOf("async function verifyKeySchema");
const verifyEnd = db.indexOf("async function migrateCoreKeyTable", verifyStart);
const verify = db.slice(verifyStart, verifyEnd);
const ensureStart = db.indexOf("export function ensureKeySchema");
const ensureEnd = db.indexOf("async function bestEffortSchema", ensureStart);
const keyEnsure = db.slice(ensureStart, ensureEnd);

check("verify de key usa atlas_access_keys", verify.includes("atlas_access_keys"));
check("verify de key não exige credit_transactions", !verify.includes("atlas_credit_transactions"));
check("verify de key não exige credit_wallets", !verify.includes("atlas_credit_wallets"));
check("verify de key não exige wallet_transactions", !verify.includes("atlas_wallet_transactions"));
check("verify de key não exige login_attempts", !verify.includes("atlas_login_attempts"));
check("ensureKeySchema usa migração core", keyEnsure.includes("migrateCoreKeyTable"));
check("wallet ausente não quebra emissão", /getCreditWalletBalance[\s\S]*isMissingSchemaError\(error\)[\s\S]*return 0/.test(db));
check("auditoria de crédito após issue continua best effort", /credit transaction audit failed after key issue/.test(db));
check("login mantém rate-limit best effort", /ATLAS login rate-limit unavailable/.test(login));
check("login não recomenda redeploy falso", !login.includes("Faça um redeploy e tente novamente"));
check("bot não recomenda redeploy falso", !bot.includes("Faça um redeploy para executar a migração automática"));
check("schema completo ainda cria tabelas auxiliares", /ensureAccessSchema[\s\S]*CREATE TABLE IF NOT EXISTS atlas_credit_transactions[\s\S]*CREATE TABLE IF NOT EXISTS atlas_login_attempts/.test(db));

for (const [name, ok] of checks) console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
console.log(`\n${checks.filter(([, ok]) => ok).length}/${checks.length} checks passed`);
