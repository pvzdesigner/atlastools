import { createHash, randomBytes, randomUUID } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import { decryptSensitive, encryptSensitive } from "@/lib/security/crypto";

type SqlClient = ReturnType<typeof neon>;

export type AtlasLinkState = {
  connected: boolean;
  deviceId: string | null;
  deviceName: string | null;
  pluginVersion: string | null;
  documentId: string | null;
  documentName: string | null;
  width: number | null;
  height: number | null;
  historyState: number | null;
  previewDataUrl: string | null;
  textureName: string | null;
  revision: number;
  lastSeenAt: string | null;
};

let sqlClient: SqlClient | null = null;
let schemaPromise: Promise<void> | null = null;

function getSql() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL não configurada.");
  if (!sqlClient) sqlClient = neon(databaseUrl);
  return sqlClient;
}

function digest(value: string) {
  const pepper = process.env.KEY_PEPPER || process.env.DATA_ENCRYPTION_KEY || "atlas-link-dev";
  return createHash("sha256").update(`atlas-link:${pepper}:${value}`).digest("hex");
}

function pairCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = randomBytes(8);
  const chunks: string[] = [];
  for (let i = 0; i < 8; i++) chunks.push(alphabet[bytes[i] % alphabet.length]);
  return `${chunks.slice(0, 4).join("")}-${chunks.slice(4).join("")}`;
}

function pluginToken() {
  return `ATL_${randomBytes(32).toString("base64url")}`;
}

export function ensureAtlasLinkSchema() {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      const sql = getSql();
      await sql`
        CREATE TABLE IF NOT EXISTS atlas_link_pairs (
          id TEXT PRIMARY KEY,
          code TEXT UNIQUE NOT NULL,
          pair_secret_digest TEXT NOT NULL,
          access_key_id TEXT,
          device_id TEXT NOT NULL,
          device_name TEXT NOT NULL,
          plugin_version TEXT NOT NULL,
          token_digest TEXT,
          token_ciphertext TEXT,
          claimed_at TIMESTAMPTZ,
          expires_at TIMESTAMPTZ NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`CREATE INDEX IF NOT EXISTS atlas_link_pairs_code_idx ON atlas_link_pairs(code)`;
      await sql`CREATE INDEX IF NOT EXISTS atlas_link_pairs_token_idx ON atlas_link_pairs(token_digest)`;
      await sql`CREATE INDEX IF NOT EXISTS atlas_link_pairs_access_idx ON atlas_link_pairs(access_key_id, updated_at DESC)`;

      await sql`
        CREATE TABLE IF NOT EXISTS atlas_link_state (
          access_key_id TEXT PRIMARY KEY,
          device_id TEXT NOT NULL,
          device_name TEXT NOT NULL,
          plugin_version TEXT NOT NULL,
          document_id TEXT,
          document_name TEXT,
          texture_name TEXT,
          width INTEGER,
          height INTEGER,
          history_state INTEGER,
          preview_data_url TEXT,
          revision BIGINT NOT NULL DEFAULT 0,
          last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`ALTER TABLE atlas_link_state ADD COLUMN IF NOT EXISTS document_id TEXT`;
      await sql`CREATE INDEX IF NOT EXISTS atlas_link_state_seen_idx ON atlas_link_state(last_seen_at DESC)`;

      await sql`
        CREATE TABLE IF NOT EXISTS atlas_link_documents (
          id TEXT PRIMARY KEY,
          access_key_id TEXT NOT NULL,
          name TEXT NOT NULL,
          texture_name TEXT,
          width INTEGER NOT NULL,
          height INTEGER NOT NULL,
          texture_parts INTEGER NOT NULL,
          uv_parts INTEGER NOT NULL,
          committed BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`CREATE INDEX IF NOT EXISTS atlas_link_documents_access_idx ON atlas_link_documents(access_key_id, created_at DESC)`;
      await sql`
        CREATE TABLE IF NOT EXISTS atlas_link_document_parts (
          document_id TEXT NOT NULL,
          access_key_id TEXT NOT NULL,
          kind TEXT NOT NULL,
          part_index INTEGER NOT NULL,
          payload TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (document_id, kind, part_index)
        )
      `;
      await sql`CREATE INDEX IF NOT EXISTS atlas_link_document_parts_access_idx ON atlas_link_document_parts(access_key_id, document_id)`;

      await sql`
        CREATE TABLE IF NOT EXISTS atlas_link_commands (
          seq BIGSERIAL PRIMARY KEY,
          id TEXT UNIQUE NOT NULL,
          access_key_id TEXT NOT NULL,
          command TEXT NOT NULL,
          payload JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`CREATE INDEX IF NOT EXISTS atlas_link_commands_access_seq_idx ON atlas_link_commands(access_key_id, seq)`;

      await sql`ALTER TABLE atlas_link_pairs ENABLE ROW LEVEL SECURITY`;
      await sql`ALTER TABLE atlas_link_state ENABLE ROW LEVEL SECURITY`;
      await sql`ALTER TABLE atlas_link_commands ENABLE ROW LEVEL SECURITY`;
      await sql`ALTER TABLE atlas_link_documents ENABLE ROW LEVEL SECURITY`;
      await sql`ALTER TABLE atlas_link_document_parts ENABLE ROW LEVEL SECURITY`;
      await sql`REVOKE ALL ON TABLE atlas_link_pairs, atlas_link_state, atlas_link_commands, atlas_link_documents, atlas_link_document_parts FROM PUBLIC`;
    })().catch((error) => {
      schemaPromise = null;
      throw error;
    });
  }
  return schemaPromise;
}

