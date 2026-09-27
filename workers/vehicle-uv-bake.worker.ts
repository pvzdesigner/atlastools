import { bakeSmartVehicleArtworkToRawUv, bakeVehiclePartArtworkToRawUv } from "../lib/rage/uv";
import type { ParsedMesh } from "../lib/rage/types";

type Configuration = { mode: string; meshes: ParsedMesh[]; groups: { key: string; ids: string[]; width: number; height: number }[] };
let configuration: Configuration | null = null;
self.onmessage = (event: MessageEvent<{ configuration?: Configuration; artwork?: ImageBitmap }>) => {
  if (event.data.configuration) { configuration = event.data.configuration; return; }
  const artwork = event.data.artwork;
  if (!configuration || !artwork) return;
  const results: { key: string; bitmap: ImageBitmap }[] = [];
  try {
    for (const group of configuration.groups) {
      const canvas = new OffscreenCanvas(group.width, group.height);
      const options = { width: group.width, height: group.height, artworkWidth: artwork.width, artworkHeight: artwork.height, maxTriangles: Number.MAX_SAFE_INTEGER, includeMeshIds: group.ids };
      if (configuration.mode === "part") bakeVehiclePartArtworkToRawUv(canvas as unknown as HTMLCanvasElement, configuration.meshes, artwork, options);
      else bakeSmartVehicleArtworkToRawUv(canvas as unknown as HTMLCanvasElement, configuration.meshes, artwork, options);
      results.push({ key: group.key, bitmap: canvas.transferToImageBitmap() });
    }
    self.postMessage({ results }, { transfer: results.map(result => result.bitmap) });
  } catch (error) {
    results.forEach(result => result.bitmap.close());
    self.postMessage({ error: error instanceof Error ? error.message : "Falha no UV" });
  } finally { artwork.close(); }
};
