import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import JSZip from "jszip";
import nacl from "tweetnacl";
import { CLOTHING_CATALOG } from "../lib/clothing-catalog-data";
import { migrateClothingProject, normalizeClothingStudioModule } from "../lib/clothing-studio";
import { canonicalFromHtml, extractDownloadUrl, filenameFromHeaders, htmlMeta, isGta5ModsVehicleUrl, safeDownloadName } from "../lib/gta5mods/server";
import { canUseTool, creditCostForTool, creditsForPlan, priceForPlan } from "../lib/plans";
import { parseRageAsset } from "../lib/rage/parser";
import { buildObj } from "../lib/rage/export";
import { rebuildYtd } from "../lib/rage/resource-rebuild";
import { createDds, decodeTexture } from "../lib/rage/texture";
import { preferredTextureForMeshes } from "../lib/rage/texture-target";
import { validateRsc7Envelope } from "../lib/rsc7-export-validation";
import type { ParsedMesh, ParsedTexture } from "../lib/rage/types";
import { meshHasUsableUv, vehicleUvMessiness, wrapUvCoordinate } from "../lib/rage/uv";
import { classifyResourcePath, collectResourceEntries, makeFxmanifest, safeResourceName } from "../lib/resource/files";
import { hasHumanishClient, isSameOriginRequest, jsonBodySizeAllowed } from "../lib/security/request";
import { analyzeVehicleMeshes, boundsForMesh, normalizeVehicleWheels } from "../lib/vehicle/classifier";
import { choosePrimaryVehicleYft, primaryVehicleModelName } from "../lib/vehicle/primary-resource";
import { buildVehicleRuntimeLua, DEFAULT_RUNTIME_PROPERTIES } from "../lib/vehicle/config";
import { WINDOW_INDEX_BY_SLOT, type PerTireArmor, type WindowArmorEntry } from "../lib/vehicle/editor-types";
import { VehicleHistoryManager } from "../lib/vehicle/history";
import { buildWindowArmorClientLua, buildWindowArmorConfigLua, buildWindowArmorServerLua, collisionDamageHealthForWindowArmor, collisionLayerCountForWindowArmor, collisionMaterialForWindowArmor, hitsPerCollisionLayerForWindowArmor, fullTyreModelFlags, metaGlassLevelForPhysicalMaterials, metaGlassLevelForWindowArmor, nativeGlassGuardForWindowArmor, nativeWindowIndexForSlot, serializeWindowArmor, simulateTireArmorImpact, simulateWindowArmorImpact, validateWindowArmor } from "../lib/vehicle/window-armor";
import { POST as useCredits } from "../app/api/credits/use/route";
import { POST as discordInteractions } from "../app/api/discord/interactions/route";

const root = process.cwd();
let checks = 0;
const check = (condition: unknown, message: string) => { assert.ok(condition, message); checks += 1; };

function browserRequest(url: string, body: unknown, origin = "https://atlas.local") {
  const encoded = JSON.stringify(body);
  return new Request(url, {
    method: "POST",
    headers: {
      origin,
      host: "atlas.local",
      "user-agent": "ATLAS-Test/1.0",
      "content-type": "application/json",
      "content-length": String(Buffer.byteLength(encoded)),
    },
    body: encoded,
  });
}

function testPlans() {
  check(creditsForPlan("basic", "30d") === 240, "Créditos BASIC 30d divergentes.");
  check(priceForPlan("titan", "365d") === 249.9, "Preço TITAN anual divergente.");
  check(creditCostForTool("vehicle", "free") === 15, "Custo do Vehicle Editor divergente.");
  check(creditCostForTool("textureeditor", "free") === 10, "Custo do Texture Replacer divergente.");
  check(creditCostForTool("tattoo", "pro") === 0, "Tattoo deveria ser ilimitado no PRO.");
  check(canUseTool("free", "vehicle") && canUseTool("free", "xray"), "FREE deveria conseguir testar todos os módulos.");
}

