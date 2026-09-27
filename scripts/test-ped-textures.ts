import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createSingleTextureYtd, rebuildYtd } from "../lib/rage/resource-rebuild";
import { parseRageAsset } from "../lib/rage/parser";
import { uvVToCanvasWithFlip } from "../lib/rage/uv";

const root = process.cwd();
const template = new Uint8Array(fs.readFileSync(path.join(root, "public", "tattoo-template.ytd")));
const width = 1024;
const height = 512;
const rgba = new Uint8ClampedArray(width * height * 4);
for (let y = 0; y < height; y += 1) {
  for (let x = 0; x < width; x += 1) {
    const offset = (y * width + x) * 4;
    const cell = ((x >> 6) + (y >> 6)) & 1;
    rgba[offset] = cell ? 245 : 30;
    rgba[offset + 1] = cell ? 60 : 210;
    rgba[offset + 2] = cell ? 50 : 60;
    rgba[offset + 3] = x < width / 3 ? 96 : 255;
  }
}

const created = createSingleTextureYtd(template, "ped_texture_test", rgba, width, height);
const parsedCreated = parseRageAsset("ped_texture_test.ytd", created);
const texture = parsedCreated.textures.find((item) => item.name === "ped_texture_test");
assert(texture, "created YTD texture missing");
assert.equal(texture.width, width);
assert.equal(texture.height, height);
assert.equal(texture.formatName, "DXT5");
assert(texture.mipLevels >= 10, "generated YTD must have a valid mip chain");

const edited = new Uint8ClampedArray(rgba);
for (let i = 0; i < edited.length; i += 4) {
  edited[i] = 20;
  edited[i + 1] = 120;
  edited[i + 2] = 240;
}
const rebuilt = rebuildYtd(created, [{ name: "ped_texture_test", rgba: edited, width, height }]);
const parsedRebuilt = parseRageAsset("ped_texture_test_rebuilt.ytd", rebuilt);
const rebuiltTexture = parsedRebuilt.textures.find((item) => item.name === "ped_texture_test");
assert(rebuiltTexture, "rebuilt YTD texture missing");
assert.equal(rebuiltTexture.width, width);
assert.equal(rebuiltTexture.height, height);
assert.equal(rebuiltTexture.format, texture.format, "existing YTD format changed");
assert.equal(rebuiltTexture.mipLevels, texture.mipLevels, "existing mip count changed");

// Ped Textures uses the native RAGE/DirectX top-origin convention.
// This is deliberately different from legacy ATLAS editors that project 1-V.
assert.equal(uvVToCanvasWithFlip(0, false), 0, "Ped V=0 must map to the top of the editor canvas");
assert.equal(uvVToCanvasWithFlip(1, false), 1, "Ped V=1 must map to the bottom of the editor canvas");

const pedSource = fs.readFileSync(path.join(root, "components", "ped-studio.tsx"), "utf8");
const workbenchSource = fs.readFileSync(path.join(root, "components", "texture-workbench.tsx"), "utf8");
assert(pedSource.includes('title="PED TEXTURES"'));
assert(pedSource.includes("liveTextureMeshIds"), "live preview must target the actual diffuse meshes");
assert(pedSource.includes("liveTextureFlipY={false}"), "Ped live CanvasTexture must keep native V orientation");
assert(pedSource.includes("uvFlipV={false}"), "Ped UV overlay must draw Y=V instead of 1-V");
assert(pedSource.includes("TextureWorkbench"), "Ped Textures must reuse the shared Clothing texture workbench");
assert(pedSource.includes("Validating generated YTD"), "generated YTD must be reimport validated");
assert(workbenchSource.includes("const merged=composite()"), "live preview must consume the same composite used for export");
assert(workbenchSource.includes("exportImageData"), "export must use the shared composite path");
const previewSource = fs.readFileSync(path.join(root, "components", "model-preview.tsx"), "utf8");
assert(previewSource.includes('texture.flipY = textureDomain === "ped" ? false : true;'), "decoded Ped YTD textures must not be vertically flipped in Three.js");

console.log("PED_TEXTURES_PASS");
