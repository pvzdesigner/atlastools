const GTA5_HOST = /^(?:www\.)?gta5-mods\.com$/i;
const VEHICLE_PATH = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?vehicles\//i;

export function isGta5ModsVehicleUrl(url: URL) {
  return url.protocol === "https:" && GTA5_HOST.test(url.hostname) && VEHICLE_PATH.test(url.pathname);
}

function decodeHtml(value: string) {
  return value
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x2F;/gi, "/");
}

export function htmlMeta(html: string, key: string) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    new RegExp(`<meta[^>]+property=["']${escaped}["'][^>]+content=["']([^"']+)["']`, "i"),
    new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+property=["']${escaped}["']`, "i"),
    new RegExp(`<meta[^>]+name=["']${escaped}["'][^>]+content=["']([^"']+)["']`, "i"),
  ];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match?.[1]) return decodeHtml(match[1]).trim();
  }
  return "";
}

export function canonicalFromHtml(html: string, fallback: URL) {
  const raw = html.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)/i)?.[1]
    || html.match(/<link[^>]+href=["']([^"']+)["'][^>]+rel=["']canonical["']/i)?.[1]
    || fallback.toString();
  try {
    const url = new URL(decodeHtml(raw), fallback);
    return isGta5ModsVehicleUrl(url) ? url : fallback;
  } catch {
    return fallback;
  }
}

export function extractDownloadUrl(html: string, page: URL) {
  const hrefs = [...html.matchAll(/href=["']([^"']+)["']/gi)].map((match) => decodeHtml(match[1]));
  for (const href of hrefs) {
    if (!/\/download\/\d+(?:[/?#]|$)/i.test(href)) continue;
    try {
      const url = new URL(href, page);
      if (isGta5ModsVehicleUrl(url) && /\/download\/\d+(?:[/?#]|$)/i.test(url.pathname)) return url;
    } catch {
      // Ignore malformed links in third-party HTML.
    }
  }
  return null;
}

export function safeDownloadName(value: string, fallback = "gta5mods_vehicle.zip") {
  const cleaned = value
    .replace(/[\\/\u0000-\u001f<>:"|?*]+/g, "_")
    .replace(/^\.+|\.+$/g, "")
    .slice(0, 150);
  return cleaned || fallback;
}

export function filenameFromHeaders(headers: Headers, finalUrl?: string) {
  const disposition = headers.get("content-disposition") || "";
  const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if (encoded) {
    try { return safeDownloadName(decodeURIComponent(encoded)); } catch { /* fall through */ }
  }
  const plain = disposition.match(/filename=["']?([^"';]+)["']?/i)?.[1]?.trim();
  if (plain) return safeDownloadName(plain);
  if (finalUrl) {
    try {
      const last = new URL(finalUrl).pathname.split("/").filter(Boolean).at(-1) || "";
      if (/\.(zip|oiv|rpf|rar|7z)$/i.test(last)) return safeDownloadName(last);
    } catch { /* ignore */ }
  }
  return "gta5mods_vehicle.zip";
}

export function cookiesFrom(headers: Headers) {
  const extended = headers as Headers & { getSetCookie?: () => string[] };
  const values = extended.getSetCookie?.() || (headers.get("set-cookie") ? [headers.get("set-cookie")!] : []);
  return values.map((value) => value.split(";", 1)[0]).filter(Boolean).join("; ");
}

export const GTA5_MODS_FETCH_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 ATLAS-FiveM-Tools/8.7",
  "Accept-Language": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7",
} as const;
