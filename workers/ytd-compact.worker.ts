/// <reference lib="webworker" />
import { replaceTextures } from "../lib/rage/compact";
self.onmessage = (e: MessageEvent) => { try { const b = replaceTextures(new Uint8Array(e.data.file), e.data.items); (self as unknown as DedicatedWorkerGlobalScope).postMessage({ ok: true, bytes: b }, [b.buffer as ArrayBuffer]); } catch (x) { (self as unknown as DedicatedWorkerGlobalScope).postMessage({ ok: false, error: x instanceof Error ? x.message : "Falha ao reconstruir o YTD" }); } };
