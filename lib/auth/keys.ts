import { createHmac, randomBytes } from "node:crypto";

const KEY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function requiredSecret(name: "KEY_PEPPER" | "SESSION_SECRET") {
  const value = process.env[name];
  if (!value || value.length < 32) {
    throw new Error(`${name} precisa ter pelo menos 32 caracteres.`);
  }
  return value;
}

export function normalizeAccessKey(value: string) {
  return value
    .normalize("NFKC")
    .trim()
    .toUpperCase()
    .replace(/[‐‑‒–—−]/g, "-")
    .replace(/[\s\u200B-\u200D\uFEFF]+/g, "");
}

/** Formato atual das keys: RAGECORE-XXXX-XXXXX-XXXX (65 bits aleatórios). */
const KEY_GROUPS = [4, 5, 4] as const;
const CURRENT_KEY_PATTERN = /^RAGECORE-[A-Z2-9]{4}-[A-Z2-9]{5}-[A-Z2-9]{4}$/;
/** Keys emitidas antes da marca RageCore. Continuam válidas até o próprio vencimento. */
const LEGACY_KEY_PATTERN = /^ATL-[A-Z2-9]{5}(?:-[A-Z2-9]{5}){3}$/;

export function isAccessKeyFormat(value: string) {
  const key = normalizeAccessKey(value);
  return CURRENT_KEY_PATTERN.test(key) || LEGACY_KEY_PATTERN.test(key);
}

export function generateAccessKey(): string {
  const bytes = randomBytes(KEY_GROUPS.reduce((sum, size) => sum + size, 0));
  let cursor = 0;
  const groups = KEY_GROUPS.map((size) => {
    let part = "";
    for (let index = 0; index < size; index += 1) part += KEY_ALPHABET[bytes[cursor++] & 31];
    return part;
  });
  // "FREE" é o marcador interno de conta gratuita em key_hint; nunca pode ser o final de uma key.
  if (groups[groups.length - 1] === "FREE") return generateAccessKey();
  return ["RAGECORE", ...groups].join("-");
}

export function hashAccessKey(value: string) {
  return createHmac("sha256", requiredSecret("KEY_PEPPER"))
    .update(normalizeAccessKey(value))
    .digest("hex");
}

export function keyHint(value: string) {
  return normalizeAccessKey(value).split("-").pop()!.slice(-5);
}

export function hashRateLimitIdentity(value: string) {
  return createHmac("sha256", requiredSecret("KEY_PEPPER"))
    .update(`rate-limit:${value}`)
    .digest("hex");
}

export function getSessionSecret() {
  return new TextEncoder().encode(requiredSecret("SESSION_SECRET"));
}

export function isAccessConfigured() {
  const databaseUrl = process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.POSTGRES_URL_NON_POOLING || process.env.NEON_DATABASE_URL;
  // Clerk é a identidade principal nas versões atuais. SESSION_SECRET é usado apenas
  // pelo cookie legado e não deve derrubar /gerarkey nem o vínculo Google + key.
  return Boolean(
    databaseUrl &&
      process.env.KEY_PEPPER &&
      process.env.KEY_PEPPER.length >= 32,
  );
}
