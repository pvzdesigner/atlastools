// Copia o 7zz.wasm do pacote 7z-wasm para /public, para abrir RAR/7Z no navegador.
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const source = join(root, "node_modules/7z-wasm/7zz.wasm");
const target = join(root, "public/7zz.wasm");
if (!existsSync(source)) {
  console.error("7z-wasm/7zz.wasm não encontrado. Rode npm install.");
  process.exit(1);
}
mkdirSync(dirname(target), { recursive: true });
copyFileSync(source, target);
console.log(`7z wasm: ${target}`);
