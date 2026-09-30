import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const db = read('lib/auth/database.ts');
const keys = read('lib/auth/keys.ts');
const login = read('app/api/auth/login/route.ts');
const bot = read('app/api/bot/access/route.ts');
const session = read('app/api/auth/session/route.ts');

const checks = [
  ['schema de keys isolado', db.includes('export function ensureKeySchema()')],
  ['produção faz preflight sem DDL quando schema já existe', db.includes('await verifyKeySchema(sql)') && db.includes('if (!isMissingSchemaError(error)) throw error')],
  ['/gerarkey usa schema mínimo', /export async function issueAccessKey[\s\S]*?await ensureKeySchema\(\)/.test(db)],
  ['vínculo usa schema mínimo', /export async function bindAccessKeyToClerk[\s\S]*?await ensureKeySchema\(\)/.test(db)],
  ['rate limit de login usa schema mínimo', /export async function registerLoginAttempt[\s\S]*?await ensureKeySchema\(\)/.test(db)],
  ['auditoria não invalida key já criada', db.includes('ATLAS credit transaction audit failed after key issue')],
  ['cookie legado não invalida vínculo Clerk', login.includes('ATLAS legacy access cookie failed')],
  ['pós-vínculo usa allSettled', login.includes('Promise.allSettled(cleanupTasks)')],
  ['erro do bot tem diagnóstico', bot.includes('botAccessFailure') && bot.includes('DB_SCHEMA')],
  ['aceita DATABASE_URL/POSTGRES_URL', keys.includes('process.env.POSTGRES_URL') && db.includes('configuredDatabaseUrl')],
  ['normaliza hífens Unicode/clipboard', keys.includes('[‐‑‒–—−]') && keys.includes('u200B')],
  ['referral não derruba sessão', session.includes('ATLAS referral wallet unavailable during session')],
];

let failed = 0;
for (const [name, ok] of checks) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
  if (!ok) failed++;
}
console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
if (failed) process.exit(1);
