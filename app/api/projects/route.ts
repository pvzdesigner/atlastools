import { NextResponse } from "next/server";
import { getVerifiedAccess } from "@/lib/auth/session";
import { listAtlasProjects, saveAtlasProject } from "@/lib/auth/database";
import { enforceRateLimit, hasHumanishClient, isSameOriginRequest, jsonBodySizeAllowed } from "@/lib/security/request";
import { migrateClothingProject } from "@/lib/clothing-studio";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const access = await getVerifiedAccess();
  if (!access) return NextResponse.json({ error: "Sessão inválida." }, { status: 401 });
  const url = new URL(request.url);
  const requestedKind = url.searchParams.get("kind") || undefined;
  const requestedMigration = requestedKind ? migrateClothingProject(requestedKind, {}) : null;
  const clothingRequest = requestedMigration?.kind === "clothing-studio";
  const projects = await listAtlasProjects(access.id, clothingRequest ? undefined : requestedKind);
  const migrated = projects.map((project) => {
    const migration = migrateClothingProject(String(project.kind || ""), project.payload);
    return migration.kind === "clothing-studio" ? { ...project, kind: migration.kind, payload: migration.payload } : project;
  }).filter((project) => !clothingRequest || project.kind === "clothing-studio");
  return NextResponse.json({ projects: migrated }, { headers: { "Cache-Control": "no-store, private" } });
}

export async function POST(request: Request) {
  try {
    if (!isSameOriginRequest(request) || !hasHumanishClient(request)) return NextResponse.json({ error: "Requisição recusada." }, { status: 403 });
    if (!jsonBodySizeAllowed(request, 120_000)) return NextResponse.json({ error: "Projeto grande demais." }, { status: 413 });
    const access = await getVerifiedAccess();
    if (!access) return NextResponse.json({ error: "Sessão inválida." }, { status: 401 });
    if (!(await enforceRateLimit({ request, scope: "project:save", subject: access.id, limit: 20, windowSeconds: 300 }))) return NextResponse.json({ error: "Muitos saves em pouco tempo." }, { status: 429 });
    const body = await request.json().catch(() => null) as { kind?: unknown; name?: unknown; payload?: unknown } | null;
    const kind = typeof body?.kind === "string" ? body.kind : "";
    const name = typeof body?.name === "string" ? body.name : "";
    if (!kind || !name) return NextResponse.json({ error: "Nome e tipo são obrigatórios." }, { status: 400 });
    const migration = migrateClothingProject(kind, body?.payload ?? {});
    const project = await saveAtlasProject(access.id, migration.kind, name, migration.payload);
    return NextResponse.json({ ok: true, project });
  } catch (error) {
    console.error("RageCore project save", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: "Não foi possível salvar o projeto." }, { status: 500 });
  }
}