function testProductRestructure() {
  check(normalizeClothingStudioModule("clothing-textures") === "catalog", "Alias antigo de Clothing Textures não foi retirado do editor de roupa.");
  check(normalizeClothingStudioModule("texture") === "catalog" && normalizeClothingStudioModule("ped") === "catalog", "Módulos antigos de textura/Ped ainda aparecem no Clothing Studio.");
  check(normalizeClothingStudioModule("ped-editor") === "catalog", "Alias antigo de Ped Editor não foi retirado do Clothing Studio.");
  check(normalizeClothingStudioModule("clothing-pack-builder") === "pack", "Alias do Pack Builder não migrou para Pack Builder.");
  const migrated = migrateClothingProject("pedstudio", { projectName: "Legacy ped" });
  check(migrated.kind === "clothing-studio", "Projeto legado não foi consolidado em clothing-studio.");
  check((migrated.payload as Record<string, unknown>).module === "catalog", "Projeto legado de Ped não caiu no módulo seguro do Clothing Studio.");
  check((migrated.payload as Record<string, unknown>).schemaVersion === 2, "Projeto migrado não recebeu o schema atual.");

  const vehicleEntries = [
    { path: "stream/chavosv6_hood6.yft", bytes: new Uint8Array(300_000) },
    { path: "stream/chavosv6_wing1.yft", bytes: new Uint8Array(500_000) },
    { path: "stream/pd_chavosv6.yft", bytes: new Uint8Array(1_200_000) },
    { path: "stream/pd_chavosv6_hi.yft", bytes: new Uint8Array(2_000_000) },
    { path: "data/vehicles.meta", bytes: new TextEncoder().encode("<CVehicleModelInfo__InitDataList><InitDatas><Item><modelName>pd_chavosv6</modelName><handlingId>pd_chavosv6</handlingId></Item></InitDatas></CVehicleModelInfo__InitDataList>") },
  ];
  check(choosePrimaryVehicleYft(vehicleEntries)?.path === "stream/pd_chavosv6.yft", "Vehicle Editor ainda escolhe peça de tuning como YFT principal.");
  check(primaryVehicleModelName(vehicleEntries) === "pd_chavosv6", "Vehicle Editor não respeitou modelName do vehicles.meta.");

  const template = new Uint8Array(readFileSync(path.join(root, "public", "tattoo-template.ytd")));
  const envelope = validateRsc7Envelope(template, "tattoo-template.ytd");
  check(envelope.cpuBytes > 0 && envelope.unpackedBytes >= envelope.cpuBytes, "Validador RSC7 rejeitou um resource binário conhecido.");
  let renamedXmlRejected = false;
  try {
    validateRsc7Envelope(new TextEncoder().encode("<Drawable><Geometry /></Drawable>"), "fake.ydr");
  } catch (error) {
    renamedXmlRejected = error instanceof Error && error.message.includes("RSC7");
  }
  check(renamedXmlRejected, "XML renomeado como YDR não foi bloqueado.");
}

function testRequests() {
  const valid = browserRequest("https://atlas.local/api/test", { ok: true });
  check(isSameOriginRequest(valid), "Requisição same-origin válida foi recusada.");
  check(hasHumanishClient(valid), "User-Agent válido foi recusado.");
  check(jsonBodySizeAllowed(valid, 128), "Payload pequeno foi recusado.");
  check(!isSameOriginRequest(browserRequest("https://atlas.local/api/test", {}, "https://evil.example")), "Cross-origin foi aceito.");
  const oversized = new Request("https://atlas.local/api/test", { method: "POST", headers: { "content-length": "9000" } });
  check(!jsonBodySizeAllowed(oversized, 8000), "Content-Length acima do limite foi aceito.");
}

