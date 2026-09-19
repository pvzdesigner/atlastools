import { NextResponse } from "next/server";
import { curatedModelById } from "@/lib/online-models";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const model = curatedModelById(id);
  if (!model) return NextResponse.json({ error: "Modelo não encontrado." }, { status: 404 });

  try {
    const url = new URL(request.url);
    const wantsThumbnail = url.searchParams.get("thumbnail") === "1";
    const sourceUrl = wantsThumbnail ? model.thumbnail : model.downloadUrl;
    if (!sourceUrl) return NextResponse.json({ error: "Preview não disponível." }, { status: 404 });
    const fetchSource = (candidate: string) => fetch(candidate, {
      cache: "force-cache",
      headers: { "User-Agent": "ATLAS-FiveM-Tools/1.0" },
      signal: AbortSignal.timeout(45_000),
    });
    let upstream = await fetchSource(sourceUrl);
    // Khronos model metadata standardises screenshots as screenshot.jpg, but a
    // few historical assets have used PNG. Try the sibling extension before
    // giving up so every curated prop card can display a real asset preview.
    if (wantsThumbnail && !upstream.ok) {
      const alternate = sourceUrl.endsWith(".jpg") ? sourceUrl.replace(/\.jpg$/i, ".png") : sourceUrl.replace(/\.png$/i, ".jpg");
      if (alternate !== sourceUrl) upstream = await fetchSource(alternate);
    }
    if (!upstream.ok) return NextResponse.json({ error: `Fonte respondeu ${upstream.status}.` }, { status: 502 });
    const maxBytes = wantsThumbnail ? 5 * 1024 * 1024 : 80 * 1024 * 1024;
    const length = Number(upstream.headers.get("content-length") || "0");
    if (length > maxBytes) return NextResponse.json({ error: wantsThumbnail ? "Preview muito grande." : "Modelo excede 80 MB." }, { status: 413 });
    const bytes = await upstream.arrayBuffer();
    if (bytes.byteLength > maxBytes) return NextResponse.json({ error: wantsThumbnail ? "Preview muito grande." : "Modelo excede 80 MB." }, { status: 413 });
    return new Response(bytes, {
      headers: {
        "Content-Type": wantsThumbnail ? (upstream.headers.get("content-type") || "image/png") : "model/gltf-binary",
        ...(wantsThumbnail ? {} : { "Content-Disposition": `attachment; filename="${model.id}.glb"` }),
        "Cache-Control": "public, max-age=86400, s-maxage=604800",
        "X-Atlas-License": model.license,
        "X-Atlas-Author": model.author,
      },
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Falha ao baixar modelo." }, { status: 502 });
  }
}
