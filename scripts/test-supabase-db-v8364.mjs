import fs from 'node:fs';
const db = fs.readFileSync(new URL('../lib/auth/database.ts', import.meta.url), 'utf8');
const bot = fs.readFileSync(new URL('../app/api/bot/access/route.ts', import.meta.url), 'utf8');
const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const checks = [
  ['version', pkg.version === '8.36.4'],
  ['placeholder guard', db.includes('ATLAS_DB_PASSWORD_PLACEHOLDER')],
  ['direct ipv6 guard', db.includes('ATLAS_SUPABASE_DIRECT_IPV6')],
  ['pooler user guard', db.includes('ATLAS_SUPABASE_POOLER_USER')],
  ['pooler port guard', db.includes('ATLAS_SUPABASE_POOLER_PORT')],
  ['prepare false', db.includes('prepare: false')],
  ['db summary', db.includes('getDatabaseConnectionSummary')],
  ['auth classifier', bot.includes('DB_AUTH')],
  ['dns classifier', bot.includes('DB_DNS')],
  ['timeout classifier', bot.includes('DB_TIMEOUT')],
  ['build marker', bot.includes('v8.36.4')],
  ['diagnose action', bot.includes('"diagnose"')],
];
for (const [name, ok] of checks) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
  if (!ok) process.exitCode = 1;
}
