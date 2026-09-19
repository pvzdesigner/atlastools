import { detectPedResource } from "../lib/ped-studio/resource-detector";
import { parsePedsMeta, setPedsMetaField } from "../lib/ped-studio/metadata";
import { analyzePedOptimization } from "../lib/ped-studio/optimizer";
import { validatePed } from "../lib/ped-studio/validator";
import type { PedSourceFile } from "../lib/ped-studio/types";

function assert(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
function file(path: string, text = "x"): PedSourceFile {
  const bytes = new TextEncoder().encode(text);
  const name = path.split("/").at(-1)!;
  const lower = name.toLowerCase();
  const kind = lower === "peds.meta" ? "peds.meta" : lower === "__resource.lua" ? "__resource.lua" : lower === "fxmanifest.lua" ? "fxmanifest.lua" : lower.endsWith(".ydd") ? "ydd" : lower.endsWith(".ytd") ? "ytd" : lower.endsWith(".yft") ? "yft" : lower.endsWith(".ymt") ? "ymt" : "other";
  return { id: path, path, name, kind, size: bytes.length, bytes };
}

const xml = `<?xml version="1.0"?><CPedModelInfo__InitDataList><InitDatas><Item><Name>ped_test</Name><Pedtype>CIVMALE</Pedtype><MovementClipSet>move_m@generic</MovementClipSet><PedCapsuleName>STANDARD_MALE</PedCapsuleName></Item></InitDatas></CPedModelInfo__InitDataList>`;
const entries = [file("ped_test/stream/ped_test.ydd"), file("ped_test/stream/ped_test.ytd"), file("ped_test/stream/ped_test.yft"), file("ped_test/stream/ped_test.ymt"), file("ped_test/peds.meta", xml), file("ped_test/__resource.lua", "resource_manifest_version 'x'")];
const detection = detectPedResource(entries);
assert(detection.modelName === "ped_test", "modelName detection failed");
assert(detection.manifest === "legacy", "legacy manifest detection failed");
assert(Boolean(detection.files.ydd && detection.files.ytd && detection.files.yft && detection.files.ymt && detection.files["peds.meta"]), "ped files not paired");
const metadata = parsePedsMeta(xml);
assert(metadata.profile === "male", "metadata profile should come from metadata, not appearance");
assert(metadata.modelName === "ped_test", "peds.meta Name missing");
const edited = setPedsMetaField(xml, "Pedtype", "CIVFEMALE");
assert(parsePedsMeta(edited).fields.Pedtype === "CIVFEMALE", "peds.meta round-trip edit failed");
const optimization = analyzePedOptimization(entries.reduce((sum, item) => sum + item.size, 0), [], []);
const validation = validatePed({ detection, metadata, meshes: [], textures: [], bones: [], optimization });
assert(validation.score < 100, "validator must flag missing parsed geometry in synthetic fixture");
assert(validation.issues.some((item) => item.id === "legacy-manifest"), "legacy manifest warning missing");
console.log("PED STUDIO CORE PASS", { model: detection.modelName, profile: metadata.profile, score: validation.score, issues: validation.issues.length });

// Texture binding regression: sampler references must stay attached to the
// material/mesh and normal/specular may never silently become diffuse.
import { buildPedTextureBindings, pedTextureSlotsForMesh } from "../lib/ped-studio/texture-binding";
import type { ParsedMesh, ParsedTexture } from "../lib/rage/types";
const syntheticMesh: ParsedMesh = {
  id: "ped:head:0", name: "Head", drawableName: "ped_drawable", lod: 0,
  materialIndex: 0, materialName: "head_material", textureName: "head_diff",
  textureNames: ["head_diff", "head_normal", "head_spec"],
  textureReferences: [
    { name: "head_diff", samplerType: 0, parameterIndex: 0, parameterName: "DiffuseSampler", slot: "diffuse" },
    { name: "head_normal", samplerType: 4, parameterIndex: 3, parameterName: "BumpSampler", slot: "normal" },
    { name: "head_spec", samplerType: 5, parameterIndex: 4, parameterName: "SpecSampler", slot: "specular" },
  ],
  positions: new Float32Array([0,0,0, 1,0,0, 0,1,0]),
  uvs: new Float32Array([0,0, 1,0, 0,1]),
  indices: new Uint32Array([0,1,2]),
};
const syntheticTextures: ParsedTexture[] = ["head_diff", "head_normal", "head_spec"].map((name) => ({
  name, width: 4, height: 4, stride: 16, format: 21, formatName: "RGBA8", mipLevels: 1, data: new Uint8Array(64), sourceFileName: "ped.ytd",
}));
const slots = pedTextureSlotsForMesh(syntheticMesh, syntheticTextures);
assert(slots.diffuse?.name === "head_diff", "diffuse binding lost");
assert(slots.normal?.name === "head_normal", "normal binding lost");
assert(slots.specular?.name === "head_spec", "specular binding lost");
const bindings = buildPedTextureBindings([syntheticMesh], syntheticTextures);
assert(bindings.get("head_diff")?.references[0]?.slot === "diffuse", "diffuse usage graph failed");
assert(bindings.get("head_normal")?.references[0]?.slot === "normal", "normal usage graph failed");
assert(bindings.get("head_spec")?.references[0]?.slot === "specular", "specular usage graph failed");
assert(bindings.get("head_diff")?.references[0]?.shaderParameter === "DiffuseSampler", "real shader parameter identity was replaced by sampler index");
console.log("PED TEXTURE BINDING PASS", { diffuse: slots.diffuse?.name, normal: slots.normal?.name, specular: slots.specular?.name });

// One-source-of-truth regression: when YDD and YFT both expose geometry, Ped Studio
// must not flatten both into the viewport/binding/UV project graph.
import { createPedProject } from "../lib/ped-studio/project";
import { pedBonesFromParsedSkeleton } from "../lib/ped-studio/skeleton";
import type { ParsedAsset, ParsedSkeleton } from "../lib/rage/types";
const parsedSkeleton: ParsedSkeleton = {
  id: "ped:skeleton:test",
  sourceOffset: 0x100,
  parentIndices: new Uint16Array([0xffff, 0]),
  bones: [
    { index: 0, id: 0, name: "SKEL_ROOT", parentIndex: -1, rotation: [0,0,0,1], translation: [0,0,0], scale: [1,1,1], sourceOffset: 0x200 },
    { index: 1, id: 11816, name: "SKEL_Pelvis", parentIndex: 0, rotation: [0,0,0,1], translation: [0,0,0], scale: [1,1,1], sourceOffset: 0x250 },
  ],
};
const skinMesh: ParsedMesh = {
  ...syntheticMesh,
  id: "ydd:mesh",
  skeleton: parsedSkeleton,
  skinned: true,
  blendWeights: new Float32Array([1,0,0,0, 1,0,0,0, 1,0,0,0]),
  blendIndices: new Uint16Array([0,0,0,0, 1,0,0,0, 1,0,0,0]),
};
const yftDuplicate: ParsedMesh = { ...syntheticMesh, id: "yft:duplicate", drawableName: "frag_drawable" };
const yddAsset: ParsedAsset = { fileName: "ped_test.ydd", kind: "ydd", resourceVersion: 0xa5, cpuBytes: 1, gpuBytes: 1, drawables: [{ name: "ped_test", meshes: [skinMesh], materials: [], skeleton: parsedSkeleton }], textures: [], warnings: [] };
const yftAsset: ParsedAsset = { fileName: "ped_test.yft", kind: "yft", resourceVersion: 0xa5, cpuBytes: 1, gpuBytes: 1, drawables: [{ name: "ped_test", meshes: [yftDuplicate], materials: [] }], textures: [], warnings: [] };
const ytdAsset: ParsedAsset = { fileName: "ped_test.ytd", kind: "ytd", resourceVersion: 0xa5, cpuBytes: 1, gpuBytes: 1, drawables: [], textures: syntheticTextures, warnings: [] };
const nativeBones = pedBonesFromParsedSkeleton(parsedSkeleton);
assert(nativeBones.length === 2 && nativeBones[1].parentId === nativeBones[0].id, "native skeleton hierarchy conversion failed");
const project = createPedProject({ detection, metadata, assets: [yddAsset, yftAsset, ytdAsset], bones: nativeBones });
assert(project.meshes.length === 1 && project.meshes[0].id === "ydd:mesh", "YDD/YFT duplicate geometry leaked into authoritative PedProject");
assert(project.skeleton?.bones.length === 2, "authoritative drawable skeleton was lost");
console.log("PED SOURCE OF TRUTH PASS", { meshes: project.meshes.length, source: project.meshes[0].id, bones: project.bones.length });
