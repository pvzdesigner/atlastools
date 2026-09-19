import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const ignored = new Set(["node_modules", ".next", ".git", ".vercel"]);
const allowedEnvFiles = new Set([".env.example", ".env.local.example"]);
const runtimeEnvFiles = new Set([".env", ".env.local", ".env.development.local", ".env.test.local", ".env.production.local"]);
const gitignore = fs.existsSync(path.join(root, ".gitignore")) ? fs.readFileSync(path.join(root, ".gitignore"), "utf8") : "";
const runtimeEnvFilesAreIgnored = /(?:^|\r?\n)\.env\*(?:\r?\n|$)/.test(gitignore);
const findings = [];
const patterns = [
  [/\bsk_(?:live|test)_[A-Za-z0-9_-]{16,}\b/g, "Clerk/Stripe secret-looking key"],
  [/\bhf_[A-Za-z0-9]{20,}\b/g, "Hugging Face token"],
  [/postgres(?:ql)?:\/\/[^\s:@]+:[^\s@]+@[^\s]+/gi, "database URL with credentials"],
  [/\b(?:DISCORD_BOT_TOKEN|CLERK_SECRET_KEY|ATLAS_BOT_API_SECRET)\s*=\s*[^\s#][^\n]{12,}/g, "secret assignment"],
];

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ignored.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    const rel = path.relative(root, full).replaceAll("\\", "/");
    if (entry.isDirectory()) { walk(full); continue; }
    // Local runtime env files are deliberately outside version control. Scanning
    // their contents would both mislabel them as committed and print secret metadata.
    if (runtimeEnvFilesAreIgnored && runtimeEnvFiles.has(entry.name)) continue;
    if (entry.name.startsWith(".env") && !allowedEnvFiles.has(entry.name)) findings.push(`${rel}: env file must not be committed`);
    if (!/\.(?:ts|tsx|js|mjs|cjs|json|md|txt|example)$/.test(entry.name) && !entry.name.startsWith(".env")) continue;
    const text = fs.readFileSync(full, "utf8");
    for (const [regex, label] of patterns) {
      regex.lastIndex = 0;
      if (regex.test(text) && !allowedEnvFiles.has(entry.name)) findings.push(`${rel}: ${label}`);
    }
  }
}

walk(root);
if (findings.length) {
  console.error("ATLAS security scan failed:\n" + findings.map(x => ` - ${x}`).join("\n"));
  process.exit(1);
}
console.log("ATLAS security scan: no committed secrets detected.");
