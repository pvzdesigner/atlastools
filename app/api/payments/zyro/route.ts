import { timingSafeEqual } from "node:crypto";
import { completeSale, claimSale, ensureAccessSchema, getSaleByOrderOrRef, issueAccessKey, planTierLabel } from "@/lib/auth/database";
import { encryptSensitive } from "@/lib/security/crypto";
import { ATLAS_CHECKOUT_URLS, type AtlasPlanTier } from "@/lib/plans";

export const runtime = "nodejs";

function flatValues(value: unknown): unknown[] {
  if (!value || typeof value !== "object") return [value];
  const obj = value as Record<string, unknown>;
  return Object.values(obj).flatMap((item) => flatValues(item));
}

function findString(payload: unknown, keys: string[]) {
  const wanted = new Set(keys.map((key) => key.toLowerCase()));
  const walk = (value: unknown): string | null => {
    if (!value || typeof value !== "object") return null;
    const obj = value as Record<string, unknown>;
    for (const [key, item] of Object.entries(obj)) {
      if (wanted.has(key.toLowerCase()) && (typeof item === "string" || typeof item === "number")) return String(item);
      const nested = walk(item);
      if (nested) return nested;
    }
    return null;
  };
  return walk(payload);
}

function paymentStatus(payload: unknown) {
  const value = findString(payload, ["status", "payment_status", "paymentStatus", "event", "type", "state"]);
  return String(value || "").toLowerCase().replace(/[._-]+/g, " ").trim();
}

function isPaidStatus(status: string) {
  return ["paid", "approved", "completed", "complete", "success", "successful", "succeeded", "confirmed", "payment paid", "payment captured", "payment approved", "order paid"].includes(status);
}

function planFromPayload(payload: unknown): AtlasPlanTier | null {
  const strings = [
    findString(payload, ["checkout_url", "checkoutUrl", "payment_url", "paymentUrl", "product_url", "productUrl"]),
    findString(payload, ["product", "product_name", "productName", "title", "name", "slug", "offer", "offer_id", "offerId"]),
    ...flatValues(payload).filter((value) => typeof value === "string") as string[],
  ].filter(Boolean).map((value) => String(value).toLowerCase());

  if (strings.some((value) => value.includes("checkout-atlas-basic") || /\bbasic\b/.test(value))) return "basic";
  if (strings.some((value) => value.includes("atlas-pro") || /\bpro\b/.test(value))) return "pro";
  if (strings.some((value) => value.includes("checkout-atlas-titan") || /\btitan\b/.test(value))) return "titan";
  return null;
}

function authorized(request: Request) {
  const expected = process.env.ZYRO_WEBHOOK_SECRET?.trim();
  if (!expected) return false;
  const actual = request.headers.get("x-zyro-webhook-secret") || request.headers.get("x-atlas-webhook-secret") || request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || "";
  if (!actual || actual.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(actual), Buffer.from(expected));
}

export async function POST(request: Request) {
  if (!authorized(request)) return Response.json({ ok: false, error: "Webhook não autorizado." }, { status: 401 });
  try {
    const payload = await request.json() as Record<string, unknown>;
    const status = paymentStatus(payload);
    if (!isPaidStatus(status)) return Response.json({ ok: true, ignored: true, status });

    const orderId = findString(payload, ["order_id", "orderId", "transaction_id", "transactionId", "payment_id", "paymentId", "purchase_id", "purchaseId", "reference", "ref_id", "refId", "id"]);
    const customerEmail = findString(payload, ["email", "customer_email", "customerEmail", "buyer_email", "buyerEmail"])?.trim().toLowerCase() || null;
    const customerName = findString(payload, ["customer_name", "customerName", "buyer_name", "buyerName", "name", "full_name", "fullName"])?.trim() || customerEmail || "Cliente RageCore";
    const amountRaw = findString(payload, ["amount", "value", "total", "price"]);
    const amount = amountRaw && Number.isFinite(Number(amountRaw)) ? Number(amountRaw) : null;
    const paymentMethod = findString(payload, ["payment_method", "paymentMethod", "method"]) || null;
    const planTier = planFromPayload(payload);

    if (!orderId) return Response.json({ ok: false, error: "Webhook sem order/transaction id." }, { status: 400 });
    if (!planTier) return Response.json({ ok: false, error: "Não foi possível identificar Basic/Pro/Titan no webhook." }, { status: 400 });

    await ensureAccessSchema();
    const existing = await getSaleByOrderOrRef(orderId, orderId);
    if (existing?.status === "paid" && existing?.key_id) {
      return Response.json({ ok: true, alreadyProcessed: true, orderId, planTier, planLabel: planTierLabel(planTier) });
    }

    const purchaseDiscordId = `purchase:${orderId}`;
    const trackingCode = `zyro:${orderId}`;
    const clientName = customerName.slice(0, 80) || "Cliente RageCore";
    await claimSale({
      orderId,
      refId: orderId,
      trackingCode,
      discordUserId: purchaseDiscordId,
      clientName,
      duration: "30d",
      customerName,
      customerEmail,
      amount,
      paymentMethod,
      paidAt: new Date().toISOString(),
    });

    const saleAfterClaim = await getSaleByOrderOrRef(orderId, orderId);
    if (saleAfterClaim?.status === "paid" && saleAfterClaim?.key_id) {
      return Response.json({ ok: true, alreadyProcessed: true, orderId, planTier });
    }

    const issued = await issueAccessKey(purchaseDiscordId, customerEmail || `zyro_${orderId}`.slice(0, 100), clientName, "30d", planTier);
    await completeSale(orderId, issued.record.id, encryptSensitive(issued.accessKey) || "");

    return Response.json({
      ok: true, generated: true,
      orderId, planTier, planLabel: planTierLabel(planTier),
      keyHint: issued.record.keyHint,
      message: "Pagamento confirmado e key gerada. Use a página de confirmação do RageCore para visualizar a key.",
      checkoutUrls: ATLAS_CHECKOUT_URLS,
    });
  } catch (error) {
    console.error("RageCore Zyro webhook error", error instanceof Error ? error.stack || error.message : "unknown");
    return Response.json({ ok: false, error: error instanceof Error ? error.message.slice(0, 240) : "Falha ao processar webhook." }, { status: 500 });
  }
}
