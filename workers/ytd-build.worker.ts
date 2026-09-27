/// <reference lib="webworker" />
import { createSingleTextureYtd, rebuildYtd } from "../lib/rage/resource-rebuild";

type BuildRequest = {
  mode: "rebuild" | "create";
  source: ArrayBuffer;
  textureName: string;
  rgba: ArrayBuffer;
  width: number;
  height: number;
};

type BuildResponse = { ok: true; bytes: ArrayBuffer } | { ok: false; error: string };

self.addEventListener("message", (event: MessageEvent<BuildRequest>) => {
  try {
    const source = new Uint8Array(event.data.source);
    const rgba = new Uint8ClampedArray(event.data.rgba);
    const result = event.data.mode === "rebuild"
      ? rebuildYtd(source, [{ name: event.data.textureName, rgba, width: event.data.width, height: event.data.height }])
      : createSingleTextureYtd(source, event.data.textureName, rgba, event.data.width, event.data.height);
    const owned = result.slice();
    const response: BuildResponse = { ok: true, bytes: owned.buffer };
    self.postMessage(response, [owned.buffer]);
  } catch (error) {
    const response: BuildResponse = { ok: false, error: error instanceof Error ? error.message : "Falha desconhecida ao gerar YTD." };
    self.postMessage(response);
  }
});
