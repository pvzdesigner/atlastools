import type { ParsedMesh, ParsedTexture } from "@/lib/rage/types";
import type { PedBone, PedMetadata, PedOptimizationAnalysis, PedResourceDetection, PedValidationIssue, PedValidationResult } from "./types";

function issue(category: PedValidationIssue["category"], severity: PedValidationIssue["severity"], id: string, title: string, detail: string, fix?: PedValidationIssue["fix"]): PedValidationIssue {
  return { category, severity, id, title, detail, fix };
}

export function validatePed(input: { detection: PedResourceDetection; metadata: PedMetadata | null; meshes: ParsedMesh[]; textures: ParsedTexture[]; bones: PedBone[]; optimization: PedOptimizationAnalysis }): PedValidationResult {
  const { detection, metadata, meshes, textures, bones, optimization } = input;
  const issues: PedValidationIssue[] = [];
  for (const kind of ["ydd", "ytd", "yft", "ymt", "peds.meta"] as const) {
    if (!detection.files[kind]) issues.push(issue("files", kind === "ydd" || kind === "peds.meta" ? "critical" : kind === "yft" ? "major" : "warning", `missing-${kind}`, `${kind} ausente`, `O resource não contém ${kind}.`));
  }
  if (detection.conflicts.length) detection.conflicts.forEach((detail, index) => issues.push(issue("files", "major", `conflict-${index}`, "Arquivos conflitantes", detail)));
  detection.warnings.forEach((detail, index) => issues.push(issue("drawable", /index buffer|vertex|stride|parser/i.test(detail) ? "major" : "warning", `parser-warning-${index}`, "Diagnóstico do parser", detail)));
  if (detection.manifest === "legacy") issues.push(issue("resource", "warning", "legacy-manifest", "Manifest legado", "__resource.lua foi detectado. O RageCore pode gerar fxmanifest.lua sem apagar o original.", "upgrade-manifest"));
  if (detection.manifest === "missing") issues.push(issue("resource", "major", "missing-manifest", "Manifest ausente", "Nenhum fxmanifest.lua ou __resource.lua foi encontrado.", "upgrade-manifest"));
  if (!meshes.length) issues.push(issue("drawable", "major", "no-meshes", "Geometria não carregada", "YDD/YFT foram encontrados, mas o parser não recuperou meshes para preview."));
  const drawableNames = [...new Set(meshes.map((mesh) => mesh.drawableName))];
  if (drawableNames.length > 1) issues.push(issue("drawable", "warning", "multiple-drawables", "Múltiplos Drawables independentes", `${drawableNames.length} Drawables foram recuperados. O RageCore mantém cada Drawable isolado por padrão em vez de compor alternativas sem prova do YMT.`));
  if (meshes.some((mesh) => mesh.positions.length % 3 !== 0 || mesh.indices.length % 3 !== 0)) issues.push(issue("drawable", "critical", "invalid-geometry", "Geometria inconsistente", "Uma ou mais meshes possuem buffers com cardinalidade inválida."));
  for (const mesh of meshes) {
    const vertexCount = mesh.positions.length / 3;
    if (mesh.indices.some((index) => index >= vertexCount)) issues.push(issue("drawable", "critical", `index-range-${mesh.id}`, "Index buffer fora do limite", `${mesh.name} referencia vértice fora de 0..${Math.max(0, vertexCount - 1)}.`));
    if (mesh.vertexLayout && mesh.vertexLayout.calculatedStride > mesh.vertexLayout.stride) issues.push(issue("drawable", "critical", `stride-${mesh.id}`, "Vertex declaration incompatível", `${mesh.name}: declaration ${mesh.vertexLayout.calculatedStride} bytes > stride ${mesh.vertexLayout.stride}.`));
    if (mesh.skinned) {
      if (!mesh.skeleton?.bones.length || !mesh.blendWeights || !mesh.blendIndices) {
        issues.push(issue("weights", "major", `missing-skin-${mesh.id}`, "Skinning incompleto", `${mesh.name} está marcada como skinned, mas skeleton/weights/indices não foram recuperados integralmente.`));
        continue;
      }
      if (mesh.blendWeights.length !== vertexCount * 4 || mesh.blendIndices.length !== vertexCount * 4) {
        issues.push(issue("weights", "critical", `skin-cardinality-${mesh.id}`, "Buffers de skinning inválidos", `${mesh.name} não possui exatamente quatro weights/indices por vértice.`));
        continue;
      }
      let badWeights = 0;
      let badBoneRefs = 0;
      for (let vertex = 0; vertex < vertexCount; vertex += 1) {
        let sum = 0;
        for (let component = 0; component < 4; component += 1) {
          const weight = mesh.blendWeights[vertex * 4 + component];
          const boneIndex = mesh.blendIndices[vertex * 4 + component];
          if (!Number.isFinite(weight) || weight < 0) badWeights += 1;
          if (weight > 1e-6 && boneIndex >= mesh.skeleton.bones.length) badBoneRefs += 1;
          sum += Number.isFinite(weight) ? weight : 0;
        }
        if (Math.abs(sum - 1) > 0.02) badWeights += 1;
      }
      if (badWeights) issues.push(issue("weights", "major", `weights-${mesh.id}`, "Weights suspeitos", `${mesh.name}: ${badWeights} inconsistência(s) de peso detectadas.`));
      if (badBoneRefs) issues.push(issue("skeleton", "critical", `bone-ref-${mesh.id}`, "Bone reference inválida", `${mesh.name}: ${badBoneRefs} referência(s) ultrapassam o skeleton de ${mesh.skeleton.bones.length} bones.`));
    }
  }
  const refs = new Set(meshes.flatMap((mesh) => [mesh.textureName, ...(mesh.textureNames || [])]).filter(Boolean).map((name) => name!.toLowerCase()));
  for (const ref of refs) if (!textures.some((texture) => texture.name.toLowerCase() === ref)) issues.push(issue("textures", "warning", `missing-texture-${ref}`, "Texture reference ausente", `${ref} é referenciada por uma mesh, mas não foi encontrada no YTD carregado.`));
  optimization.unusedTextureNames.slice(0, 20).forEach((name) => issues.push(issue("textures", "info", `unused-${name}`, "Textura possivelmente não utilizada", `${name} não apareceu nas referências de material recuperadas pelo parser.`)));
  optimization.oversizedTextures.forEach((item) => issues.push(issue("performance", "warning", `oversized-${item.name}`, "Textura muito grande", `${item.name}: ${item.width}×${item.height}. Revise antes de reduzir para não perder qualidade.`)));
  if (detection.files.yft && !bones.length) issues.push(issue("skeleton", "warning", "skeleton-names-unavailable", "Skeleton parcialmente indisponível", "O resource possui YFT, mas nenhum Skeleton confiável foi recuperado do Drawable/YFT. O arquivo original será preservado."));
  if (bones.length && bones.every((bone) => bone.source === "yft-string-table")) issues.push(issue("skeleton", "info", "skeleton-string-fallback", "Skeleton em modo fallback", "Somente nomes da string table do YFT foram recuperados; hierarchy/transforms não são inventados."));
  if (!metadata) issues.push(issue("metadata", "major", "metadata-unparsed", "peds.meta não analisado", "Metadata não pôde ser carregada."));
  else {
    metadata.parseWarnings.forEach((detail, index) => issues.push(issue("metadata", detail.startsWith("XML inválido:") ? "critical" : "warning", `metadata-warning-${index}`, detail.startsWith("XML inválido:") ? "XML de metadata inválido" : "Metadata incompleta", detail)));
    if (metadata.modelName && detection.modelName && metadata.modelName.toLowerCase() !== detection.modelName.toLowerCase()) issues.push(issue("metadata", "warning", "model-name-mismatch", "Nome do modelo divergente", `peds.meta usa ${metadata.modelName}, enquanto os arquivos principais parecem usar ${detection.modelName}.`, "resource-name"));
  }
  const weights = { critical: 20, major: 10, warning: 2, info: 0 } as const;
  const score = Math.max(0, 100 - issues.reduce((sum, item) => sum + weights[item.severity], 0));
  const counts = { critical: 0, major: 0, warning: 0, info: 0 };
  issues.forEach((item) => { counts[item.severity] += 1; });
  return { score, issues, counts, blocked: counts.critical > 0 };
}
