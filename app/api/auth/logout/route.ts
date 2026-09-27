import { NextResponse } from "next/server";
import { ACCESS_COOKIE, accessCookieOptions } from "@/lib/auth/session";
import { hasHumanishClient, isSameOriginRequest } from "@/lib/security/request";

export async function POST(request: Request) {
  if (!isSameOriginRequest(request) || !hasHumanishClient(request)) return NextResponse.json({ error: "Requisição recusada." }, { status: 403 });
  const response = NextResponse.json({ ok: true });
  response.cookies.set(ACCESS_COOKIE, "", { ...accessCookieOptions, maxAge: 0 });
  return response;
}
