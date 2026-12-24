// Regrava os arquivos binários da marca (PNG/ICO) a partir de texto base64 antes do build.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const assets = [
  ["brand-assets/ragecore-logo.png.b64", ["public/ragecore-logo.png", "public/atlas-logo.png"]],
  ["brand-assets/favicon.ico.b64", ["public/favicon.ico"]],
];

for (const [source, targets] of assets) {
  const bytes = Buffer.from(readFileSync(join(root, source), "utf8"), "base64");
  for (const target of targets) {
    mkdirSync(dirname(join(root, target)), { recursive: true });
    writeFileSync(join(root, target), bytes);
    console.log(`brand asset: ${target} (${bytes.length} bytes)`);
  }
}
