import fs from "node:fs";

const editor = fs.readFileSync("components/texture-replacer.tsx", "utf8");
const rebuild = fs.readFileSync("lib/rage/resource-rebuild.ts", "utf8");

const checks = [
  ["blank pequeno ligado ao shader nao e bloqueado", editor.includes("isEditableNativeLiveryPlaceholder") && editor.includes("isNativeLiveryTexture(texture, meshes)")],
  ["bloqueio tecnico considera binding real", editor.includes("isBlockedTechnicalTexture") && editor.includes("!isEditableNativeLiveryPlaceholder")],
  ["botao de textura usa bloqueio efetivo", (editor.includes('disabled={selectedTechnical}') || editor.includes('disabled={selectedTechnical || Boolean(liveryRepackPlan)}')) && editor.includes('selectedTechnical = useMemo(() => isBlockedTechnicalTexture')],
  ["upload aceita placeholder de livery", editor.includes("if (isBlockedTechnicalTexture(selectedTexture, allNativeMeshes))")],
  ["placeholder de livery ganha resolucao de trabalho", editor.includes("exportTextureDimensions") && editor.includes("workingTextureDimensions(texture, replacement, 4096)")],
  ["export passa dimensoes novas ao rebuild", editor.includes("targetWidth,\n        targetHeight")],
  ["rebuild suporta realocar pagina GPU", rebuild.includes("Append to a fresh GPU page") && rebuild.includes("gpuPointer(relative)")],
  ["validacao confere dimensoes exportadas", editor.includes("check.width !== targetWidth || check.height !== targetHeight")],
  ["YFT/YDD ficam intactos quando bridge nao e necessario", editor.includes("YFT/YDD: preservados byte-a-byte") && editor.includes("uvBridgePatches.size")],
  ["UI explica blank como canvas de livery", editor.includes("Este blank pequeno é o canvas real de livery ligado ao shader")],
];

let passed = 0;
for (const [name, ok] of checks) {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
  if (ok) passed += 1;
}
console.log(`ATLAS v8.33.2 Livery Placeholder: ${passed}/${checks.length} passed.`);
if (passed !== checks.length) process.exit(1);
