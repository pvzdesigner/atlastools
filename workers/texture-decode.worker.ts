/// <reference lib="webworker" />

import { decodeTexture } from "../lib/rage/texture";
import type { ParsedTexture } from "../lib/rage/types";

type DecodeRequest = { texture: ParsedTexture };
type DecodeResponse =
  | { ok: true; rgba: ArrayBuffer }
  | { ok: false; error: string };

const scope: DedicatedWorkerGlobalScope = self as unknown as DedicatedWorkerGlobalScope;

scope.addEventListener("message", (event: MessageEvent<DecodeRequest>) => {
  try {
    const rgba = decodeTexture(event.data.texture);
    const response: DecodeResponse = { ok: true, rgba: rgba.buffer as ArrayBuffer };
    scope.postMessage(response, [rgba.buffer as ArrayBuffer]);
  } catch (error) {
    const response: DecodeResponse = {
      ok: false,
      error: error instanceof Error ? error.message : "Falha ao decodificar a textura.",
    };
    scope.postMessage(response);
  }
});
