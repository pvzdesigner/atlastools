import { decryptSensitive } from "@/lib/security/crypto";
import { getSaleByOrderOrRef } from "@/lib/auth/database";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const orderId = url.searchParams.get("order")?.trim() || "";
  const email = url.searchParams.get("email")?.trim().toLowerCase() || "";
  if (!orderId || !email) return Response.json({ ok: false, error: "Informe o pedido e o e-mail usado no checkout." }, { status: 400 });

  try {
    const sale = await getSaleByOrderOrRef(orderId, orderId);
    if (!sale) return Response.json({ ok: true, status: "waiting" });
    const storedEmail = decryptSensitive(sale.customer_email_ciphertext ? String(sale.customer_email_ciphertext) : null)?.trim().toLowerCase() || "";
    if (!storedEmail || storedEmail !== email) return Response.json({ ok: false, error: "E-mail não corresponde ao pedido." }, { status: 403 });
    if (sale.status !== "paid" || !sale.key_ciphertext) return Response.json({ ok: true, status: sale.status || "processing" });
    const accessKey = decryptSensitive(String(sale.key_ciphertext));
    if (!accessKey) return Response.json({ ok: false, error: "A key não pôde ser recuperada." }, { status: 500 });
    return Response.json({ ok: true, status: "paid", key: accessKey, delivered: Boolean(sale.delivered_at) });
  } catch (error) {
    console.error("RageCore Zyro status error", error instanceof Error ? error.message : "unknown");
    return Response.json({ ok: false, error: "Não foi possível consultar o pedido." }, { status: 500 });
  }
}
