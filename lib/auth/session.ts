import { cookies } from "next/headers";
import { SignJWT, jwtVerify } from "jose";
import { auth } from "@clerk/nextjs/server";
import { getActiveAccessByClerkUserId, getActiveAccessById, type AccessRecord } from "./database";
import { getSessionSecret } from "./keys";
import { isClerkConfigured } from "@/lib/clerk";

export const ACCESS_COOKIE = "atlas_access";
const SESSION_DURATION_SECONDS = 60 * 60 * 24 * 30;

type SessionClaims = {
  sub: string;
  discordId: string;
  username: string;
  clientName: string;
  version: number;
};

export async function createSessionToken(record: AccessRecord) {
  return new SignJWT({
    discordId: record.discordUserId,
    username: record.discordUsername,
    clientName: record.clientName,
    version: record.sessionVersion,
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(record.id)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_DURATION_SECONDS}s`)
    .setIssuer("atlas-rage-tools")
    .setAudience("atlas-web")
    .sign(getSessionSecret());
}

export const accessCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "strict" as const,
  path: "/",
  maxAge: SESSION_DURATION_SECONDS,
  priority: "high" as const,
};

export async function verifySessionToken(token: string): Promise<SessionClaims | null> {
  try {
    const { payload } = await jwtVerify(token, getSessionSecret(), {
      issuer: "atlas-rage-tools",
      audience: "atlas-web",
    });
    if (
      !payload.sub ||
      typeof payload.discordId !== "string" ||
      typeof payload.username !== "string" ||
      typeof payload.version !== "number"
    ) return null;
    return {
      sub: payload.sub,
      discordId: payload.discordId,
      username: payload.username,
      clientName: typeof payload.clientName === "string" ? payload.clientName : payload.username,
      version: payload.version,
    };
  } catch {
    return null;
  }
}

/**
 * Em produção com Clerk configurado, a sessão Google é a identidade principal.
 * O cookie legado só continua como fallback para ambiente antigo/local sem Clerk.
 */
export async function getVerifiedAccess() {
  if (isClerkConfigured()) {
    const { userId } = await auth();
    if (!userId) return null;
    return getActiveAccessByClerkUserId(userId);
  }

  const cookieStore = await cookies();
  const token = cookieStore.get(ACCESS_COOKIE)?.value;
  if (!token) return null;
  const claims = await verifySessionToken(token);
  if (!claims) return null;
  const record = await getActiveAccessById(claims.sub);
  if (!record || record.sessionVersion !== claims.version || record.discordUserId !== claims.discordId) return null;
  return record;
}