export async function startAtlasLinkPair(input: { deviceId: string; deviceName: string; pluginVersion: string }) {
  await ensureAtlasLinkSchema();
  const sql = getSql();
  const id = randomUUID();
  const code = pairCode();
  const secret = randomBytes(24).toString("base64url");
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  await sql`
    INSERT INTO atlas_link_pairs (id, code, pair_secret_digest, device_id, device_name, plugin_version, expires_at)
    VALUES (${id}, ${code}, ${digest(secret)}, ${input.deviceId}, ${input.deviceName}, ${input.pluginVersion}, ${expiresAt})
  `;
  return { id, code, secret, expiresAt };
}

export async function claimAtlasLinkPair(accessKeyId: string, rawCode: string) {
  await ensureAtlasLinkSchema();
  const sql = getSql();
  const code = rawCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^(.{4})(.{4})$/, "$1-$2");
  const rows = await sql`
    SELECT id, code, device_id, device_name, plugin_version, claimed_at, expires_at
    FROM atlas_link_pairs
    WHERE code = ${code}
    LIMIT 1
  ` as unknown as Record<string, unknown>[];
  const row = rows[0];
  if (!row) throw new Error("Código de conexão não encontrado.");
  if (new Date(String(row.expires_at)).getTime() <= Date.now()) throw new Error("Esse código expirou. Gere outro no Photoshop.");
  if (row.claimed_at) throw new Error("Esse código já foi usado. Gere outro no Photoshop.");
  const token = pluginToken();
  const tokenCiphertext = encryptSensitive(token);
  if (!tokenCiphertext) throw new Error("Não foi possível proteger o token do plugin.");
  await sql`
    UPDATE atlas_link_pairs
    SET access_key_id = ${accessKeyId}, token_digest = ${digest(token)}, token_ciphertext = ${tokenCiphertext}, claimed_at = NOW(), updated_at = NOW()
    WHERE id = ${String(row.id)}
  `;
  return {
    code: String(row.code),
    deviceId: String(row.device_id),
    deviceName: String(row.device_name),
    pluginVersion: String(row.plugin_version),
  };
}

export async function getAtlasLinkPairStatus(pairId: string, secret: string) {
  await ensureAtlasLinkSchema();
  const sql = getSql();
  const rows = await sql`
    SELECT id, pair_secret_digest, access_key_id, token_ciphertext, device_name, plugin_version, expires_at
    FROM atlas_link_pairs
    WHERE id = ${pairId}
    LIMIT 1
  ` as unknown as Record<string, unknown>[];
  const row = rows[0];
  if (!row || String(row.pair_secret_digest) !== digest(secret)) return { status: "invalid" as const };
  if (new Date(String(row.expires_at)).getTime() <= Date.now() && !row.access_key_id) return { status: "expired" as const };
  if (!row.access_key_id || !row.token_ciphertext) return { status: "waiting" as const };
  const token = decryptSensitive(String(row.token_ciphertext));
  if (!token) return { status: "invalid" as const };
  return {
    status: "connected" as const,
    token,
    deviceName: String(row.device_name || "Photoshop"),
    pluginVersion: String(row.plugin_version || "1.0.0"),
  };
}

