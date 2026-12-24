import { NextResponse } from "next/server";
import { getVerifiedAccess } from "@/lib/auth/session";
import { enforceRateLimit, hasHumanishClient, isSameOriginRequest, jsonBodySizeAllowed } from "@/lib/security/request";
import { canonicalFromHtml, cookiesFrom, extractDownloadUrl, filenameFromHeaders, GTA5_MODS_FETCH_HEADERS, isGta5ModsVehicleUrl } from "@/lib/gta5mods/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const MAX_DECLARED_BYTES = 320 * 1024 * 1024;

export async function POST(request: Request) {
  try {
    if (!isSameOriginRequest(request) || !hasHumanishClient(request)) return NextResponse.json({ error: "Requisição recusada." }, { status: 403 });
    if (!jsonBodySizeAllowed(request, 8_000)) return NextResponse.json({ error: "Payload muito grande." }, { status: 413 });
    const access = await getVerifiedAccess();
    if (!access) return NextResponse.json({ error: "Sessão inválida." }, { status: 401 });
    if (!(await enforceRateLimit({ request, scope: "gta5mods:download", subject: access.id, limit: 6, windowSeconds: 300 }))) return NextResponse.json({ error: "Muitos downloads. Aguarde alguns minutos." }, { status: 429 });

    const body = await request.json().catch(() => ({}));
    const pageUrl = new URL(String(body?.url || "").trim());
    if (!isGta5ModsVehicleUrl(pageUrl)) return NextResponse.json({ error: "Use uma URL de veículo do gta5-mods.com." }, { status: 400 });

    let downloadUrl: URL | null = /\/download\/\d+(?:[/?#]|$)/i.test(pageUrl.pathname) ? pageUrl : null;
    let referer = pageUrl.toString();
    let cookie = "";

    if (!downloadUrl) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 9_000);
      const pageResponse = await fetch(pageUrl.toString(), {
        redirect: "follow",
        cache: "no-store",
        signal: controller.signal,
        headers: { ...GTA5_MODS_FETCH_HEADERS, Accept: "text/html,application/xhtml+xml" },
      }).finally(() => clearTimeout(timeout));
      if (!pageResponse.ok) return NextResponse.json({ error: `Não foi possível abrir a página (${pageResponse.status}).` }, { status: 502 });
      cookie = cookiesFrom(pageResponse.headers);
      const html = (await pageResponse.text()).slice(0, 2_000_000);
      const canonical = canonicalFromHtml(html, pageUrl);
      referer = canonical.toString();
      downloadUrl = extractDownloadUrl(html, canonical);
    }

    if (!downloadUrl) return NextResponse.json({ error: "O GTA5-Mods não expôs um link de download automático nesta página. Use o ZIP baixado manualmente." }, { status: 422 });

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 270_000);
    const response = await fetch(downloadUrl.toString(), {
      redirect: "follow",
      cache: "no-store",
      signal: controller.signal,
      headers: {
        ...GTA5_MODS_FETCH_HEADERS,
        Accept: "application/octet-stream,application/zip,application/x-rar-compressed,*/*;q=0.8",
        Referer: referer,
        ...(cookie ? { Cookie: cookie } : {}),
      },
    }).finally(() => clearTimeout(timeout));

    if (!response.ok || !response.body) return NextResponse.json({ error: `O download respondeu ${response.status}. Tente baixar o arquivo manualmente e enviar ao RageCore.` }, { status: 502 });
    const contentType = (response.headers.get("content-type") || "application/octet-stream").toLowerCase();
    if (contentType.includes("text/html")) return NextResponse.json({ error: "O GTA5-Mods devolveu uma página em vez do arquivo. Use o download manual desta página." }, { status: 422 });
    const declared = Number(response.headers.get("content-length") || 0);
    if (declared > MAX_DECLARED_BYTES) return NextResponse.json({ error: "O arquivo passa de 320 MB e não é seguro processá-lo por esta rota web." }, { status: 413 });

    const filename = filenameFromHeaders(response.headers, response.url);
    const headers = new Headers();
    headers.set("Content-Type", contentType || "application/octet-stream");
    headers.set("Content-Disposition", `attachment; filename="${filename.replace(/["\\]/g, "_")}"`);
    headers.set("X-Atlas-Filename", filename);
    if (declared > 0) headers.set("Content-Length", String(declared));
    headers.set("Cache-Control", "private, no-store, max-age=0");
    return new Response(response.body, { status: 200, headers });
  } catch (error) {
    const message = error instanceof Error && error.name === "AbortError"
      ? "O download demorou demais. Baixe o arquivo manualmente e envie o ZIP ao RageCore."
      : "Não foi possível baixar este mod automaticamente.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
