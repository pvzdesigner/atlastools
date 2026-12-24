import { consumeCredits } from "@/lib/auth/database";
import { getVerifiedAccess } from "@/lib/auth/session";
import { ATLAS_TOOL_CREDIT_COSTS, canUseTool, creditCostForTool, minimumPlanLabel, type AtlasCreditToolId } from "@/lib/plans";
import { enforceRateLimit, hasHumanishClient, isSameOriginRequest, jsonBodySizeAllowed } from "@/lib/security/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    if (!isSameOriginRequest(request) || !hasHumanishClient(request)) return Response.json({ error: "Requisição recusada." }, { status: 403 });
    if (!jsonBodySizeAllowed(request, 8_000)) return Response.json({ error: "Payload muito grande." }, { status: 413 });
    const body = await request.json() as { toolId?: string; event?: string };
    const rawToolId = String(body.toolId || "");
    if (!rawToolId || !(rawToolId in ATLAS_TOOL_CREDIT_COSTS)) {
      return Response.json({ error: "Ferramenta inválida." }, { status: 400 });
    }
    if (body.event !== "export") {
      return Response.json({ error: "Créditos só podem ser consumidos em uma exportação." }, { status: 400 });
    }
    const toolId = rawToolId as AtlasCreditToolId;
    const localDevBypass = process.env.NODE_ENV !== "production" && process.env.ATLAS_LOCAL_DEV_BYPASS === "1";
    if (localDevBypass) {
      return Response.json({ ok: true, cost: 0, charged: false, creditsBalance: -1, planCreditsBalance: -1, packCreditsBalance: 0, referralCreditsBalance: 0, unlimitedCredits: true });
    }

    const access = await getVerifiedAccess();
    if (!access) return Response.json({ error: "Sessão inválida." }, { status: 401 });
    if (!(await enforceRateLimit({ request, scope: "credits:export", subject: access.id, limit: 60, windowSeconds: 60 }))) return Response.json({ error: "Muitas exportações em sequência. Aguarde um instante." }, { status: 429 });

    if (!canUseTool(access.planTier, toolId)) {
      return Response.json({
        error: `${minimumPlanLabel(toolId)} ou superior é necessário para exportar nesta ferramenta.`,
        locked: true,
        minimumPlan: minimumPlanLabel(toolId),
      }, { status: 403 });
    }

    const cost = creditCostForTool(toolId, access.planTier);
    const result = await consumeCredits(access.id, cost, `export:${toolId}`);
    if (!result.ok) {
      return Response.json({
        error: `Créditos insuficientes para esta exportação (${cost} cr).`,
        creditsBalance: result.balance,
        planCreditsBalance: result.planBalance,
        packCreditsBalance: result.packBalance,
        referralCreditsBalance: result.referralBalance,
        cost,
      }, { status: 402 });
    }

    return Response.json({
      ok: true,
      cost,
      charged: cost > 0,
      creditsBalance: result.balance,
      planCreditsBalance: result.planBalance,
      packCreditsBalance: result.packBalance,
      referralCreditsBalance: result.referralBalance,
      unlimitedCredits: result.unlimited,
    });
  } catch (error) {
    console.error("RageCore credits export error", error instanceof Error ? error.message : "unknown");
    return Response.json({ error: "Não foi possível validar os créditos da exportação." }, { status: 500 });
  }
}
