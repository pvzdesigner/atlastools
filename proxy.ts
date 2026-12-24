import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse, type NextRequest } from "next/server";

function normalizeOrigin(value?: string | null) {
  const raw = value?.trim();
  if (!raw || /SEU-DOMINIO|YOUR-DOMAIN|example\.com/i.test(raw)) return null;
  try {
    const candidate = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    return new URL(candidate).origin;
  } catch {
    return null;
  }
}

const authorizedParties = Array.from(new Set([
  normalizeOrigin(process.env.NEXT_PUBLIC_APP_URL),
  "https://atlastools.vercel.app",
  "https://ragecoretools.vercel.app",
  normalizeOrigin(process.env.VERCEL_PROJECT_PRODUCTION_URL),
  normalizeOrigin(process.env.VERCEL_URL),
  ...(process.env.NODE_ENV !== "production" ? ["http://localhost:3000", "http://127.0.0.1:3000"] : []),
].filter((value): value is string => Boolean(value))));

const clerkOptions = authorizedParties.length > 0 ? { authorizedParties } : undefined;

function handleAtlasProxy(request: NextRequest) {
  const rawReferral = request.nextUrl.searchParams.get("ref")?.trim().toUpperCase() || "";
  const referral = /^[A-Z0-9]{8,14}$/.test(rawReferral) ? rawReferral : "";
  let response: NextResponse | undefined;

  if (process.env.NODE_ENV === "production" && request.headers.get("x-forwarded-proto") === "http") {
    const url = request.nextUrl.clone();
    url.protocol = "https:";
    response = NextResponse.redirect(url, 308);
  } else if (referral) {
    response = NextResponse.next();
  }

  if (response && referral) {
    response.cookies.set("atlas_ref", referral, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 30,
    });
  }
  return response;
}

const clerkConfigured = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && process.env.CLERK_SECRET_KEY);

const atlasProxy = clerkConfigured
  ? clerkMiddleware((_auth, request) => handleAtlasProxy(request), clerkOptions)
  : (request: NextRequest) => handleAtlasProxy(request);

export default atlasProxy;

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest|txt|xml)).*)",
    "/(api|trpc)(.*)",
    "/__clerk/(.*)",
  ],
};
