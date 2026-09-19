import { NextResponse } from "next/server";
import { getVerifiedAccess } from "@/lib/auth/session";
import { enforceRateLimit, hasHumanishClient, isSameOriginRequest, jsonBodySizeAllowed } from "@/lib/security/request";
import { canonicalFromHtml, extractDownloadUrl, GTA5_MODS_FETCH_HEADERS, htmlMeta, isGta5ModsVehicleUrl } from "@/lib/gta5mods/server";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    if (!isSameOriginRequest(request) || !hasHumanishClient(request)) return NextResponse.json({ error: "Requisição recusada." }, { status: 403 });
    if (!jsonBodySizeAllowed(request, 8_000)) return NextResponse.json({ error: "Payload muito grande." }, { status: 413 });
    const access = await getVerifiedAccess();
    if (!access) return NextResponse.json({ error: "Sessão inválida." }, { status: 401 });
    if (!(await enforceRateLimit({ request, scope: "gta5mods:inspect", subject: access.id, limit: 20, windowSeconds: 60 }))) return NextResponse.json({ error: "Muitas consultas. Aguarde um instante." }, { status: 429 });
    const body = await request.json().catch(() => ({}));
    const url = new URL(String(body?.url || "").trim());
    if (!isGta5ModsVehicleUrl(url)) return NextResponse.json({ error: "Use uma URL de veículo do gta5-mods.com." }, { status: 400 });

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);
    const response = await fetch(url.toString(), {
      redirect: "follow",
      cache: "no-store",
      signal: controller.signal,
      headers: { ...GTA5_MODS_FETCH_HEADERS, Accept: "text/html,application/xhtml+xml" },
    }).finally(() => clearTimeout(timeout));
    if (!response.ok) return NextResponse.json({ error: `A página respondeu ${response.status}. Você ainda pode enviar o ZIP manualmente.` }, { status: 502 });
    const html = (await response.text()).slice(0, 2_000_000);
    const canonical = canonicalFromHtml(html, url);
    const downloadUrl = extractDownloadUrl(html, canonical);
    const title = htmlMeta(html, "og:title") || html.match(/<title>([^<]+)<\/title>/i)?.[1]?.trim() || "Veículo GTA5-Mods";
    const image = htmlMeta(html, "og:image");
    const description = htmlMeta(html, "og:description") || htmlMeta(html, "description");
    return NextResponse.json({ ok: true, title, image, description, url: canonical.toString(), downloadUrl: downloadUrl?.toString() || "", canAutoDownload: Boolean(downloadUrl) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error && error.name === "AbortError" ? "O GTA5-Mods demorou para responder. Envie o ZIP manualmente." : "Não foi possível verificar este link." }, { status: 400 });
  }
}
