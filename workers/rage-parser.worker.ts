/// <reference lib="webworker" />

import { parseObjAsset } from "../lib/rage/obj";
import { parseRageAsset } from "../lib/rage/parser";
import type { ParsedAsset } from "../lib/rage/types";

type ParseRequest = {
  fileName: string;
  buffer: ArrayBuffer;
};

type ParseResponse =
  | { ok: true; asset: ParsedAsset }
  | { ok: false; error: string };

const scope: DedicatedWorkerGlobalScope = self as unknown as DedicatedWorkerGlobalScope;

function transferablesFor(asset: ParsedAsset) {
  const buffers = new Set<ArrayBuffer>();
  for (const drawable of asset.drawables) {
    for (const mesh of drawable.meshes) {
      buffers.add(mesh.positions.buffer as ArrayBuffer);
      buffers.add(mesh.uvs.buffer as ArrayBuffer);
      buffers.add(mesh.indices.buffer as ArrayBuffer);
      if (mesh.normals) buffers.add(mesh.normals.buffer as ArrayBuffer);
    }
  }
  for (const texture of asset.textures) buffers.add(texture.data.buffer as ArrayBuffer);
  return [...buffers];
}

scope.addEventListener("message", (event: MessageEvent<ParseRequest>) => {
  try {
    const { fileName, buffer } = event.data;
    const asset = /\.obj$/i.test(fileName) ? parseObjAsset(fileName, new Uint8Array(buffer)) : parseRageAsset(fileName, new Uint8Array(buffer));
    const response: ParseResponse = { ok: true, asset };
    scope.postMessage(response, transferablesFor(asset));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Falha ao processar o arquivo RAGE.";
    const response: ParseResponse = { ok: false, error: message };
    scope.postMessage(response);
  }
});