function testGta5Mods() {
  const page = new URL("https://www.gta5-mods.com/vehicles/test-car");
  const html = `<html><head><meta property="og:title" content="Test &amp; Car"><link rel="canonical" href="/vehicles/test-car"><meta name="description" content="Vehicle"></head><body><a href="/vehicles/test-car/download/12345">Download</a></body></html>`;
  check(isGta5ModsVehicleUrl(page), "URL válida do GTA5-Mods foi recusada.");
  check(!isGta5ModsVehicleUrl(new URL("https://evil.example/vehicles/test-car")), "Host externo foi aceito.");
  check(htmlMeta(html, "og:title") === "Test & Car", "Meta HTML não foi decodificada.");
  check(canonicalFromHtml(html, page).hostname === "www.gta5-mods.com", "Canonical saiu do host permitido.");
  check(extractDownloadUrl(html, page)?.pathname.endsWith("/download/12345"), "Download oficial não foi localizado.");
  const safeName = safeDownloadName('../../bad:"name.zip');
  check(!/[\\/:"*?<>|]/.test(safeName) && safeName.endsWith(".zip"), "Nome de download não foi higienizado.");
  check(filenameFromHeaders(new Headers({ "content-disposition": "attachment; filename=car.zip" })) === "car.zip", "Filename do header não foi reconhecido.");
}

async function testResources() {
  check(safeResourceName(" Meu Resource #1 ") === "meu_resource_1", "Nome de resource inválido.");
  check(classifyResourcePath("folder/car.yft") === "stream/car.yft", "YFT não foi enviado para stream/.");
  const entries = [
    { path: "handling.meta", bytes: new TextEncoder().encode("<CHandlingDataMgr/>") },
    { path: "stream/car.yft", bytes: new Uint8Array([1, 2, 3]) },
  ];
  const manifest = makeFxmanifest(entries, "Test ' resource");
  check(manifest.includes("data_file 'HANDLING_FILE' 'handling.meta'"), "handling.meta não foi declarado.");
  check(!manifest.includes("Test ' resource"), "Descrição do manifest não foi higienizada.");

  const zip = new JSZip();
  zip.file("../unsafe/handling.meta", "<CHandlingDataMgr/>");
  zip.file("stream/car.yft", new Uint8Array([1, 2, 3]));
  const blob = await zip.generateAsync({ type: "blob" });
  const files = await collectResourceEntries([new File([blob], "resource.zip")]);
  check(files.length === 2, "ZIP de resource não retornou os dois arquivos.");
  check(files.every((entry) => !entry.path.split("/").includes("..")), "Caminho relativo perigoso permaneceu no ZIP.");
}

function testUvAndTextureSelection() {
  const mesh: ParsedMesh = {
    id: "body", name: "body", drawableName: "car", lod: 0, materialIndex: 0,
    materialName: "vehicle_body_diffuse", textureName: "vehicle_body_diffuse",
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    uvs: new Float32Array([0, 0, 1, 0, 0, 1]),
    indices: new Uint32Array([0, 1, 2]),
  };
  const texture = (name: string, size: number): ParsedTexture => ({ name, width: size, height: size, stride: size, format: 0x35545844, formatName: "DXT5", mipLevels: 1, data: new Uint8Array(16) });
  check(meshHasUsableUv(mesh), "UV triangular válida foi rejeitada.");
  check(wrapUvCoordinate(-0.25) === 0.75 && wrapUvCoordinate(1.25) === 0.25, "Wrap UV está incorreto.");
  check(Number.isFinite(vehicleUvMessiness([mesh])), "Métrica de bagunça UV retornou valor inválido.");
  check(preferredTextureForMeshes([mesh], [texture("vehicle_normal", 2048), texture("vehicle_body_diffuse", 1024)], "vehicle")?.name === "vehicle_body_diffuse", "Seletor escolheu normal map no lugar da diffuse.");
}

function testVehicleAnalysisAndWindowArmor() {
  const boxMesh = (id: string, name: string, min: [number, number, number], max: [number, number, number]): ParsedMesh => ({
    id, name, drawableName: "test_vehicle", lod: 0, materialIndex: 0, materialName: name,
    positions: new Float32Array([
      min[0], min[1], min[2], max[0], min[1], min[2], min[0], max[1], min[2], max[0], max[1], min[2],
      min[0], min[1], max[2], max[0], min[1], max[2], min[0], max[1], max[2], max[0], max[1], max[2],
    ]),
    uvs: new Float32Array(16),
    indices: new Uint32Array([0, 1, 2, 1, 3, 2, 4, 6, 5, 5, 6, 7]),
  });
  const meshes = [
    boxMesh("body", "vehicle_body", [-2, -4, 0], [2, 4, 1.5]),
    boxMesh("glass-front", "windscreen_f_glass", [-.8, 2.1, .75], [.8, 2.16, 1.42]),
    boxMesh("wheel-lf", "wheel_lf_custom", [-1.9, 2.2, .05], [-1.55, 2.9, .75]),
    boxMesh("wheel-rf", "wheel_rf_custom", [1.55, 2.2, .05], [1.9, 2.9, .75]),
    boxMesh("wheel-lr", "wheel_lr_custom", [-1.9, -2.9, .05], [-1.55, -2.2, .75]),
    boxMesh("wheel-rr", "wheel_rr_custom", [1.55, -2.9, .05], [1.9, -2.2, .75]),
  ];
  const analysis = analyzeVehicleMeshes(meshes);
  check(analysis.wheels.length === 4, "Detector geométrico/semântico não encontrou as quatro rodas.");
  check(analysis.windows.some((window) => window.gtaWindowIndex === 4), "Para-brisa dianteiro não foi classificado no índice GTA 4.");

  const wheelMeshes = meshes.filter((mesh) => mesh.id.startsWith("wheel-"));
  for (const count of [1, 2, 3]) {
    const nativeWheels = wheelMeshes.slice(0, count);
    const partialAnalysis = analyzeVehicleMeshes([meshes[0], ...nativeWheels]);
    const normalized = normalizeVehicleWheels(nativeWheels, partialAnalysis.wheels, partialAnalysis.bounds);
    const completed = [normalized.frontLeft, normalized.frontRight, normalized.rearLeft, normalized.rearRight];
    check(completed.every(Boolean), `Normalizador não completou quatro rodas a partir de ${count}.`);
    check(completed.filter((mesh) => mesh?.previewOnly).length === 4 - count, `Rodas sintéticas incorretas para entrada com ${count} roda(s).`);
    const [frontLeft, frontRight, rearLeft, rearRight] = completed.map((mesh) => boundsForMesh(mesh!));
    check(frontLeft.center[0] < partialAnalysis.bounds.center[0] && frontRight.center[0] > partialAnalysis.bounds.center[0], "Rodas dianteiras saíram do lado correto.");
    check(rearLeft.center[1] < partialAnalysis.bounds.center[1] && rearRight.center[1] < partialAnalysis.bounds.center[1], "Rodas traseiras saíram do eixo traseiro.");
    check(completed.filter((mesh) => mesh?.previewOnly).every((mesh) => mesh?.source?.synthetic), "Roda de preview não foi marcada como sintética.");
  }

  // Regression: names containing both "front/rear" and "glass" must not
  // collapse left/right side panes into a generic windscreen slot.
  const aliasAnalysis = analyzeVehicleMeshes([
    boxMesh("alias-body", "vehicle_body", [-2, -4, 0], [2, 4, 1.5]),
    boxMesh("alias-lf", "front_left_glass", [-1.7, 1.0, .7], [-1.55, 2.2, 1.4]),
    boxMesh("alias-rf", "front_right_glass", [1.55, 1.0, .7], [1.7, 2.2, 1.4]),
    boxMesh("alias-lr", "rear_left_glass", [-1.7, -2.2, .7], [-1.55, -.8, 1.4]),
    boxMesh("alias-rr", "rear_right_glass", [1.55, -2.2, .7], [1.7, -.8, 1.4]),
  ]);
  const aliasSlots = new Map(aliasAnalysis.windows.map((window) => [window.meshId, window.gtaWindowIndex]));
  check(aliasSlots.get("alias-lf") === 0 && aliasSlots.get("alias-rf") === 1, "front_left_glass/front_right_glass colapsaram no mesmo slot.");
  check(aliasSlots.get("alias-lr") === 2 && aliasSlots.get("alias-rr") === 3, "rear_left_glass/rear_right_glass colapsaram no mesmo slot.");

  // ATLAS uses one canonical window index everywhere: the official Cfx eWindowId.
  check(nativeWindowIndexForSlot("front_left") === 0 && nativeWindowIndexForSlot("front_right") === 1, "eWindowId LF/RF divergente.");
  check(nativeWindowIndexForSlot("rear_left") === 2 && nativeWindowIndexForSlot("rear_right") === 3, "eWindowId LR/RR divergente.");
  check(nativeWindowIndexForSlot("middle_left") === 4 && nativeWindowIndexForSlot("middle_right") === 5, "eWindowId LM/RM divergente.");
  check(nativeWindowIndexForSlot("windshield_front") === 6 && nativeWindowIndexForSlot("windshield_rear") === 7, "eWindowId dos para-brisas precisa ser 6/7.");
  check(WINDOW_INDEX_BY_SLOT.front_left === 0 && WINDOW_INDEX_BY_SLOT.front_right === 1, "WINDOW_INDEX_BY_SLOT LF/RF divergente do runtime.");
  check(WINDOW_INDEX_BY_SLOT.rear_left === 2 && WINDOW_INDEX_BY_SLOT.rear_right === 3, "WINDOW_INDEX_BY_SLOT LR/RR divergente do runtime.");
  check(WINDOW_INDEX_BY_SLOT.middle_left === 4 && WINDOW_INDEX_BY_SLOT.middle_right === 5, "WINDOW_INDEX_BY_SLOT LM/RM divergente do runtime.");
  check(WINDOW_INDEX_BY_SLOT.windshield_front === 6 && WINDOW_INDEX_BY_SLOT.windshield_rear === 7, "WINDOW_INDEX_BY_SLOT dos para-brisas precisa ser 6/7.");

  const lfWindow: WindowArmorEntry = {
    meshId: "physical-window::testcar:1:7", sourceFile: "testcar.yft", physicsLod: 1, childIndex: 7, groupIndex: 7, glassWindowIndex: 0,
    slot: "front_left", gtaWindowIndex: 0, nativeWindowIndex: 0, label: "Dianteiro esquerdo", level: 16, visual: "original",
  };
  const rfWindow: WindowArmorEntry = {
    meshId: "physical-window::testcar:1:8", sourceFile: "testcar.yft", physicsLod: 1, childIndex: 8, groupIndex: 8, glassWindowIndex: 1,
    slot: "front_right", gtaWindowIndex: 1, nativeWindowIndex: 1, label: "Dianteiro direito", level: 16, visual: "original",
  };
  const fullRear: WindowArmorEntry = {
    meshId: "physical-window::testcar:1:11", sourceFile: "testcar.yft", physicsLod: 1, childIndex: 11, groupIndex: 11, glassWindowIndex: 5,
    slot: "windshield_rear", gtaWindowIndex: 7, nativeWindowIndex: 7, label: "Vidro traseiro", level: "full", visual: "original",
  };
  check(validateWindowArmor([lfWindow, rfWindow, fullRear]).valid, "Configuração 16T/FULL com IDs físicos independentes foi rejeitada.");
  check(!validateWindowArmor([{ ...lfWindow, slot: "windshield_front", gtaWindowIndex: 4, nativeWindowIndex: 6 }]).valid, "Mapeamento legado Window 4 / Native 6 foi aceito.");
  check(!validateWindowArmor([lfWindow, { ...rfWindow, meshId: lfWindow.meshId }]).valid, "ID estável duplicado foi aceito.");
  check(!validateWindowArmor([lfWindow, { ...rfWindow, childIndex: 7 }]).valid, "PhysicsChild compartilhado foi aceito.");

  check(collisionMaterialForWindowArmor(16) === 122, "Preset 16 precisa usar CAR_GLASS_STRONG 122.");
  check(collisionMaterialForWindowArmor("full") === 123, "FULL precisa usar collision 123.");
  check(nativeGlassGuardForWindowArmor(16) === "strong_122_native", "Preset 16 perdeu o baseline nativo 122.");
  check(nativeGlassGuardForWindowArmor("full") === "non_breakable_123_full", "FULL perdeu o perfil 123 não quebrável.");
  check(collisionLayerCountForWindowArmor(16) === 1 && collisionLayerCountForWindowArmor("full") === null, "16T/FULL têm perfil de camada incorreto.");
  check(hitsPerCollisionLayerForWindowArmor(16) === 16 && hitsPerCollisionLayerForWindowArmor("full") === null, "16T/FULL têm hits por camada incorretos.");
  check(collisionDamageHealthForWindowArmor(16) === 1_600_000 && collisionDamageHealthForWindowArmor("full") === 1_000_000_000, "Health físico 16T/FULL divergente.");

  const fullTires: PerTireArmor = { front_left: "full", front_right: "full", rear_left: "full", rear_right: "full" };
  const json = serializeWindowArmor("testcar", [lfWindow, rfWindow, fullRear], "full", fullTires);
  check(json.includes('"version": 14') && json.includes('"strategy": "proven_16t_122_or_full_123"'), "JSON não usa o schema simplificado v14.");
  check(json.includes('"selectedPreset": 16') && json.includes('"collisionMaterial": 122') && json.includes('"selectedPreset": "full"') && json.includes('"collisionMaterial": 123'), "JSON não preservou 16T=122 / FULL=123.");

  const windowConfig = buildWindowArmorConfigLua("testcar", [lfWindow, fullRear], "full", fullTires);
  check(windowConfig.includes('version = 14') && windowConfig.includes('selectedPreset = "16"') && windowConfig.includes('collision = 122'), "config.lua perdeu o preset 16T.");
  check(windowConfig.includes('selectedPreset = "full"') && windowConfig.includes('collision = 123'), "config.lua perdeu o FULL 123.");
  check(windowConfig.includes('[0] = { mode = "full", hits = nil') && windowConfig.includes('[5] = { mode = "full", hits = nil'), "Pneus FULL não foram exportados nos quatro índices GTA.");

  // Public tyre presets are ORIGINAL / 16T / FULL. Legacy 32T/64T are
  // downgraded to the supported finite 16T mode, never promoted to FULL.
  const legacyTires: PerTireArmor = { front_left: 16, front_right: 32, rear_left: 64, rear_right: "full" };
  const legacyTireConfig = buildWindowArmorConfigLua("testcar", [lfWindow], "none", legacyTires);
  check(legacyTireConfig.includes('[0] = { mode = "finite", hits = 16') && legacyTireConfig.includes('[1] = { mode = "finite", hits = 16') && legacyTireConfig.includes('[4] = { mode = "finite", hits = 16') && legacyTireConfig.includes('[5] = { mode = "full", hits = nil'), "Pneus 16T/legados não foram normalizados para 16T/FULL corretamente.");

  check(fullTyreModelFlags("440010") === "42440010", "strModelFlags não recebeu NO_WHEEL_BURST + NO_WHEEL_BREAK preservando os bits originais.");

  const armorClient = buildWindowArmorClientLua("testcar");
  const executableArmorLines = armorClient.split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("--"));
  check(armorClient.includes("GetGamePool('CVehicle')") && armorClient.includes("SetVehicleTyresCanBurst(vehicle, false)") && armorClient.includes("SetVehicleWheelsCanBreak(vehicle, false)"), "Client não aplica blindagem persistente aos pneus FULL.");
  check(executableArmorLines.some((line) => line.includes("SetVehicleTyreFixed(")) && !executableArmorLines.some((line) => line.includes("SetVehicleTyreBurst(")), "Runtime de pneus não usa o fallback seguro esperado.");
  check(armorClient.includes('local MODEL_HASH = joaat("testcar")') && armorClient.includes("local FULL_TYRES_ENABLED = true"), "Runtime de pneus não ficou preso diretamente ao modelo exportado/estado FULL.");
  check(armorClient.includes("local FINITE_HITS = 16") && armorClient.includes("state[tyreIndex] = remaining - 1") && armorClient.includes("SetVehicleTyresCanBurst(vehicle, true)"), "Pneus 16T perderam o contador client-side finito e isolado.");

  const armorServer = buildWindowArmorServerLua();
  const executableServerLines = armorServer.split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("--"));
  check(!executableServerLines.some((line) => line.includes("weaponDamageEvent")) && !executableServerLines.some((line) => line.includes("CancelEvent(")), "Runtime de pneus ainda intercepta/cancela weaponDamageEvent e pode bloquear dano de vidro/carroceria.");
  check(!executableServerLines.some((line) => line.includes("SetVehicleTyreFixed")) && !executableServerLines.some((line) => line.includes("SetVehicleTyreBurst")), "Server não pode reparar/forçar burst de pneu.");

  let remaining16: number | null = 16;
  let final16 = simulateWindowArmorImpact(16, remaining16);
  remaining16 = final16.remaining;
  for (let hit = 2; hit <= 16; hit += 1) { final16 = simulateWindowArmorImpact(16, remaining16); remaining16 = final16.remaining; }
  check(final16.absorbed && final16.broken && remaining16 === 0, "16T não encerrou exatamente no 16º impacto simulado.");
  let fullState = simulateWindowArmorImpact("full");
  for (let hit = 2; hit <= 128; hit += 1) fullState = simulateWindowArmorImpact("full", fullState.remaining);
  check(fullState.absorbed && !fullState.broken && fullState.remaining === null, "FULL deixou de ser infinito no modelo de referência.");
  check(!simulateTireArmorImpact("none").absorbed && simulateTireArmorImpact(16).absorbed && simulateTireArmorImpact("full").absorbed, "Semântica ORIGINAL/16T/FULL dos pneus divergente.");

  // Independent panes must never share counters.
  let lfGlass = 16;
  let rfGlass = 16;
  for (let i = 0; i < 5; i += 1) lfGlass = simulateWindowArmorImpact(16, lfGlass).remaining as number;
  check(lfGlass === 11 && rfGlass === 16, "LF/RF compartilharam contador após impactos no LF.");

  const history = new VehicleHistoryManager<number>(8);
  history.push(0); history.push(1); history.push(2);
  check(history.undo(3) === 2 && history.undo(2) === 1, "Undo não voltou na ordem correta.");
  check(history.redo(1) === 2, "Redo não restaurou o estado seguinte.");
  history.push(7);
  check(!history.canRedo, "Nova ação após Undo/Redo não limpou a pilha de Redo.");

  const previewSource = readFileSync(path.join(root, "components", "model-preview.tsx"), "utf8");
  const workshopSource = readFileSync(path.join(root, "components", "vehicle-workshop.tsx"), "utf8");
  const rebuildSource = readFileSync(path.join(root, "lib", "rage", "resource-rebuild.ts"), "utf8");
  check(rebuildSource.includes('"collision-glass-material"') && rebuildSource.includes('"named-window-collision"'), "Inspector YFT perdeu os fallbacks físicos de vidro addon.");
  check(rebuildSource.includes("compositeChildHasVehicleGlassMaterial") && rebuildSource.includes("compositeChildContainsVehicleGlassMaterial"), "Detector/patcher não validam material físico 120-123 no child exato.");
  check(workshopSource.includes("convertSelectedChild: true"), "Janela física validada não pode ser reparada quando o material original não é 120-123.");
  check(workshopSource.includes("manualGlassBindings") && workshopSource.includes("Detectar + selecionar") && workshopSource.includes("Vincular este vidro e selecionar"), "Armor Editor perdeu auto-detecção + fallback manual por PhysicsChild.");
  check(rebuildSource.includes("manualWindowOverride") && rebuildSource.includes("namedWindowBinding || manualWindowOverride"), "Patcher YFT perdeu override manual limitado ao PhysicsChild exato.");
  check(workshopSource.includes("WINDOW_INDEX_BY_SLOT") && workshopSource.includes("6 para-brisa, 7 vidro traseiro"), "Armor Editor não está usando o índice canônico do FiveM para todos os vidros.");
  check(!workshopSource.includes('console.info("[ARMOR UI]') && !workshopSource.includes('console.info("[ARMOR STORE]') && !workshopSource.includes('console.info("[EXPORT]'), "Vehicle Editor ainda polui o console do navegador com diagnóstico de blindagem por padrão.");
  check(metaGlassLevelForWindowArmor([lfWindow, rfWindow], [lfWindow.meshId, rfWindow.meshId]) === "resistant", "16T precisa selecionar FLAG_HAS_BULLET_RESISTANT_GLASS.");
  check(metaGlassLevelForWindowArmor([{ ...lfWindow, level: "full" }, { ...rfWindow, level: "full" }], [lfWindow.meshId, rfWindow.meshId]) === "bulletproof", "Todos os vidros FULL precisam selecionar FLAG_HAS_BULLETPROOF_GLASS.");
  check(metaGlassLevelForWindowArmor([{ ...lfWindow, level: "full" }], [lfWindow.meshId, rfWindow.meshId]) === "none", "FULL parcial não pode tornar todos os vidros globais bulletproof.");
  check(metaGlassLevelForPhysicalMaterials([123, 123, 123, 123, 123, 123, 123, 123]) === "bulletproof", "Oito collisions 123 precisam ativar bulletproof global.");
  check(metaGlassLevelForPhysicalMaterials([123, 123, undefined, 123]) === "none", "FULL físico parcial não pode ativar bulletproof global.");
  check(metaGlassLevelForPhysicalMaterials([123, 122, 123]) === "resistant", "Mistura com collision 122 precisa manter resistant.");
  check(workshopSource.includes("metaGlassLevelForWindowArmor(windowArmorEntries") && workshopSource.includes("metaGlassLevelForPhysicalMaterials(primaryPhysicalMaterialIds)"), "Export perdeu a resolução automática de flags de vidro por estado físico.");
  check(workshopSource.includes("const buildGlassAssignments = new Map<string, GlassCollisionAssignment>()"), "Export ainda pode carregar assignment 123/FULL antigo para um novo preset 16T.");
  check(workshopSource.includes('effectiveFlags.delete("FLAG_HAS_BULLETPROOF_GLASS")') && workshopSource.includes('effectiveFlags.add("FLAG_HAS_BULLET_RESISTANT_GLASS")'), "Guard 16T não remove BULLETPROOF / força RESISTANT.");
  check(!workshopSource.includes('if (fullTyresEnabled) effectiveFlags.add("FLAG_HAS_STRONG_AXLES")'), "Pneus FULL ainda alteram vehicles.meta/flags de blindagem.");
  check(workshopSource.includes("sanitizeAtlasGeneratedScriptsFromManifest") && workshopSource.includes("armor\/(?:config|client|server)\\.lua"), "Export não higieniza scripts ATLAS antigos ao reimportar um veículo.");
  check(!workshopSource.includes('zip.file("armor/server.lua"'), "Export ainda gera o antigo server tyre interceptor.");
  check(workshopSource.includes('(["none", 16, "full"]') && workshopSource.includes("4 PNEUS 16T") && workshopSource.includes("4 PNEUS FULL") && workshopSource.includes("Tanque reforçado") && workshopSource.includes("setAllTireArmor"), "UI não expõe ORIGINAL/4 PNEUS 16T/4 PNEUS FULL/Tanque reforçado.");
  check(!workshopSource.includes("Corpo + vidros 122") && !workshopSource.includes("Corpo + vidros 123") && !workshopSource.includes("Preset do veículo inteiro / pneus"), "UI ainda contém presets globais 16T/FULL de corpo + vidro.");
  check(workshopSource.includes("Tire presets are deliberately isolated from body/glass armor") && !workshopSource.includes("setArmorEnabled(true);\n    const level: TireArmorLevel = enabled ? \"full\" : \"none\";"), "Preset de pneus ainda aciona estado global de blindagem/carroceria.");
  check(!workshopSource.includes("Collision YFT avançada") && !workshopSource.includes("Flags avançadas"), "Cliente ainda precisa manipular IDs/flags técnicos manualmente.");
  check(previewSource.includes("}, [cameraCommand]);") && !previewSource.includes("[cameraCommand, selectedIds]"), "Seleção ainda reaplica o último comando de câmera.");
  check((workshopSource.match(/cameraMemory=\{cameraMemoryRef\}/g) || []).length === 2, "Memória da câmera não é compartilhada entre as duas áreas do editor.");
  check(!workshopSource.includes('selectPart(wheel.meshId); issueCameraCommand("focus")'), "Selecionar roda ainda força foco/reset de câmera.");
}