export async function accessForAtlasLinkToken(token: string) {
  await ensureAtlasLinkSchema();
  const sql = getSql();
  const rows = await sql`
    SELECT access_key_id, device_id, device_name, plugin_version
    FROM atlas_link_pairs
    WHERE token_digest = ${digest(token)} AND access_key_id IS NOT NULL
    ORDER BY claimed_at DESC
    LIMIT 1
  ` as unknown as Record<string, unknown>[];
  const row = rows[0];
  if (!row) return null;
  return {
    accessKeyId: String(row.access_key_id),
    deviceId: String(row.device_id),
    deviceName: String(row.device_name),
    pluginVersion: String(row.plugin_version),
  };
}

export async function pushAtlasLinkState(input: {
  accessKeyId: string;
  deviceId: string;
  deviceName: string;
  pluginVersion: string;
  documentId?: string | null;
  documentName?: string | null;
  textureName?: string | null;
  width?: number | null;
  height?: number | null;
  historyState?: number | null;
  previewDataUrl?: string | null;
  clearDocument?: boolean;
}) {
  await ensureAtlasLinkSchema();
  const sql = getSql();
  const hasPreview = Boolean(input.previewDataUrl);
  const clearDocument = Boolean(input.clearDocument);
  await sql`
    INSERT INTO atlas_link_state (
      access_key_id, device_id, device_name, plugin_version, document_id, document_name, texture_name,
      width, height, history_state, preview_data_url, revision, last_seen_at, updated_at
    ) VALUES (
      ${input.accessKeyId}, ${input.deviceId}, ${input.deviceName}, ${input.pluginVersion},
      ${clearDocument ? null : input.documentId || null}, ${clearDocument ? null : input.documentName || null}, ${input.textureName || null}, ${clearDocument ? null : input.width || null}, ${clearDocument ? null : input.height || null},
      ${clearDocument ? null : input.historyState ?? null}, ${clearDocument ? null : input.previewDataUrl || null}, ${hasPreview || clearDocument ? 1 : 0}, NOW(), NOW()
    )
    ON CONFLICT (access_key_id) DO UPDATE SET
      device_id = EXCLUDED.device_id,
      device_name = EXCLUDED.device_name,
      plugin_version = EXCLUDED.plugin_version,
      document_id = CASE WHEN ${clearDocument} THEN NULL ELSE COALESCE(EXCLUDED.document_id, atlas_link_state.document_id) END,
      document_name = CASE WHEN ${clearDocument} THEN NULL ELSE COALESCE(EXCLUDED.document_name, atlas_link_state.document_name) END,
      texture_name = COALESCE(EXCLUDED.texture_name, atlas_link_state.texture_name),
      width = CASE WHEN ${clearDocument} THEN NULL ELSE COALESCE(EXCLUDED.width, atlas_link_state.width) END,
      height = CASE WHEN ${clearDocument} THEN NULL ELSE COALESCE(EXCLUDED.height, atlas_link_state.height) END,
      history_state = CASE WHEN ${clearDocument} THEN NULL ELSE COALESCE(EXCLUDED.history_state, atlas_link_state.history_state) END,
      preview_data_url = CASE WHEN ${clearDocument} THEN NULL ELSE COALESCE(EXCLUDED.preview_data_url, atlas_link_state.preview_data_url) END,
      revision = atlas_link_state.revision + CASE WHEN ${hasPreview || clearDocument} THEN 1 ELSE 0 END,
      last_seen_at = NOW(),
      updated_at = NOW()
  `;
}

export async function touchAtlasLinkState(input: {
  accessKeyId: string;
  deviceId: string;
  deviceName: string;
  pluginVersion: string;
}) {
  await ensureAtlasLinkSchema();
  const sql = getSql();
  await sql`
    INSERT INTO atlas_link_state (access_key_id, device_id, device_name, plugin_version, revision, last_seen_at, updated_at)
    VALUES (${input.accessKeyId}, ${input.deviceId}, ${input.deviceName}, ${input.pluginVersion}, 0, NOW(), NOW())
    ON CONFLICT (access_key_id) DO UPDATE SET
      device_id = EXCLUDED.device_id,
      device_name = EXCLUDED.device_name,
      plugin_version = EXCLUDED.plugin_version,
      last_seen_at = NOW(),
      updated_at = NOW()
  `;
}

