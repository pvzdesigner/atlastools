import { hashRateLimitIdentity } from "@/lib/auth/keys";
import { consumeRateLimit } from "@/lib/auth/database";

export function requestIp(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || request.headers.get("x-real-ip") || "unknown";
}

export function isSameOriginRequest(request: Request) {
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return true;
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") || request.headers.get("host");
  if (!origin || !host) return false;
  try {
    const url = new URL(origin);
    return url.host === host;
  } catch {
    return false;
  }
}

export function hasHumanishClient(request: Request) {
  const agent = request.headers.get("user-agent") || "";
  return agent.length >= 8 && agent.length <= 512;
}

export async function enforceRateLimit(input: {
  request: Request;
  scope: string;
  subject?: string;
  limit: number;
  windowSeconds: number;
}) {
  const identity = `${input.scope}:${input.subject || requestIp(input.request)}`;
  const digest = hashRateLimitIdentity(identity);
  return consumeRateLimit(digest, input.limit, input.windowSeconds);
}

export function jsonBodySizeAllowed(request: Request, maxBytes = 32_000) {
  const length = Number(request.headers.get("content-length") || "0");
  return !Number.isFinite(length) || length <= 0 || length <= maxBytes;
}
