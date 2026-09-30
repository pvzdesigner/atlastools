import fs from "node:fs";

const app = fs.readFileSync("components/atlas-app.tsx", "utf8");
const hub = fs.readFileSync("components/hub-pages.tsx", "utf8");

const checks = [
  ["signed-out still uses landing", app.includes('if (!userId) return <AccessGate clerkConfigured clerkSignedIn={false} />;')],
  ["missing credit backend opens FREE workspace", /if \(!accessConfigured\)[\s\S]*return <AtlasWorkspace[\s\S]*accessUser=\{freeWorkspaceUser\}/.test(app)],
  ["runtime database failure opens FREE workspace", /catch \(error\) \{[\s\S]*access backend error; using FREE workspace fallback[\s\S]*return <AtlasWorkspace[\s\S]*accessUser=\{freeWorkspaceUser\}/.test(app)],
  ["fallback has zero server-backed credits", app.includes('creditsBalance: 0') && app.includes('planTier: "free"')],
  ["fallback does not fake a key", app.includes('keyHint: "FREE"')],
  ["key/credit backend remains server-side", app.includes('isAccessConfigured()') && app.includes('getActiveAccessByClerkUserId(userId)')],
  ["FREE menu shows actual balance", hub.includes('`${Math.max(0, user.creditsBalance)} cr disponíveis · sem plano`')],
  ["old access-config landing trap removed", !app.includes('unavailableReason="access-config"')],
  ["old access-runtime landing trap removed", !app.includes('unavailableReason="access-runtime"')],
];

let failed = 0;
for (const [name, ok] of checks) {
  console.log(`${ok ? "PASS" : "FAIL"} - ${name}`);
  if (!ok) failed++;
}
if (failed) process.exit(1);
console.log(`Workspace login regression: ${checks.length}/${checks.length} PASS`);