export async function getAtlasLinkState(accessKeyId: string, afterRevision = -1): Promise<AtlasLinkState> {
  await ensureAtlasLinkSchema();
  const sql = getSql();
  const rows = await sql`
    SELECT device_id, device_name, plugin_version, document_id, document_name, texture_name, width, height,
           history_state, CASE WHEN revision > ${Math.max(-1, Math.floor(afterRevision))} THEN preview_data_url ELSE NULL END AS preview_data_url, revision, last_seen_at
    FROM atlas_link_state
    WHERE access_key_id = ${accessKeyId}
    LIMIT 1
  ` as unknown as Record<string, unknown>[];
  const row = rows[0];
  if (!row) return {
    connected: false,
    deviceId: null,
    deviceName: null,
    pluginVersion: null,
    documentId: null,
    documentName: null,
    width: null,
    height: null,
    historyState: null,
    previewDataUrl: null,
    textureName: null,
    revision: 0,
    lastSeenAt: null,
  };
  const lastSeenAt = row.last_seen_at ? new Date(String(row.last_seen_at)).toISOString() : null;
  const connected = Boolean(lastSeenAt && Date.now() - new Date(lastSeenAt).getTime() < 12_000);
  return {
    connected,
    deviceId: String(row.device_id || "") || null,
    deviceName: String(row.device_name || "") || null,
    pluginVersion: String(row.plugin_version || "") || null,
    documentId: String(row.document_id || "") || null,
    documentName: String(row.document_name || "") || null,
    width: row.width == null ? null : Number(row.width),
    height: row.height == null ? null : Number(row.height),
    historyState: row.history_state == null ? null : Number(row.history_state),
    previewDataUrl: String(row.preview_data_url || "") || null,
    textureName: String(row.texture_name || "") || null,
    revision: Number(row.revision || 0),
    lastSeenAt,
  };
}


export type AtlasLinkDocumentKind = "texture" | "uv";

export async function createAtlasLinkDocument(accessKeyId: string, input: {
  name: string;
  textureName?: string | null;
  width: number;
  height: number;
  textureParts: number;
  uvParts: number;
}) {
  await ensureAtlasLinkSchema();
  const sql = getSql();
  // Live documents are transient. Keeping only a short window prevents large
  // texture/UV chunks from accumulating in Neon as customers edit repeatedly.
  await sql`
    DELETE FROM atlas_link_document_parts
    WHERE access_key_id = ${accessKeyId}
      AND document_id IN (SELECT id FROM atlas_link_documents WHERE access_key_id = ${accessKeyId} AND created_at < NOW() - INTERVAL '6 hours')
  `;
  await sql`DELETE FROM atlas_link_documents WHERE access_key_id = ${accessKeyId} AND created_at < NOW() - INTERVAL '6 hours'`;
  await sql`DELETE FROM atlas_link_commands WHERE access_key_id = ${accessKeyId} AND created_at < NOW() - INTERVAL '6 hours'`;
  const id = randomUUID();
  await sql`
    INSERT INTO atlas_link_documents (id, access_key_id, name, texture_name, width, height, texture_parts, uv_parts)
    VALUES (${id}, ${accessKeyId}, ${input.name}, ${input.textureName || null}, ${input.width}, ${input.height}, ${input.textureParts}, ${input.uvParts})
  `;
  return { id };
}

export async function putAtlasLinkDocumentPart(accessKeyId: string, documentId: string, kind: AtlasLinkDocumentKind, partIndex: number, payload: string) {
  await ensureAtlasLinkSchema();
  const sql = getSql();
  const docs = await sql`
    SELECT id, texture_parts, uv_parts, committed
    FROM atlas_link_documents
    WHERE id = ${documentId} AND access_key_id = ${accessKeyId}
    LIMIT 1
  ` as unknown as Record<string, unknown>[];
  const doc = docs[0];
  if (!doc) throw new Error("Documento do Photoshop não encontrado.");
  if (doc.committed) throw new Error("Esse documento já foi enviado.");
  const maxParts = kind === "texture" ? Number(doc.texture_parts) : Number(doc.uv_parts);
  if (!Number.isInteger(partIndex) || partIndex < 0 || partIndex >= maxParts) throw new Error("Parte inválida.");
  await sql`
    INSERT INTO atlas_link_document_parts (document_id, access_key_id, kind, part_index, payload)
    VALUES (${documentId}, ${accessKeyId}, ${kind}, ${partIndex}, ${payload})
    ON CONFLICT (document_id, kind, part_index) DO UPDATE SET payload = EXCLUDED.payload
  `;
}