function testCatalogAndRage() {
  const ids = new Set<string>();
  let ydds = 0;
  let objs = 0;
  let triangles = 0;
  for (const item of CLOTHING_CATALOG) {
    check(!ids.has(item.id), `ID duplicado no catálogo: ${item.id}`);
    ids.add(item.id);
    const assetPath = path.join(root, "public", item.assetUrl.replace(/^\//, ""));
    const thumbnailPath = path.join(root, "public", item.thumbnail.replace(/^\//, ""));
    check(existsSync(assetPath), `Asset ausente: ${item.assetUrl}`);
    check(existsSync(thumbnailPath), `Thumbnail ausente: ${item.thumbnail}`);
    check(statSync(assetPath).size === item.size, `Tamanho divergente: ${item.assetUrl}`);
    if (item.mtlUrl) check(existsSync(path.join(root, "public", item.mtlUrl.replace(/^\//, ""))), `MTL ausente: ${item.mtlUrl}`);
    if (item.kind === "YDD") {
      const bytes = new Uint8Array(readFileSync(assetPath));
      const parsed = parseRageAsset(path.basename(assetPath), bytes);
      const meshes = parsed.drawables.flatMap((drawable) => drawable.meshes);
      check(parsed.kind === "ydd" && meshes.length > 0, `YDD sem geometria: ${item.assetUrl}`);
      check(meshes.some(meshHasUsableUv), `YDD sem UV utilizável: ${item.assetUrl}`);
      if (ydds === 0) {
        const catalogObj = buildObj(meshes, item.id);
        check(/^v\s+/m.test(catalogObj) && /^vt\s+/m.test(catalogObj) && /^f\s+/m.test(catalogObj), "Download OBJ derivado do catálogo perdeu geometria ou UV.");
      }
      triangles += meshes.reduce((sum, mesh) => sum + Math.floor(mesh.indices.length / 3), 0);
      ydds += 1;
    } else {
      const obj = readFileSync(assetPath, "utf8");
      check(/^v\s+/m.test(obj) && /^f\s+/m.test(obj), `OBJ sem vértices/faces: ${item.assetUrl}`);
      objs += 1;
    }
  }

  const templatePath = path.join(root, "public", "tattoo-template.ytd");
  const template = new Uint8Array(readFileSync(templatePath));
  const ytd = parseRageAsset("tattoo-template.ytd", template);
  const source = ytd.textures[0];
  check(Boolean(source), "Template YTD não possui textura.");
  const rgba = decodeTexture(source);
  check(rgba.length === source.width * source.height * 4, "Decode YTD retornou tamanho RGBA inválido.");
  const dds = createDds(source);
  check(new TextDecoder("ascii").decode(dds.subarray(0, 4)) === "DDS ", "Export DDS sem assinatura.");
  const rebuilt = rebuildYtd(template, [{ name: source.name, rgba, width: source.width, height: source.height }]);
  const rebuiltParsed = parseRageAsset("rebuilt.ytd", rebuilt);
  check(rebuiltParsed.textures[0]?.name === source.name, "Rebuild YTD perdeu o nome da textura.");
  return { ydds, objs, triangles };
}

async function testRoutes() {
  const mutableEnv = process.env as Record<string, string | undefined>;
  const previousNodeEnv = mutableEnv.NODE_ENV;
  mutableEnv.NODE_ENV = "test";
  mutableEnv.ATLAS_LOCAL_DEV_BYPASS = "1";
  const credits = await useCredits(browserRequest("https://atlas.local/api/credits/use", { toolId: "vehicle", event: "export" }));
  check(credits.status === 200, "Bypass local não liberou exportação.");
  const creditJson = await credits.json() as { unlimitedCredits?: boolean; charged?: boolean };
  check(creditJson.unlimitedCredits === true && creditJson.charged === false, "Bypass local cobrou créditos.");
  const invalidCredits = await useCredits(browserRequest("https://atlas.local/api/credits/use", { toolId: "vehicle", event: "open" }));
  check(invalidCredits.status === 400, "Evento de crédito diferente de export foi aceito.");
  const crossOrigin = await useCredits(browserRequest("https://atlas.local/api/credits/use", { toolId: "vehicle", event: "export" }, "https://evil.example"));
  check(crossOrigin.status === 403, "Rota de créditos aceitou cross-origin.");

  const pair = nacl.sign.keyPair();
  process.env.DISCORD_PUBLIC_KEY = Buffer.from(pair.publicKey).toString("hex");
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const body = JSON.stringify({ type: 1 });
  const signature = Buffer.from(nacl.sign.detached(new TextEncoder().encode(timestamp + body), pair.secretKey)).toString("hex");
  const discord = await discordInteractions(new Request("https://atlas.local/api/discord/interactions", { method: "POST", headers: { "x-signature-ed25519": signature, "x-signature-timestamp": timestamp, "content-type": "application/json" }, body }));
  check(discord.status === 200 && (await discord.json() as { type?: number }).type === 1, "PING assinado do Discord falhou.");
  const staleTimestamp = String(Number(timestamp) - 301);
  const staleSignature = Buffer.from(nacl.sign.detached(new TextEncoder().encode(staleTimestamp + body), pair.secretKey)).toString("hex");
  const stale = await discordInteractions(new Request("https://atlas.local/api/discord/interactions", { method: "POST", headers: { "x-signature-ed25519": staleSignature, "x-signature-timestamp": staleTimestamp }, body }));
  check(stale.status === 401, "Replay antigo do Discord foi aceito.");

  if (previousNodeEnv === undefined) delete mutableEnv.NODE_ENV;
  else mutableEnv.NODE_ENV = previousNodeEnv;
}

async function main() {
  testPlans();
  testProductRestructure();
  testRequests();
  testGta5Mods();
  await testResources();
  testUvAndTextureSelection();
  testVehicleAnalysisAndWindowArmor();
  const catalog = testCatalogAndRage();
  await testRoutes();
  console.log(`Core OK: ${checks} checks · ${catalog.ydds} YDD · ${catalog.objs} OBJ · ${catalog.triangles.toLocaleString("pt-BR")} triângulos validados.`);
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
