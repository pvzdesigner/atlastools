"use client";

import type { AtlasCreditToolId } from "@/lib/plans";

export type ExportChargeResult = {
  ok: boolean;
  cost: number;
  creditsBalance?: number;
  planCreditsBalance?: number;
  packCreditsBalance?: number;
  referralCreditsBalance?: number;
  unlimitedCredits?: boolean;
};

export function activeAtlasTool(): AtlasCreditToolId | null {
  if (typeof document === "undefined") return null;
  const value = document.documentElement.dataset.atlasTool || "";
  return value ? value as AtlasCreditToolId : null;
}

export async function chargeAtlasExport(toolId = activeAtlasTool()): Promise<ExportChargeResult> {
  if (!toolId) {
    const message = "Não foi possível identificar a ferramenta desta exportação.";
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("atlas:credit-error", { detail: { message } }));
    throw new Error(message);
  }
  const response = await fetch("/api/credits/use", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ toolId, event: "export" }),
  });
  const result = await response.json().catch(() => ({ ok: false, cost: 0, error: "O servidor devolveu uma resposta inválida ao validar os créditos." })) as ExportChargeResult & { error?: string };
  if (!response.ok) {
    const message = result.error || "Não foi possível validar os créditos desta exportação.";
    window.dispatchEvent(new CustomEvent("atlas:credit-error", { detail: { message } }));
    throw new Error(message);
  }
  if (typeof result.creditsBalance === "number") {
    window.dispatchEvent(new CustomEvent("atlas:credits", { detail: result }));
  }
  return result;
}

export async function downloadBlobWithCredits(blob: Blob, name: string, toolId = activeAtlasTool()) {
  await chargeAtlasExport(toolId);
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}