export async function commitAtlasLinkDocument(accessKeyId: string, documentId: string) {
  await ensureAtlasLinkSchema();
  const sql = getSql();
  const docs = await sql`
    SELECT id, name, texture_name, width, height, texture_parts, uv_parts, committed
    FROM atlas_link_documents
    WHERE id = ${documentId} AND access_key_id = ${accessKeyId}
    LIMIT 1
  ` as unknown as Record<string, unknown>[];
  const doc = docs[0];
  if (!doc) throw new Error("Documento do Photoshop não encontrado.");
  const counts = await sql`
    SELECT kind, COUNT(*)::int AS count
    FROM atlas_link_document_parts
    WHERE document_id = ${documentId} AND access_key_id = ${accessKeyId}
    GROUP BY kind
  ` as unknown as Record<string, unknown>[];
  const byKind = new Map(counts.map((row) => [String(row.kind), Number(row.count)]));
  if ((byKind.get("texture") || 0) !== Number(doc.texture_parts) || (byKind.get("uv") || 0) !== Number(doc.uv_parts)) {
    throw new Error("O envio ainda não terminou. Tente novamente em alguns segundos.");
  }
  await sql`UPDATE atlas_link_documents SET committed = TRUE, updated_at = NOW() WHERE id = ${documentId}`;
  const command = await createAtlasLinkCommand(accessKeyId, "openDocument", {
    documentId,
    name: String(doc.name),
    textureName: String(doc.texture_name || "atlas_live_texture"),
    width: Number(doc.width),
    height: Number(doc.height),
  });
  return { documentId, command };
}

export async function getAtlasLinkDocument(accessKeyId: string, documentId: string) {
  await ensureAtlasLinkSchema();
  const sql = getSql();
  const rows = await sql`
    SELECT id, name, texture_name, width, height, texture_parts, uv_parts, committed, created_at
    FROM atlas_link_documents
    WHERE id = ${documentId} AND access_key_id = ${accessKeyId} AND committed = TRUE
    LIMIT 1
  ` as unknown as Record<string, unknown>[];
  const row = rows[0];
  if (!row) return null;
  return {
    id: String(row.id),
    name: String(row.name),
    textureName: String(row.texture_name || "atlas_live_texture"),
    width: Number(row.width),
    height: Number(row.height),
    textureParts: Number(row.texture_parts),
    uvParts: Number(row.uv_parts),
    createdAt: String(row.created_at),
  };
}

export async function getAtlasLinkDocumentPart(accessKeyId: string, documentId: string, kind: AtlasLinkDocumentKind, partIndex: number) {
  await ensureAtlasLinkSchema();
  const sql = getSql();
  const rows = await sql`
    SELECT p.payload
    FROM atlas_link_document_parts p
    JOIN atlas_link_documents d ON d.id = p.document_id
    WHERE p.document_id = ${documentId} AND p.access_key_id = ${accessKeyId} AND d.committed = TRUE
      AND p.kind = ${kind} AND p.part_index = ${partIndex}
    LIMIT 1
  ` as unknown as Record<string, unknown>[];
  return rows[0] ? String(rows[0].payload || "") : null;
}

export async function createAtlasLinkCommand(accessKeyId: string, command: string, payload: Record<string, unknown> = {}) {
  await ensureAtlasLinkSchema();
  const sql = getSql();
  const id = randomUUID();
  const payloadJson = JSON.stringify(payload);
  const rows = await sql`
    INSERT INTO atlas_link_commands (id, access_key_id, command, payload)
    VALUES (${id}, ${accessKeyId}, ${command}, ${payloadJson}::jsonb)
    RETURNING seq, id, command, payload, created_at
  ` as unknown as Record<string, unknown>[];
  const row = rows[0];
  return { seq: Number(row.seq), id: String(row.id), command: String(row.command), payload: row.payload, createdAt: String(row.created_at) };
}

export async function listAtlasLinkCommands(accessKeyId: string, afterSeq: number) {
  await ensureAtlasLinkSchema();
  const sql = getSql();
  const rows = await sql`
    SELECT seq, id, command, payload, created_at
    FROM atlas_link_commands
    WHERE access_key_id = ${accessKeyId} AND seq > ${Math.max(0, Math.floor(afterSeq))}
    ORDER BY seq ASC
    LIMIT 25
  ` as unknown as Record<string, unknown>[];
  return rows.map((row) => ({
    seq: Number(row.seq),
    id: String(row.id),
    command: String(row.command),
    payload: (row.payload || {}) as Record<string, unknown>,
    createdAt: String(row.created_at),
  }));
}
