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

export function generateAccessKey() {
  const bytes = randomBytes(20);
  const groups: string[] = [];
  for (let group = 0; group < 4; group += 1) {
    let part = "";
    for (let index = 0; index < 5; index += 1) {
      part += KEY_ALPHABET[bytes[group * 5 + index] & 31];
    }
    groups.push(part);
  }
  return `ATL-${groups.join("-")}`;
}

export function hashAccessKey(value: string) {
  return createHmac("sha256", requiredSecret("KEY_PEPPER"))
    .update(normalizeAccessKey(value))
    .digest("hex");
}

export function keyHint(value: string) {
  return normalizeAccessKey(value).slice(-5);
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
