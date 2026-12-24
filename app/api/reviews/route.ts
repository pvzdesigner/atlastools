import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import {
  deleteReview,
  getActiveAccessByClerkUserId,
  listPublishedReviews,
  listReviewsForModeration,
  setReviewApproval,
  upsertReviewForAccess,
} from "@/lib/auth/database";
import { isReviewModerator } from "@/lib/security/admin";
import { enforceRateLimit, hasHumanishClient, isSameOriginRequest, jsonBodySizeAllowed } from "@/lib/security/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const REVIEW_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function publicReview(review: Awaited<ReturnType<typeof listPublishedReviews>>[number], moderation = false) {
  return {
    id: review.id,
    displayName: review.displayName.slice(0, 80),
    planTier: review.planTier,
    rating: review.rating,
    body: review.body.slice(0, 420),
    createdAt: review.createdAt,
    ...(moderation ? { approved: review.approved } : {}),
  };
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const moderationRequested = url.searchParams.get("moderation") === "1";
    const canModerate = moderationRequested ? await isReviewModerator() : false;
    const reviews = canModerate ? await listReviewsForModeration(100) : await listPublishedReviews(72);
    const published = reviews.filter((review) => review.approved);
    const count = published.length;
    const average = count ? published.reduce((sum, review) => sum + review.rating, 0) / count : 0;
    return NextResponse.json({
      reviews: reviews.map((review) => publicReview(review, canModerate)),
      count,
      average: Number(average.toFixed(1)),
      canModerate,
    }, { headers: { "Cache-Control": "no-store, private", "X-Content-Type-Options": "nosniff" } });
  } catch (error) {
    console.error("RageCore reviews list error", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ reviews: [], count: 0, average: 0, error: "Avaliações indisponíveis." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    if (!isSameOriginRequest(request) || !hasHumanishClient(request)) return NextResponse.json({ error: "Requisição recusada." }, { status: 403 });
    if (!jsonBodySizeAllowed(request, 12_000)) return NextResponse.json({ error: "Payload muito grande." }, { status: 413 });
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: "Entre com Google para avaliar." }, { status: 401 });
    if (!(await enforceRateLimit({ request, scope: "review:create", subject: userId, limit: 5, windowSeconds: 600 }))) {
      return NextResponse.json({ error: "Muitas tentativas. Aguarde alguns minutos." }, { status: 429 });
    }
    const access = await getActiveAccessByClerkUserId(userId);
    if (!access) return NextResponse.json({ error: "Uma licença RageCore ativa é necessária para avaliar." }, { status: 403 });

    const payload = await request.json().catch(() => null) as { rating?: unknown; body?: unknown } | null;
    const rating = Number(payload?.rating);
    const text = typeof payload?.body === "string" ? payload.body.replace(/[\u0000-\u001F\u007F]/g, " ").trim() : "";
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return NextResponse.json({ error: "Escolha de 1 a 5 estrelas." }, { status: 400 });
    if (text.length < 8 || text.length > 420) return NextResponse.json({ error: "A avaliação deve ter entre 8 e 420 caracteres." }, { status: 400 });

    const review = await upsertReviewForAccess(access, userId, rating, text);
    return NextResponse.json({ ok: true, review: publicReview(review) });
  } catch (error) {
    console.error("RageCore review create error", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: "Não foi possível publicar sua avaliação." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    if (!isSameOriginRequest(request) || !hasHumanishClient(request)) return NextResponse.json({ error: "Requisição recusada." }, { status: 403 });
    const { userId } = await auth();
    if (!userId || !(await isReviewModerator())) return NextResponse.json({ error: "Sem permissão." }, { status: 403 });
    if (!(await enforceRateLimit({ request, scope: "review:moderate", subject: userId, limit: 40, windowSeconds: 60 }))) return NextResponse.json({ error: "Limite temporário atingido." }, { status: 429 });
    const payload = await request.json().catch(() => null) as { id?: unknown; approved?: unknown } | null;
    const id = typeof payload?.id === "string" ? payload.id.trim() : "";
    if (!REVIEW_ID.test(id) || typeof payload?.approved !== "boolean") return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
    const review = await setReviewApproval(id, payload.approved);
    if (!review) return NextResponse.json({ error: "Avaliação não encontrada." }, { status: 404 });
    return NextResponse.json({ ok: true, review: publicReview(review, true) });
  } catch (error) {
    console.error("RageCore review moderation error", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: "Não foi possível alterar a avaliação." }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    if (!isSameOriginRequest(request) || !hasHumanishClient(request)) return NextResponse.json({ error: "Requisição recusada." }, { status: 403 });
    const { userId } = await auth();
    if (!userId || !(await isReviewModerator())) return NextResponse.json({ error: "Sem permissão." }, { status: 403 });
    if (!(await enforceRateLimit({ request, scope: "review:delete", subject: userId, limit: 20, windowSeconds: 60 }))) return NextResponse.json({ error: "Limite temporário atingido." }, { status: 429 });
    const payload = await request.json().catch(() => null) as { id?: unknown } | null;
    const id = typeof payload?.id === "string" ? payload.id.trim() : "";
    if (!REVIEW_ID.test(id)) return NextResponse.json({ error: "ID inválido." }, { status: 400 });
    const removed = await deleteReview(id);
    return NextResponse.json({ ok: removed });
  } catch (error) {
    console.error("RageCore review delete error", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: "Não foi possível remover a avaliação." }, { status: 500 });
  }
}
