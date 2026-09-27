import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";

const PREFIX = "atlasv1";

function keyFrom(source: string) {
  return createHash("sha256").update(`atlas-data:${source}`).digest();
}

function encryptionKey() {
  const source = process.env.DATA_ENCRYPTION_KEY || process.env.KEY_PEPPER;
  if (!source || source.length < 32) throw new Error("DATA_ENCRYPTION_KEY/KEY_PEPPER precisa ter pelo menos 32 caracteres.");
  return keyFrom(source);
}

function decryptionKeys() {
  const keys: Buffer[] = [];
  for (const source of [process.env.DATA_ENCRYPTION_KEY, process.env.KEY_PEPPER]) {
    if (source && source.length >= 32) {
      const key = keyFrom(source);
      if (!keys.some((existing) => existing.equals(key))) keys.push(key);
    }
  }
  return keys;
}

export function encryptSensitive(value: string | null | undefined) {
  const text = String(value || "").trim();
  if (!text) return null;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [PREFIX, iv.toString("base64url"), tag.toString("base64url"), encrypted.toString("base64url")].join(":");
}

export function decryptSensitive(value: string | null | undefined) {
  const text = String(value || "");
  if (!text) return null;
  const parts = text.split(":");
  if (parts.length !== 4 || parts[0] !== PREFIX) return null;
  const iv = Buffer.from(parts[1], "base64url");
  const tag = Buffer.from(parts[2], "base64url");
  const encrypted = Buffer.from(parts[3], "base64url");
  for (const key of decryptionKeys()) {
    try {
      const decipher = createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
    } catch {
      // Tenta a chave anterior para permitir rotação de DATA_ENCRYPTION_KEY.
    }
  }
  return null;
}

export function safeEqualText(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
