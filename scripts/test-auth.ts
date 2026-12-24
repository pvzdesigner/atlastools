import nacl from "tweetnacl";
import { isAccessKeyFormat, generateAccessKey, hashAccessKey, keyHint, normalizeAccessKey } from "../lib/auth/keys";
import { verifyDiscordSignature } from "../lib/discord/verify";

process.env.KEY_PEPPER = "test-key-pepper-with-at-least-thirty-two-characters";
process.env.SESSION_SECRET = "test-session-secret-with-at-least-thirty-two-chars";

const keys = new Set<string>();
for (let index = 0; index < 500; index += 1) {
  const key = generateAccessKey();
  if (!/^RAGECORE-[A-Z2-9]{4}-[A-Z2-9]{5}-[A-Z2-9]{4}$/.test(key)) throw new Error(`Formato inválido: ${key}`);
  if (keys.has(key)) throw new Error("Key duplicada no teste.");
  if (keyHint(key).length !== 4) throw new Error("Hint inválido.");
  if (!isAccessKeyFormat(key)) throw new Error("Key nova recusada.");
  if (!isAccessKeyFormat("ATL-ABCDE-FGHJK-LMNPQ-RSTUV") || keyHint("ATL-ABCDE-FGHJK-LMNPQ-RSTUV") !== "RSTUV") throw new Error("Key antiga recusada.");
  if (isAccessKeyFormat("RAGECORE-ABC-DEFGH-JKLM")) throw new Error("Formato inválido aceito.");
  keys.add(key);
}

const sample = [...keys][0];
if (hashAccessKey(sample) !== hashAccessKey(`  ${sample.toLowerCase()}  `)) {
  throw new Error("Normalização ou HMAC inconsistente.");
}
if (normalizeAccessKey(` ${sample.toLowerCase()} `) !== sample) throw new Error("Normalização inválida.");

const pair = nacl.sign.keyPair();
process.env.DISCORD_PUBLIC_KEY = Buffer.from(pair.publicKey).toString("hex");
const timestamp = Math.floor(Date.now() / 1000).toString();
const body = JSON.stringify({ type: 1 });
const signature = nacl.sign.detached(new TextEncoder().encode(timestamp + body), pair.secretKey);
const signatureHex = Buffer.from(signature).toString("hex");

if (!verifyDiscordSignature(body, signatureHex, timestamp)) throw new Error("Assinatura válida foi rejeitada.");
if (verifyDiscordSignature(`${body}x`, signatureHex, timestamp)) throw new Error("Assinatura adulterada foi aceita.");
if (verifyDiscordSignature(body, signatureHex, String(Number(timestamp) - 301))) throw new Error("Assinatura expirada foi aceita.");
if (verifyDiscordSignature(body, "zz", timestamp)) throw new Error("Assinatura malformada foi aceita.");
if (verifyDiscordSignature(body, null, timestamp)) throw new Error("Assinatura ausente foi aceita.");

console.log(`Auth OK: ${keys.size} keys únicas, HMAC estável e assinatura Discord validada.`);
