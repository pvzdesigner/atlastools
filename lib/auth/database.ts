import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { generateAccessKey, hashAccessKey, keyHint } from "./keys";
import { creditsForPlan, normalizePlanTier, planTierLabel, type AtlasPlanTier } from "@/lib/plans";
import { encryptSensitive } from "@/lib/security/crypto";

type SqlClient = ReturnType<typeof postgres>;
export type KeyDurationCode = "credits" | "7d" | "30d" | "90d" | "365d" | "lifetime";

export type ReviewRecord = {
  id: string;
  clerkUserId: string;
  accessKeyId: string;
  displayName: string;
  planTier: AtlasPlanTier;
  rating: number;
  body: string;
  approved: boolean;
  createdAt: string;
  updatedAt: string;
};

export type AccessRecord = {
  id: string;
  discordUserId: string;
  discordUsername: string;
  clientName: string;
  clerkUserId: string | null;
  keyHint: string;
  sessionVersion: number;
  active: boolean;
  durationCode: KeyDurationCode;
  planTier: AtlasPlanTier;
  creditsBalance: number;
  creditsGranted: number;
  expiresAt: string | null;
  createdAt: string;
  lastUsedAt: string | null;
};

let sqlClient: SqlClient | null = null;
let keySchemaPromise: Promise<void> | null = null;
let schemaPromise: Promise<void> | null = null;

function configuredDatabaseUrl() {
  return (
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL ||
    process.env.POSTGRES_URL_NON_POOLING ||
    process.env.NEON_DATABASE_URL ||
    ""
  ).trim();
}

function validateDatabaseUrl(databaseUrl: string) {
  if (!databaseUrl) throw new Error("ATLAS_DB_CONFIG:DATABASE_URL ausente.");
  if (/\[YOUR-PASSWORD\]/i.test(databaseUrl)) {
    throw new Error("ATLAS_DB_PASSWORD_PLACEHOLDER:A DATABASE_URL ainda contém [YOUR-PASSWORD].");
  }

  let parsed: URL;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    throw new Error("ATLAS_DB_URL_INVALID:A DATABASE_URL não é uma URI PostgreSQL válida.");
  }
  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error("ATLAS_DB_URL_INVALID:A DATABASE_URL precisa começar com postgres:// ou postgresql://.");
  }
  if (!parsed.hostname) throw new Error("ATLAS_DB_URL_INVALID:Host do banco ausente.");
  if (!decodeURIComponent(parsed.username || "")) throw new Error("ATLAS_DB_URL_INVALID:Usuário do banco ausente.");
  if (!parsed.password) throw new Error("ATLAS_DB_URL_INVALID:Senha do banco ausente.");

  const host = parsed.hostname.toLowerCase();
  if (host.startsWith("db.") && host.endsWith(".supabase.co")) {
    throw new Error("ATLAS_SUPABASE_DIRECT_IPV6:A URL Direct do Supabase não é adequada para Vercel Free; use o Shared Pooler.");
  }
  if (host.endsWith(".pooler.supabase.com")) {
    const username = decodeURIComponent(parsed.username || "");
    if (!username.startsWith("postgres.")) {
      throw new Error("ATLAS_SUPABASE_POOLER_USER:No Shared Pooler o usuário deve ser postgres.PROJECT_REF. Copie a URI inteira em Supabase > Connect.");
    }
    const port = parsed.port || "5432";
    if (port !== "5432" && port !== "6543") {
      throw new Error("ATLAS_SUPABASE_POOLER_PORT:Use porta 5432 (Session) ou 6543 (Transaction) do Shared Pooler.");
    }
  }
  return parsed;
}

export function getDatabaseConnectionSummary() {
  const databaseUrl = configuredDatabaseUrl();
  try {
    const parsed = validateDatabaseUrl(databaseUrl);
    return {
      configured: true,
      provider: parsed.hostname.endsWith(".supabase.com") ? "supabase" : "postgres",
      host: parsed.hostname,
      port: parsed.port || "5432",
      database: parsed.pathname.replace(/^\//, "") || "postgres",
      user: decodeURIComponent(parsed.username || "").replace(/(.{3}).+/, "$1…"),
    };
  } catch (error) {
    return { configured: Boolean(databaseUrl), error: error instanceof Error ? error.message.split(":")[0] : "ATLAS_DB_UNKNOWN" };
  }
}

function getSql() {
  const databaseUrl = configuredDatabaseUrl();
  const parsed = validateDatabaseUrl(databaseUrl);
  if (!sqlClient) {
    // Postgres.js + Supabase Shared Pooler. prepare:false é obrigatório para
    // Transaction Pooler e também é seguro em Session Pooler.
    sqlClient = postgres(databaseUrl, {
      prepare: false,
      max: 1,
      idle_timeout: 10,
      connect_timeout: 12,
      ssl: databaseUrl.includes("sslmode=disable") ? false : "require",
    });
  }
  void parsed;
  return sqlClient;
}

export function durationLabel(code: KeyDurationCode) {
  if (code === "credits") return "Créditos · sem expiração";
  if (code === "7d") return "7 dias (legado)";
  if (code === "30d") return "30 dias";
  if (code === "90d") return "Trimestral";
  if (code === "365d") return "1 ano";
  return "Vitalício";
}

function normalizeDuration(value?: string): KeyDurationCode {
  if (value === "credits" || value === "7d" || value === "30d" || value === "90d" || value === "365d" || value === "lifetime") return value;
  return "30d";
}

function expirationFor(code: KeyDurationCode) {
  if (code === "lifetime" || code === "credits") return null;
  const days = code === "7d" ? 7 : code === "30d" ? 30 : code === "90d" ? 90 : 365;
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

export { planTierLabel };

/**
 * Schema mínimo e isolado do sistema de keys.
 *
 * O caminho crítico de /gerarkey e do vínculo Google + key depende SOMENTE
 * de atlas_access_keys. Auditoria de créditos, carteira e rate-limit são
 * auxiliares e nunca podem derrubar uma emissão/vínculo válido.
 */
function postgresErrorCode(error: unknown) {
  if (!error || typeof error !== "object") return "";
  return String((error as { code?: unknown }).code || "");
}

function isMissingSchemaError(error: unknown) {
  const code = postgresErrorCode(error);
  if (code === "42P01" || code === "42703") return true; // undefined_table / undefined_column
  const message = error instanceof Error ? error.message.toLowerCase() : "";
  return message.includes("does not exist") || message.includes("undefined table") || message.includes("undefined column");
}

async function verifyKeySchema(sql: SqlClient) {
  // IMPORTANTE: o caminho crítico de licença valida SOMENTE a tabela de keys.
  // Tabelas de auditoria, carteira e rate-limit são auxiliares e não podem impedir
  // /gerarkey nem o vínculo Google + key quando estiverem ausentes/desatualizadas.
  await sql`SELECT id, discord_user_id, discord_username, client_name, clerk_user_id, key_digest, key_hint, active, session_version, duration_code, plan_tier, credits_balance, credits_granted, expires_at, created_at, updated_at, last_used_at FROM atlas_access_keys LIMIT 0`;
}

async function migrateCoreKeyTable(sql: SqlClient) {
  await sql`
    CREATE TABLE IF NOT EXISTS atlas_access_keys (
      id TEXT PRIMARY KEY,
      discord_user_id TEXT NOT NULL,
      discord_username TEXT NOT NULL,
      client_name TEXT,
      clerk_user_id TEXT,
      key_digest TEXT UNIQUE NOT NULL,
      key_hint TEXT NOT NULL,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      session_version INTEGER NOT NULL DEFAULT 1,
      duration_code TEXT NOT NULL DEFAULT 'lifetime',
      plan_tier TEXT NOT NULL DEFAULT 'legacy',
      credits_balance INTEGER NOT NULL DEFAULT -1,
      credits_granted INTEGER NOT NULL DEFAULT -1,
      expires_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_used_at TIMESTAMPTZ
    )
  `;

  // Migração SOMENTE da tabela usada por emissão/vínculo. Nenhuma tabela auxiliar
  // participa deste caminho.
  await sql`ALTER TABLE atlas_access_keys DROP CONSTRAINT IF EXISTS atlas_access_keys_discord_user_id_key`;
  await sql`ALTER TABLE atlas_access_keys ADD COLUMN IF NOT EXISTS client_name TEXT`;
  await sql`ALTER TABLE atlas_access_keys ADD COLUMN IF NOT EXISTS clerk_user_id TEXT`;
  await sql`ALTER TABLE atlas_access_keys ADD COLUMN IF NOT EXISTS session_version INTEGER NOT NULL DEFAULT 1`;
  await sql`ALTER TABLE atlas_access_keys ADD COLUMN IF NOT EXISTS duration_code TEXT NOT NULL DEFAULT 'lifetime'`;
  await sql`ALTER TABLE atlas_access_keys ADD COLUMN IF NOT EXISTS plan_tier TEXT NOT NULL DEFAULT 'legacy'`;
  await sql`ALTER TABLE atlas_access_keys ADD COLUMN IF NOT EXISTS credits_balance INTEGER NOT NULL DEFAULT -1`;
  await sql`ALTER TABLE atlas_access_keys ADD COLUMN IF NOT EXISTS credits_granted INTEGER NOT NULL DEFAULT -1`;
  await sql`ALTER TABLE atlas_access_keys ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ`;
  await sql`ALTER TABLE atlas_access_keys ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`;
  await sql`ALTER TABLE atlas_access_keys ADD COLUMN IF NOT EXISTS last_used_at TIMESTAMPTZ`;
  await sql`UPDATE atlas_access_keys SET client_name = COALESCE(NULLIF(BTRIM(discord_username), ''), 'Usuário RageCore') WHERE client_name IS NULL OR BTRIM(client_name) = ''`;
  await sql`ALTER TABLE atlas_access_keys ALTER COLUMN client_name SET NOT NULL`;

  // Índices melhoram consulta, mas uma falta de privilégio para CREATE INDEX não deve
  // derrubar uma tabela que já está funcional para leitura/escrita.
  await bestEffortSchema("key digest index", () => sql`CREATE UNIQUE INDEX IF NOT EXISTS atlas_access_keys_digest_idx ON atlas_access_keys(key_digest)`);
  await bestEffortSchema("key discord index", () => sql`CREATE INDEX IF NOT EXISTS atlas_access_keys_discord_user_idx ON atlas_access_keys(discord_user_id)`);
  await bestEffortSchema("key clerk index", () => sql`CREATE INDEX IF NOT EXISTS atlas_access_keys_clerk_user_idx ON atlas_access_keys(clerk_user_id)`);
  await bestEffortSchema("key active index", () => sql`CREATE INDEX IF NOT EXISTS atlas_access_keys_active_user_idx ON atlas_access_keys(discord_user_id, active)`);
  await bestEffortSchema("key expiry index", () => sql`CREATE INDEX IF NOT EXISTS atlas_access_keys_expiry_idx ON atlas_access_keys(expires_at)`);
}

async function repairUnboundStockKeys(sql: SqlClient) {
  // Old batch generations incorrectly marked inventory as active and started the
  // countdown immediately. Only untouched stock is repaired; bound/sold licenses stay active.
  await sql`
    UPDATE atlas_access_keys
    SET active = FALSE, expires_at = NULL
    WHERE discord_user_id LIKE 'stock:%'
      AND clerk_user_id IS NULL
      AND last_used_at IS NULL
      AND (active = TRUE OR expires_at IS NOT NULL)
  `;
}

export function ensureKeySchema() {
  if (!keySchemaPromise) {
    keySchemaPromise = (async () => {
      const sql = getSql();

      // Fast-path: banco já tem a tabela principal atual. NÃO verifica tabelas de
      // transações/wallet/rate-limit aqui; eram elas que faziam uma key válida cair
      // na mensagem falsa de "migração automática".
      try {
        await verifyKeySchema(sql);
        await repairUnboundStockKeys(sql);
        return;
      } catch (error) {
        if (!isMissingSchemaError(error)) throw error;
      }

      await migrateCoreKeyTable(sql);
      // Confere o que realmente interessa ao fluxo de licença.
      await verifyKeySchema(sql);
      await repairUnboundStockKeys(sql);
    })().catch((error) => {
      keySchemaPromise = null;
      throw error;
    });
  }
  return keySchemaPromise;
}

async function bestEffortSchema(label: string, task: () => Promise<unknown>) {
  try {
    await task();
  } catch (error) {
    console.warn(`RageCore optional schema step failed: ${label}`, error instanceof Error ? error.message : "unknown");
  }
}

/** Schema completo para recursos não críticos. Nunca deve quebrar /gerarkey. */
export function ensureAccessSchema() {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      await ensureKeySchema();
      const sql = getSql();

      // Tabelas auxiliares ficam no schema completo. Se uma delas estiver ausente,
      // isso não participa mais do caminho crítico de emitir/vincular uma key.
      await sql`
        CREATE TABLE IF NOT EXISTS atlas_credit_transactions (
          id TEXT PRIMARY KEY,
          access_key_id TEXT NOT NULL,
          discord_user_id TEXT NOT NULL,
          delta INTEGER NOT NULL,
          balance_after INTEGER NOT NULL,
          reason TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`CREATE INDEX IF NOT EXISTS atlas_credit_tx_key_idx ON atlas_credit_transactions(access_key_id, created_at DESC)`;
      await sql`CREATE INDEX IF NOT EXISTS atlas_credit_tx_user_idx ON atlas_credit_transactions(discord_user_id, created_at DESC)`;

      await sql`
        CREATE TABLE IF NOT EXISTS atlas_credit_wallets (
          discord_user_id TEXT PRIMARY KEY,
          balance INTEGER NOT NULL DEFAULT 0,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS atlas_wallet_transactions (
          id TEXT PRIMARY KEY,
          discord_user_id TEXT NOT NULL,
          delta INTEGER NOT NULL,
          balance_after INTEGER NOT NULL,
          reason TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`CREATE INDEX IF NOT EXISTS atlas_wallet_tx_user_idx ON atlas_wallet_transactions(discord_user_id, created_at DESC)`;

      await sql`
        CREATE TABLE IF NOT EXISTS atlas_login_attempts (
          identity_digest TEXT PRIMARY KEY,
          attempts INTEGER NOT NULL DEFAULT 1,
          window_started TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;

      await sql`
        CREATE TABLE IF NOT EXISTS atlas_sale_intents (
          tracking_code TEXT PRIMARY KEY,
          discord_user_id TEXT NOT NULL,
          discord_username TEXT NOT NULL,
          client_name TEXT NOT NULL,
          duration_code TEXT NOT NULL,
          ticket_channel_id TEXT,
          expected_offer_id TEXT,
          expected_amount NUMERIC(12,2),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '48 hours'),
          used_at TIMESTAMPTZ
        )
      `;
      await sql`CREATE INDEX IF NOT EXISTS atlas_sale_intents_user_idx ON atlas_sale_intents(discord_user_id, created_at DESC)`;
      await sql`CREATE INDEX IF NOT EXISTS atlas_sale_intents_expiry_idx ON atlas_sale_intents(expires_at)`;

      await sql`
        CREATE TABLE IF NOT EXISTS atlas_sales (
          id TEXT PRIMARY KEY,
          order_id TEXT UNIQUE NOT NULL,
          ref_id TEXT,
          tracking_code TEXT,
          discord_user_id TEXT NOT NULL,
          client_name TEXT NOT NULL,
          duration_code TEXT NOT NULL,
          ticket_channel_id TEXT,
          customer_name TEXT,
          customer_email TEXT,
          customer_name_ciphertext TEXT,
          customer_email_ciphertext TEXT,
          amount NUMERIC(12,2),
          payment_method TEXT,
          status TEXT NOT NULL DEFAULT 'processing',
          key_id TEXT,
          key_ciphertext TEXT,
          paid_at TIMESTAMPTZ,
          delivered_at TIMESTAMPTZ,
          notes TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`ALTER TABLE atlas_sales ADD COLUMN IF NOT EXISTS customer_name_ciphertext TEXT`;
      await sql`ALTER TABLE atlas_sales ADD COLUMN IF NOT EXISTS customer_email_ciphertext TEXT`;
      await sql`CREATE INDEX IF NOT EXISTS atlas_sales_delivery_idx ON atlas_sales(status, delivered_at, created_at)`;
      await sql`CREATE INDEX IF NOT EXISTS atlas_sales_ref_idx ON atlas_sales(ref_id)`;
      await sql`CREATE INDEX IF NOT EXISTS atlas_sales_tracking_idx ON atlas_sales(tracking_code)`;

      await sql`
        CREATE TABLE IF NOT EXISTS atlas_reviews (
          id TEXT PRIMARY KEY,
          clerk_user_id TEXT UNIQUE NOT NULL,
          access_key_id TEXT NOT NULL,
          display_name TEXT NOT NULL,
          plan_tier TEXT NOT NULL DEFAULT 'basic',
          rating INTEGER NOT NULL,
          body TEXT NOT NULL,
          approved BOOLEAN NOT NULL DEFAULT TRUE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`CREATE INDEX IF NOT EXISTS atlas_reviews_approved_idx ON atlas_reviews(approved, created_at DESC)`;
      await sql`
        CREATE TABLE IF NOT EXISTS atlas_rate_limits (
          identity_digest TEXT PRIMARY KEY,
          hits INTEGER NOT NULL DEFAULT 1,
          window_started TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS atlas_projects (
          id TEXT PRIMARY KEY,
          access_key_id TEXT NOT NULL,
          kind TEXT NOT NULL,
          name TEXT NOT NULL,
          payload JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`CREATE INDEX IF NOT EXISTS atlas_projects_access_idx ON atlas_projects(access_key_id, updated_at DESC)`;
      await sql`
        CREATE TABLE IF NOT EXISTS atlas_presence (
          identity_key TEXT PRIMARY KEY,
          label TEXT,
          last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`CREATE INDEX IF NOT EXISTS atlas_presence_last_seen_idx ON atlas_presence(last_seen DESC)`;
      await sql`
        CREATE TABLE IF NOT EXISTS atlas_referral_codes (
          clerk_user_id TEXT PRIMARY KEY,
          code TEXT UNIQUE NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`CREATE UNIQUE INDEX IF NOT EXISTS atlas_referral_codes_code_idx ON atlas_referral_codes(code)`;
      await sql`
        CREATE TABLE IF NOT EXISTS atlas_referral_claims (
          id TEXT PRIMARY KEY,
          referral_code TEXT NOT NULL,
          referrer_clerk_user_id TEXT NOT NULL,
          referred_clerk_user_id TEXT UNIQUE NOT NULL,
          reward INTEGER NOT NULL DEFAULT 10,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`CREATE INDEX IF NOT EXISTS atlas_referral_claims_referrer_idx ON atlas_referral_claims(referrer_clerk_user_id, created_at DESC)`;
      await sql`
        CREATE TABLE IF NOT EXISTS atlas_referral_wallets (
          clerk_user_id TEXT PRIMARY KEY,
          balance INTEGER NOT NULL DEFAULT 0,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;

      // Hardening é best-effort: falta de privilégio de ALTER/REVOKE não pode derrubar login/key.
      await bestEffortSchema("RLS core tables", async () => {
        await sql`ALTER TABLE atlas_access_keys ENABLE ROW LEVEL SECURITY`;
        await sql`ALTER TABLE atlas_credit_transactions ENABLE ROW LEVEL SECURITY`;
        await sql`ALTER TABLE atlas_credit_wallets ENABLE ROW LEVEL SECURITY`;
        await sql`ALTER TABLE atlas_wallet_transactions ENABLE ROW LEVEL SECURITY`;
        await sql`ALTER TABLE atlas_login_attempts ENABLE ROW LEVEL SECURITY`;
      });
      await bestEffortSchema("RLS optional tables", async () => {
        await sql`ALTER TABLE atlas_sale_intents ENABLE ROW LEVEL SECURITY`;
        await sql`ALTER TABLE atlas_sales ENABLE ROW LEVEL SECURITY`;
        await sql`ALTER TABLE atlas_reviews ENABLE ROW LEVEL SECURITY`;
        await sql`ALTER TABLE atlas_rate_limits ENABLE ROW LEVEL SECURITY`;
        await sql`ALTER TABLE atlas_projects ENABLE ROW LEVEL SECURITY`;
        await sql`ALTER TABLE atlas_presence ENABLE ROW LEVEL SECURITY`;
        await sql`ALTER TABLE atlas_referral_codes ENABLE ROW LEVEL SECURITY`;
        await sql`ALTER TABLE atlas_referral_claims ENABLE ROW LEVEL SECURITY`;
        await sql`ALTER TABLE atlas_referral_wallets ENABLE ROW LEVEL SECURITY`;
      });
      await bestEffortSchema("REVOKE PUBLIC", async () => {
        await sql`REVOKE ALL ON TABLE atlas_access_keys, atlas_credit_transactions, atlas_credit_wallets, atlas_wallet_transactions, atlas_login_attempts, atlas_sale_intents, atlas_sales, atlas_reviews, atlas_rate_limits, atlas_presence, atlas_projects, atlas_referral_codes, atlas_referral_claims, atlas_referral_wallets FROM PUBLIC`;
      });

      // Migração de PII não participa do caminho crítico de autenticação.
      await bestEffortSchema("legacy sales PII encryption", async () => {
        const legacySales = await sql`
          SELECT id, customer_name, customer_email
          FROM atlas_sales
          WHERE (customer_name IS NOT NULL AND customer_name_ciphertext IS NULL)
             OR (customer_email IS NOT NULL AND customer_email_ciphertext IS NULL)
          LIMIT 500
        ` as unknown as Record<string, unknown>[];
        for (const sale of legacySales) {
          const nameCipher = sale.customer_name ? encryptSensitive(String(sale.customer_name)) : null;
          const emailCipher = sale.customer_email ? encryptSensitive(String(sale.customer_email)) : null;
          await sql`
            UPDATE atlas_sales
            SET customer_name_ciphertext = COALESCE(customer_name_ciphertext, ${nameCipher}),
                customer_email_ciphertext = COALESCE(customer_email_ciphertext, ${emailCipher}),
                customer_name = NULL, customer_email = NULL, updated_at = NOW()
            WHERE id = ${String(sale.id)}
          `;
        }
      });
    })().catch((error) => {
      schemaPromise = null;
      throw error;
    });
  }
  return schemaPromise;
}

function toRecord(row: Record<string, unknown>): AccessRecord {
  return {
    id: String(row.id),
    discordUserId: String(row.discord_user_id),
    discordUsername: String(row.discord_username),
    clientName: String(row.client_name || row.discord_username),
    clerkUserId: row.clerk_user_id ? String(row.clerk_user_id) : null,
    keyHint: String(row.key_hint),
    sessionVersion: Number(row.session_version),
    active: Boolean(row.active),
    durationCode: normalizeDuration(String(row.duration_code || "lifetime")),
    planTier: normalizePlanTier(String(row.plan_tier || "legacy")),
    creditsBalance: Number(row.credits_balance ?? -1),
    creditsGranted: Number(row.credits_granted ?? -1),
    expiresAt: row.expires_at ? new Date(String(row.expires_at)).toISOString() : null,
    createdAt: row.created_at ? new Date(String(row.created_at)).toISOString() : new Date().toISOString(),
    lastUsedAt: row.last_used_at ? new Date(String(row.last_used_at)).toISOString() : null,
  };
}

export async function issueAccessKey(discordUserId: string, discordUsername: string, clientName?: string, duration?: string, planTierValue?: string, creditsOverride?: number) {
  await ensureKeySchema();
  const sql = getSql();
  const accessKey = generateAccessKey();
  const normalizedClientName = String(clientName || discordUsername).trim().slice(0, 80) || discordUsername;
  const durationCode = normalizeDuration(duration);
  const planTier = normalizePlanTier(planTierValue === "legacy" ? "legacy" : planTierValue || "basic");
  const configuredCredits = Number.isFinite(Number(creditsOverride)) ? Math.max(-1, Math.min(1_000_000, Math.trunc(Number(creditsOverride)))) : null;
  const credits = planTier === "free"
    ? Math.max(0, configuredCredits ?? 25)
    : durationCode === "lifetime" || durationCode === "7d"
      ? -1
      : configuredCredits !== null ? configuredCredits : creditsForPlan(planTier, durationCode);
  const expiresAt = expirationFor(durationCode);
  const id = randomUUID();
  const rows = await sql`
    INSERT INTO atlas_access_keys (
      id, discord_user_id, discord_username, client_name, key_digest, key_hint,
      active, session_version, duration_code, plan_tier, credits_balance, credits_granted, expires_at
    ) VALUES (
      ${id}, ${discordUserId}, ${discordUsername}, ${normalizedClientName},
      ${hashAccessKey(accessKey)}, ${keyHint(accessKey)}, TRUE, 1, ${durationCode}, ${planTier}, ${credits}, ${credits}, ${expiresAt}
    )
    RETURNING *
  ` as unknown as Record<string, unknown>[];
  if (credits >= 0) {
    try {
      await sql`INSERT INTO atlas_credit_transactions (id, access_key_id, discord_user_id, delta, balance_after, reason) VALUES (${randomUUID()}, ${id}, ${discordUserId}, ${credits}, ${credits}, ${`grant:${planTier}:${durationCode}`})`;
    } catch (error) {
      // A key já foi criada. Falha de auditoria de créditos não pode transformar uma emissão válida em erro 500.
      console.warn("RageCore credit transaction audit failed after key issue", error instanceof Error ? error.message : "unknown");
    }
  }
  return { accessKey, record: toRecord(rows[0]) };
}

/** Pre-generates sale inventory. Stock keys stay inactive and have no expiry until bound. */
export async function issueStockAccessKeysBatch(batches: Array<{ planTier: string; duration: string; count: number }>) {
  await ensureKeySchema();
  const sql = getSql();

  const normalizedBatches = batches.map((batch) => {
    const planTier = normalizePlanTier(batch.planTier);
    const durationCode = normalizeDuration(batch.duration);
    const count = Math.max(0, Math.min(1000, Math.trunc(Number(batch.count) || 0)));
    if (!(['basic', 'pro', 'titan'] as string[]).includes(planTier)) {
      throw new Error(`Plano inválido para lote: ${batch.planTier}`);
    }
    if (!(['30d', '90d', '365d'] as string[]).includes(durationCode)) {
      throw new Error(`Duração inválida para lote: ${batch.duration}`);
    }
    return { planTier, durationCode, count };
  }).filter((batch) => batch.count > 0);

  const total = normalizedBatches.reduce((sum, batch) => sum + batch.count, 0);
  if (!total || total > 1000) throw new Error('O lote precisa ter entre 1 e 1000 keys.');

  const generated: Array<{
    accessKey: string;
    id: string;
    discordUserId: string;
    clientName: string;
    keyDigest: string;
    keyHint: string;
    durationCode: KeyDurationCode;
    planTier: AtlasPlanTier;
    credits: number;
    expiresAt: string | null;
    groupKey: string;
  }> = [];

  for (const batch of normalizedBatches) {
    for (let index = 0; index < batch.count; index += 1) {
      const accessKey = generateAccessKey();
      const id = randomUUID();
      const discordUserId = `stock:${randomUUID()}`;
      const durationCode = batch.durationCode as KeyDurationCode;
      const planTier = batch.planTier as AtlasPlanTier;
      const credits = creditsForPlan(planTier, durationCode);
      generated.push({
        accessKey,
        id,
        discordUserId,
        clientName: `Estoque ${planTierLabel(planTier)} · ${durationLabel(durationCode)}`,
        keyDigest: hashAccessKey(accessKey),
        keyHint: keyHint(accessKey),
        durationCode,
        planTier,
        credits,
        expiresAt: null,
        groupKey: `${planTier}:${durationCode}`,
      });
    }
  }

  // Bulk insert nativo do Postgres.js. A implementação anterior usava
  // jsonb_to_recordset() para montar o lote inteiro; isso era mais frágil no
  // Supabase/PgBouncer e transformava qualquer erro em um 500 genérico.
  // O lote agora é dividido em blocos pequenos e inserido em uma transação.
  const rows = generated.map((item) => ({
    id: item.id,
    discord_user_id: item.discordUserId,
    discord_username: 'stock_key',
    client_name: item.clientName,
    key_digest: item.keyDigest,
    key_hint: item.keyHint,
    active: false,
    session_version: 1,
    duration_code: item.durationCode,
    plan_tier: item.planTier,
    credits_balance: item.credits,
    credits_granted: item.credits,
    expires_at: item.expiresAt,
  }));

  await sql.begin(async (tx) => {
    const chunkSize = 250;
    for (let offset = 0; offset < rows.length; offset += chunkSize) {
      const chunk = rows.slice(offset, offset + chunkSize);
      await tx`
        INSERT INTO atlas_access_keys ${tx(chunk, [
          'id',
          'discord_user_id',
          'discord_username',
          'client_name',
          'key_digest',
          'key_hint',
          'active',
          'session_version',
          'duration_code',
          'plan_tier',
          'credits_balance',
          'credits_granted',
          'expires_at',
        ])}
      `;
    }
  });

  const txRows = generated
    .filter((item) => item.credits >= 0)
    .map((item) => ({
      id: randomUUID(),
      access_key_id: item.id,
      discord_user_id: item.discordUserId,
      delta: item.credits,
      balance_after: item.credits,
      reason: `stock:${item.planTier}:${item.durationCode}`,
    }));

  // Auditoria é auxiliar: se a tabela ainda não existir no Supabase novo,
  // as keys continuam válidas e o lote não deve ser perdido.
  if (txRows.length) {
    try {
      const auditTableExists = await sql`
        SELECT to_regclass('public.atlas_credit_transactions') IS NOT NULL AS exists
      ` as unknown as Array<{ exists: boolean }>;
      if (auditTableExists[0]?.exists) {
        for (let offset = 0; offset < txRows.length; offset += 250) {
          const chunk = txRows.slice(offset, offset + 250);
          await sql`
            INSERT INTO atlas_credit_transactions ${sql(chunk, [
              'id',
              'access_key_id',
              'discord_user_id',
              'delta',
              'balance_after',
              'reason',
            ])}
          `;
        }
      }
    } catch (error) {
      console.warn('RageCore stock credit audit failed after key batch issue', error instanceof Error ? error.message : 'unknown');
    }
  }

  const groups = normalizedBatches.map((batch) => {
    const groupKey = `${batch.planTier}:${batch.durationCode}`;
    return {
      planTier: batch.planTier,
      planLabel: planTierLabel(batch.planTier as AtlasPlanTier),
      durationCode: batch.durationCode,
      durationLabel: durationLabel(batch.durationCode as KeyDurationCode),
      credits: creditsForPlan(batch.planTier as AtlasPlanTier, batch.durationCode as KeyDurationCode),
      keys: generated.filter((item) => item.groupKey === groupKey).map((item) => item.accessKey),
    };
  });
  return { total, groups };
}

export async function ensureFreeAccessForClerkUser(clerkUserId: string, clientName = "Usuário RageCore", referralCode?: string | null) {
  await ensureKeySchema();
  const sql = getSql();
  const pseudoDiscordId = `clerk:${clerkUserId}`;
  const existing = await sql`
    SELECT * FROM atlas_access_keys
    WHERE plan_tier = 'free'
      AND (clerk_user_id = ${clerkUserId} OR discord_user_id = ${pseudoDiscordId})
      AND active = TRUE
    ORDER BY created_at ASC
    LIMIT 1
  ` as unknown as Record<string, unknown>[];
  if (existing[0]) {
    const rows = await sql`
      UPDATE atlas_access_keys
      SET clerk_user_id = ${clerkUserId}, client_name = ${String(clientName).slice(0,80) || "Usuário RageCore"}, last_used_at = NOW(), updated_at = NOW()
      WHERE id = ${String(existing[0].id)}
      RETURNING *
    ` as unknown as Record<string, unknown>[];
    return toRecord(rows[0]);
  }

  const hiddenKey = generateAccessKey();
  const id = randomUUID();
  const welcomeCredits = 25;
  const rows = await sql`
    INSERT INTO atlas_access_keys (
      id, discord_user_id, discord_username, client_name, clerk_user_id, key_digest, key_hint,
      active, session_version, duration_code, plan_tier, credits_balance, credits_granted, expires_at, last_used_at
    ) VALUES (
      ${id}, ${pseudoDiscordId}, ${"clerk_user"}, ${String(clientName).slice(0,80) || "Usuário RageCore"}, ${clerkUserId},
      ${hashAccessKey(hiddenKey)}, ${"FREE"}, TRUE, 1, ${"credits"}, ${"free"}, ${welcomeCredits}, ${welcomeCredits}, NULL, NOW()
    )
    RETURNING *
  ` as unknown as Record<string, unknown>[];
  try {
    await sql`
      INSERT INTO atlas_credit_transactions (id, access_key_id, discord_user_id, delta, balance_after, reason)
      VALUES (${randomUUID()}, ${id}, ${pseudoDiscordId}, ${welcomeCredits}, ${welcomeCredits}, ${"welcome:clerk:first-login"})
    `;
  } catch (error) {
    console.warn("RageCore welcome credit audit failed", error instanceof Error ? error.message : "unknown");
  }
  if (referralCode) await claimReferralForNewUser(clerkUserId, referralCode).catch(() => null);
  return toRecord(rows[0]);
}

const REFERRAL_REWARD = 10;

function normalizeReferralCode(value?: string | null) {
  const code = String(value || "").trim().toUpperCase();
  return /^[A-Z0-9]{8,14}$/.test(code) ? code : "";
}

export async function getOrCreateReferralCode(clerkUserId: string) {
  await ensureAccessSchema();
  const sql = getSql();
  const existing = await sql`SELECT code FROM atlas_referral_codes WHERE clerk_user_id = ${clerkUserId} LIMIT 1` as unknown as Record<string, unknown>[];
  if (existing[0]?.code) return String(existing[0].code);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = randomUUID().replace(/-/g, "").slice(0, 10).toUpperCase();
    try {
      const rows = await sql`
        INSERT INTO atlas_referral_codes (clerk_user_id, code) VALUES (${clerkUserId}, ${code})
        ON CONFLICT (clerk_user_id) DO UPDATE SET clerk_user_id = EXCLUDED.clerk_user_id
        RETURNING code
      ` as unknown as Record<string, unknown>[];
      if (rows[0]?.code) return String(rows[0].code);
    } catch {
      // Colisão extremamente improvável do código curto; tenta outro.
    }
  }
  throw new Error("Não foi possível gerar o código de convite.");
}

export async function claimReferralForNewUser(referredClerkUserId: string, rawCode: string) {
  await ensureAccessSchema();
  const code = normalizeReferralCode(rawCode);
  if (!code) return { rewarded: false, balance: 0 };
  const sql = getSql();
  const claimId = randomUUID();
  const rows = await sql`
    WITH referrer AS (
      SELECT clerk_user_id FROM atlas_referral_codes
      WHERE code = ${code} AND clerk_user_id <> ${referredClerkUserId}
      LIMIT 1
    ), claim AS (
      INSERT INTO atlas_referral_claims (id, referral_code, referrer_clerk_user_id, referred_clerk_user_id, reward)
      SELECT ${claimId}, ${code}, clerk_user_id, ${referredClerkUserId}, ${REFERRAL_REWARD}
      FROM referrer
      ON CONFLICT (referred_clerk_user_id) DO NOTHING
      RETURNING referrer_clerk_user_id, reward
    ), reward_wallet AS (
      INSERT INTO atlas_referral_wallets (clerk_user_id, balance, updated_at)
      SELECT referrer_clerk_user_id, reward, NOW() FROM claim
      ON CONFLICT (clerk_user_id) DO UPDATE SET
        balance = atlas_referral_wallets.balance + EXCLUDED.balance,
        updated_at = NOW()
      RETURNING balance
    )
    SELECT balance FROM reward_wallet
  ` as unknown as Record<string, unknown>[];
  return { rewarded: rows.length > 0, balance: Number(rows[0]?.balance || 0) };
}

export async function getReferralWalletBalance(clerkUserId?: string | null) {
  if (!clerkUserId) return 0;
  await ensureAccessSchema();
  const sql = getSql();
  const rows = await sql`SELECT balance FROM atlas_referral_wallets WHERE clerk_user_id = ${clerkUserId} LIMIT 1` as unknown as Record<string, unknown>[];
  return Math.max(0, Number(rows[0]?.balance || 0));
}

export async function getReferralSummary(clerkUserId: string) {
  await ensureAccessSchema();
  const sql = getSql();
  const code = await getOrCreateReferralCode(clerkUserId);
  const claimRows = await sql`SELECT COUNT(*)::int AS invites, COALESCE(SUM(reward), 0)::int AS earned FROM atlas_referral_claims WHERE referrer_clerk_user_id = ${clerkUserId}` as unknown as Record<string, unknown>[];
  const walletRows = await sql`SELECT balance FROM atlas_referral_wallets WHERE clerk_user_id = ${clerkUserId} LIMIT 1` as unknown as Record<string, unknown>[];
  return {
    code,
    invites: Math.max(0, Number(claimRows[0]?.invites || 0)),
    earnedCredits: Math.max(0, Number(claimRows[0]?.earned || 0)),
    balance: Math.max(0, Number(walletRows[0]?.balance || 0)),
    rewardPerInvite: REFERRAL_REWARD,
  };
}

export async function findActiveKey(accessKey: string) {
  await ensureKeySchema();
  const sql = getSql();
  const rows = await sql`
    SELECT * FROM atlas_access_keys
    WHERE key_digest = ${hashAccessKey(accessKey)}
      AND active = TRUE
      AND (expires_at IS NULL OR expires_at > NOW())
    LIMIT 1
  ` as unknown as Record<string, unknown>[];
  return rows[0] ? toRecord(rows[0]) : null;
}

export async function getKeyByDigest(accessKey: string) {
  await ensureKeySchema();
  const sql = getSql();
  const rows = await sql`SELECT * FROM atlas_access_keys WHERE key_digest = ${hashAccessKey(accessKey)} LIMIT 1` as unknown as Record<string, unknown>[];
  return rows[0] ? toRecord(rows[0]) : null;
}

export async function getActiveAccessById(id: string) {
  await ensureKeySchema();
  const sql = getSql();
  const rows = await sql`
    SELECT * FROM atlas_access_keys
    WHERE id = ${id} AND active = TRUE AND (expires_at IS NULL OR expires_at > NOW())
    LIMIT 1
  ` as unknown as Record<string, unknown>[];
  return rows[0] ? toRecord(rows[0]) : null;
}

export async function getActiveAccessByClerkUserId(clerkUserId: string) {
  await ensureKeySchema();
  const sql = getSql();
  const rows = await sql`
    SELECT * FROM atlas_access_keys
    WHERE clerk_user_id = ${clerkUserId}
      AND active = TRUE
      AND (expires_at IS NULL OR expires_at > NOW())
    ORDER BY CASE WHEN key_hint = 'FREE' THEN 1 ELSE 0 END ASC, last_used_at DESC NULLS LAST, created_at DESC
    LIMIT 1
  ` as unknown as Record<string, unknown>[];
  return rows[0] ? toRecord(rows[0]) : null;
}

export async function bindAccessKeyToClerk(accessKey: string, clerkUserId: string) {
  await ensureKeySchema();
  const sql = getSql();
  const digest = hashAccessKey(accessKey);
  // Normal licenses must already be active. Pre-generated stock keys are the one
  // exception: they are intentionally inactive until the customer binds them.
  const rows = await sql`
    SELECT * FROM atlas_access_keys
    WHERE key_digest = ${digest}
      AND (
        (active = TRUE AND (expires_at IS NULL OR expires_at > NOW()))
        OR (
          active = FALSE
          AND discord_user_id LIKE 'stock:%'
          AND clerk_user_id IS NULL
          AND last_used_at IS NULL
        )
      )
    LIMIT 1
  ` as unknown as Record<string, unknown>[];
  const record = rows[0] ? toRecord(rows[0]) : null;
  if (!record) return { ok: false as const, reason: "invalid" as const, record: null };

  if (record.clerkUserId && record.clerkUserId !== clerkUserId) {
    return { ok: false as const, reason: "linked" as const, record };
  }

  // Uma conta Clerk usa uma licença ativa por vez. A key não pode ser tomada por outra conta.
  await sql`
    UPDATE atlas_access_keys
    SET clerk_user_id = NULL, updated_at = NOW()
    WHERE clerk_user_id = ${clerkUserId} AND id <> ${record.id} AND key_hint <> 'FREE'
  `;
  const isUnboundStock = record.discordUserId.startsWith("stock:") && !record.clerkUserId && !record.lastUsedAt;
  const expiresAtOnBind = isUnboundStock ? expirationFor(record.durationCode) : record.expiresAt;
  const updatedRows = await sql`
    UPDATE atlas_access_keys
    SET
      clerk_user_id = ${clerkUserId},
      active = TRUE,
      expires_at = ${expiresAtOnBind},
      last_used_at = NOW(),
      updated_at = NOW()
    WHERE id = ${record.id}
      AND (clerk_user_id IS NULL OR clerk_user_id = ${clerkUserId})
      AND (
        (active = TRUE AND (expires_at IS NULL OR expires_at > NOW()))
        OR (active = FALSE AND discord_user_id LIKE 'stock:%' AND last_used_at IS NULL)
      )
    RETURNING *
  ` as unknown as Record<string, unknown>[];

  if (!updatedRows[0]) return { ok: false as const, reason: "linked" as const, record };
  return { ok: true as const, reason: null, record: toRecord(updatedRows[0]) };
}

export async function unlinkAccessKeyFromClerk(clerkUserId: string) {
  await ensureKeySchema();
  const sql = getSql();
  const rows = await sql`
    UPDATE atlas_access_keys
    SET clerk_user_id = NULL, session_version = session_version + 1, updated_at = NOW()
    WHERE clerk_user_id = ${clerkUserId}
      AND key_hint <> 'FREE'
      AND active = TRUE
      AND (expires_at IS NULL OR expires_at > NOW())
    RETURNING *
  ` as unknown as Record<string, unknown>[];
  return rows[0] ? toRecord(rows[0]) : null;
}

export async function getActiveAccessKeysByDiscordId(discordUserId: string) {
  await ensureKeySchema();
  const sql = getSql();
  const rows = await sql`
    SELECT * FROM atlas_access_keys
    WHERE discord_user_id = ${discordUserId} AND active = TRUE AND (expires_at IS NULL OR expires_at > NOW())
    ORDER BY created_at DESC
    LIMIT 1000
  ` as unknown as Record<string, unknown>[];
  return rows.map(toRecord);
}

export async function listAccessKeys(limit = 200) {
  await ensureKeySchema();
  const sql = getSql();
  const safeLimit = Math.max(1, Math.min(1000, Math.trunc(limit)));
  const rows = await sql`SELECT * FROM atlas_access_keys ORDER BY created_at DESC LIMIT ${safeLimit}` as unknown as Record<string, unknown>[];
  return rows.map(toRecord);
}

export async function getCreditWalletBalance(discordUserId: string) {
  await ensureKeySchema();
  const sql = getSql();
  try {
    const rows = await sql`SELECT balance FROM atlas_credit_wallets WHERE discord_user_id = ${discordUserId} LIMIT 1` as unknown as Record<string, unknown>[];
    return Math.max(0, Number(rows[0]?.balance || 0));
  } catch (error) {
    const code = postgresErrorCode(error);
    // A carteira de packs é complementar. Banco antigo pode ainda não ter essa tabela,
    // e isso NÃO pode transformar uma /gerarkey já criada em erro 500.
    if (isMissingSchemaError(error) || code === "42501") {
      console.warn("RageCore optional credit wallet unavailable; continuing with balance 0", error instanceof Error ? error.message : "unknown");
      return 0;
    }
    throw error;
  }
}

export async function adjustCreditWalletByDiscordId(discordUserId: string, mode: "add" | "remove" | "set", amount: number, reason = "wallet-adjust") {
  await ensureKeySchema();
  const sql = getSql();
  const safeAmount = Math.max(0, Math.min(1_000_000, Math.trunc(Number(amount) || 0)));
  const current = await getCreditWalletBalance(discordUserId);
  const next = mode === "set" ? safeAmount : mode === "remove" ? Math.max(0, current - safeAmount) : Math.min(1_000_000, current + safeAmount);
  const rows = await sql`
    INSERT INTO atlas_credit_wallets (discord_user_id, balance, updated_at)
    VALUES (${discordUserId}, ${next}, NOW())
    ON CONFLICT (discord_user_id) DO UPDATE SET balance = ${next}, updated_at = NOW()
    RETURNING balance
  ` as unknown as Record<string, unknown>[];
  const balance = Math.max(0, Number(rows[0]?.balance || next));
  const delta = balance - current;
  await sql`INSERT INTO atlas_wallet_transactions (id, discord_user_id, delta, balance_after, reason) VALUES (${randomUUID()}, ${discordUserId}, ${delta}, ${balance}, ${String(reason).slice(0, 120)})`;
  return balance;
}

export async function consumeCredits(accessId: string, cost: number, reason: string) {
  await ensureAccessSchema();
  const sql = getSql();
  const safeCost = Math.max(0, Math.min(1000, Math.trunc(Number(cost) || 0)));
  const current = await getActiveAccessById(accessId);
  if (!current) return { ok: false, balance: 0, planBalance: 0, packBalance: 0, referralBalance: 0, unlimited: false };
  const [packBalance, referralBalance] = await Promise.all([
    getCreditWalletBalance(current.discordUserId),
    getReferralWalletBalance(current.clerkUserId),
  ]);
  const totalBalance = current.creditsBalance < 0 ? -1 : Math.max(0, current.creditsBalance) + packBalance + referralBalance;
  if (!safeCost) {
    return { ok: true, balance: totalBalance, planBalance: current.creditsBalance, packBalance, referralBalance, unlimited: current.creditsBalance < 0 };
  }
  if (current.creditsBalance < 0) return { ok: true, balance: -1, planBalance: -1, packBalance, referralBalance, unlimited: true };
  if (totalBalance < safeCost) return { ok: false, balance: totalBalance, planBalance: current.creditsBalance, packBalance, referralBalance, unlimited: false };

  // 1) créditos incluídos na conta/plano; 2) créditos ganhos por convite; 3) packs comprados.
  const planDebit = Math.min(Math.max(0, current.creditsBalance), safeCost);
  let remaining = safeCost - planDebit;
  const referralDebit = Math.min(referralBalance, remaining);
  remaining -= referralDebit;
  const packDebit = remaining;

  let nextReferral = referralBalance;
  if (referralDebit > 0 && current.clerkUserId) {
    const referralRows = await sql`
      UPDATE atlas_referral_wallets
      SET balance = balance - ${referralDebit}, updated_at = NOW()
      WHERE clerk_user_id = ${current.clerkUserId} AND balance >= ${referralDebit}
      RETURNING balance
    ` as unknown as Record<string, unknown>[];
    if (!referralRows.length) {
      const refreshedReferral = await getReferralWalletBalance(current.clerkUserId);
      return { ok: false, balance: Math.max(0, current.creditsBalance) + packBalance + refreshedReferral, planBalance: current.creditsBalance, packBalance, referralBalance: refreshedReferral, unlimited: false };
    }
    nextReferral = Number(referralRows[0].balance);
  }

  let nextPack = packBalance;
  if (packDebit > 0) {
    const walletRows = await sql`
      UPDATE atlas_credit_wallets
      SET balance = balance - ${packDebit}, updated_at = NOW()
      WHERE discord_user_id = ${current.discordUserId} AND balance >= ${packDebit}
      RETURNING balance
    ` as unknown as Record<string, unknown>[];
    if (!walletRows.length) {
      if (referralDebit > 0 && current.clerkUserId) await sql`UPDATE atlas_referral_wallets SET balance = balance + ${referralDebit}, updated_at = NOW() WHERE clerk_user_id = ${current.clerkUserId}`;
      const refreshedPack = await getCreditWalletBalance(current.discordUserId);
      return { ok: false, balance: Math.max(0, current.creditsBalance) + refreshedPack + referralBalance, planBalance: current.creditsBalance, packBalance: refreshedPack, referralBalance, unlimited: false };
    }
    nextPack = Number(walletRows[0].balance);
  }

  let nextPlan = current.creditsBalance;
  if (planDebit > 0) {
    const keyRows = await sql`
      UPDATE atlas_access_keys
      SET credits_balance = credits_balance - ${planDebit}, updated_at = NOW()
      WHERE id = ${accessId} AND active = TRUE AND credits_balance >= ${planDebit}
      RETURNING credits_balance, discord_user_id
    ` as unknown as Record<string, unknown>[];
    if (!keyRows.length) {
      if (packDebit > 0) await sql`UPDATE atlas_credit_wallets SET balance = balance + ${packDebit}, updated_at = NOW() WHERE discord_user_id = ${current.discordUserId}`;
      if (referralDebit > 0 && current.clerkUserId) await sql`UPDATE atlas_referral_wallets SET balance = balance + ${referralDebit}, updated_at = NOW() WHERE clerk_user_id = ${current.clerkUserId}`;
      const [refreshedPack, refreshedReferral] = await Promise.all([getCreditWalletBalance(current.discordUserId), getReferralWalletBalance(current.clerkUserId)]);
      const refreshed = await getActiveAccessById(accessId);
      const refreshedPlan = refreshed?.creditsBalance ?? 0;
      return { ok: false, balance: Math.max(0, refreshedPlan) + refreshedPack + refreshedReferral, planBalance: refreshedPlan, packBalance: refreshedPack, referralBalance: refreshedReferral, unlimited: false };
    }
    nextPlan = Number(keyRows[0].credits_balance);
    await sql`INSERT INTO atlas_credit_transactions (id, access_key_id, discord_user_id, delta, balance_after, reason) VALUES (${randomUUID()}, ${accessId}, ${String(keyRows[0].discord_user_id)}, ${-planDebit}, ${nextPlan}, ${String(reason).slice(0, 120)})`;
  }
  if (packDebit > 0) await sql`INSERT INTO atlas_wallet_transactions (id, discord_user_id, delta, balance_after, reason) VALUES (${randomUUID()}, ${current.discordUserId}, ${-packDebit}, ${nextPack}, ${String(reason).slice(0, 120)})`;

  return { ok: true, balance: nextPlan + nextReferral + nextPack, planBalance: nextPlan, packBalance: nextPack, referralBalance: nextReferral, unlimited: false };
}

export async function adjustCreditsByDiscordId(discordUserId: string, mode: "add" | "remove" | "set", amount: number, reason = "bot-adjust") {
  await ensureKeySchema();
  const sql = getSql();
  const safeAmount = Math.max(0, Math.min(1_000_000, Math.trunc(Number(amount) || 0)));
  const rows = await sql`
    SELECT * FROM atlas_access_keys
    WHERE discord_user_id = ${discordUserId} AND active = TRUE AND (expires_at IS NULL OR expires_at > NOW())
    ORDER BY created_at DESC LIMIT 1
  ` as unknown as Record<string, unknown>[];
  if (!rows.length) return null;
  const record = toRecord(rows[0]);
  const current = record.creditsBalance;
  const next = mode === "set" ? safeAmount : current < 0 ? current : mode === "add" ? current + safeAmount : Math.max(0, current - safeAmount);
  await sql`UPDATE atlas_access_keys SET credits_balance = ${next}, updated_at = NOW() WHERE id = ${record.id}`;
  await sql`INSERT INTO atlas_credit_transactions (id, access_key_id, discord_user_id, delta, balance_after, reason) VALUES (${randomUUID()}, ${record.id}, ${discordUserId}, ${next < 0 ? 0 : next - Math.max(0, current)}, ${next}, ${String(reason).slice(0, 120)})`;
  return { ...record, creditsBalance: next };
}

export async function adjustCreditsByAccessKey(accessKey: string, mode: "add" | "remove" | "set", amount: number, reason = "bot-key-adjust") {
  await ensureKeySchema();
  const sql = getSql();
  const safeAmount = Math.max(0, Math.min(1_000_000, Math.trunc(Number(amount) || 0)));
  const rows = await sql`
    SELECT * FROM atlas_access_keys
    WHERE key_digest = ${hashAccessKey(accessKey)}
      AND active = TRUE
      AND (expires_at IS NULL OR expires_at > NOW())
    LIMIT 1
  ` as unknown as Record<string, unknown>[];
  if (!rows.length) return null;
  const record = toRecord(rows[0]);
  const current = record.creditsBalance;
  const next = mode === "set"
    ? safeAmount
    : current < 0
      ? current
      : mode === "add"
        ? Math.min(1_000_000, current + safeAmount)
        : Math.max(0, current - safeAmount);
  await sql`UPDATE atlas_access_keys SET credits_balance = ${next}, updated_at = NOW() WHERE id = ${record.id}`;
  await sql`INSERT INTO atlas_credit_transactions (id, access_key_id, discord_user_id, delta, balance_after, reason) VALUES (${randomUUID()}, ${record.id}, ${record.discordUserId}, ${next < 0 ? 0 : next - Math.max(0, current)}, ${next}, ${String(reason).slice(0, 120)})`;
  return { ...record, creditsBalance: next };
}

export async function markAccessUsed(id: string) {
  await ensureKeySchema();
  const sql = getSql();
  await sql`UPDATE atlas_access_keys SET last_used_at = NOW() WHERE id = ${id}`;
}

export async function revokeAccess(discordUserId: string) {
  await ensureKeySchema();
  const sql = getSql();
  const rows = await sql`
    UPDATE atlas_access_keys
    SET active = FALSE, session_version = session_version + 1, updated_at = NOW()
    WHERE discord_user_id = ${discordUserId} AND active = TRUE
    RETURNING id
  ` as unknown as Record<string, unknown>[];
  return rows.length > 0;
}

export async function revokeAccessKey(accessKey: string) {
  await ensureKeySchema();
  const sql = getSql();
  const rows = await sql`
    UPDATE atlas_access_keys
    SET active = FALSE, session_version = session_version + 1, updated_at = NOW()
    WHERE key_digest = ${hashAccessKey(accessKey)} AND active = TRUE
    RETURNING id
  ` as unknown as Record<string, unknown>[];
  return rows.length > 0;
}

export async function registerLoginAttempt(identityDigest: string) {
  await ensureKeySchema();
  const sql = getSql();
  const rows = await sql`
    INSERT INTO atlas_login_attempts (identity_digest, attempts)
    VALUES (${identityDigest}, 1)
    ON CONFLICT (identity_digest) DO UPDATE SET
      attempts = CASE
        WHEN atlas_login_attempts.window_started < NOW() - INTERVAL '10 minutes' THEN 1
        ELSE atlas_login_attempts.attempts + 1
      END,
      window_started = CASE
        WHEN atlas_login_attempts.window_started < NOW() - INTERVAL '10 minutes' THEN NOW()
        ELSE atlas_login_attempts.window_started
      END,
      updated_at = NOW()
    RETURNING attempts
  ` as unknown as Record<string, unknown>[];
  return Number(rows[0]?.attempts || 1) <= 10;
}

export async function clearLoginAttempts(identityDigest: string) {
  await ensureKeySchema();
  const sql = getSql();
  await sql`DELETE FROM atlas_login_attempts WHERE identity_digest = ${identityDigest}`;
}


export type SaleIntent = {
  trackingCode: string;
  discordUserId: string;
  discordUsername: string;
  clientName: string;
  durationCode: KeyDurationCode;
  ticketChannelId: string | null;
  expectedOfferId: string | null;
  expectedAmount: number | null;
  createdAt: string;
  expiresAt: string;
  usedAt: string | null;
};

function toSaleIntent(row: Record<string, unknown>): SaleIntent {
  return {
    trackingCode: String(row.tracking_code),
    discordUserId: String(row.discord_user_id),
    discordUsername: String(row.discord_username),
    clientName: String(row.client_name),
    durationCode: normalizeDuration(String(row.duration_code || "lifetime")),
    ticketChannelId: row.ticket_channel_id ? String(row.ticket_channel_id) : null,
    expectedOfferId: row.expected_offer_id ? String(row.expected_offer_id) : null,
    expectedAmount: row.expected_amount == null ? null : Number(row.expected_amount),
    createdAt: new Date(String(row.created_at)).toISOString(),
    expiresAt: new Date(String(row.expires_at)).toISOString(),
    usedAt: row.used_at ? new Date(String(row.used_at)).toISOString() : null,
  };
}

export async function registerSaleIntent(input: {
  trackingCode: string;
  discordUserId: string;
  discordUsername: string;
  clientName: string;
  duration?: string;
  ticketChannelId?: string;
  expectedOfferId?: string;
  expectedAmount?: number | null;
}) {
  await ensureAccessSchema();
  const sql = getSql();
  const trackingCode = String(input.trackingCode || "").trim().slice(0, 160);
  if (!trackingCode) throw new Error("trackingCode inválido.");
  const durationCode = normalizeDuration(input.duration);
  const amount = Number.isFinite(Number(input.expectedAmount)) ? Number(input.expectedAmount) : null;
  const rows = await sql`
    INSERT INTO atlas_sale_intents (
      tracking_code, discord_user_id, discord_username, client_name, duration_code,
      ticket_channel_id, expected_offer_id, expected_amount, expires_at
    ) VALUES (
      ${trackingCode}, ${String(input.discordUserId)}, ${String(input.discordUsername).slice(0, 100)},
      ${String(input.clientName).slice(0, 80)}, ${durationCode}, ${input.ticketChannelId || null},
      ${input.expectedOfferId || null}, ${amount}, NOW() + INTERVAL '48 hours'
    )
    ON CONFLICT (tracking_code) DO UPDATE SET
      ticket_channel_id = EXCLUDED.ticket_channel_id,
      expected_offer_id = EXCLUDED.expected_offer_id,
      expected_amount = EXCLUDED.expected_amount,
      expires_at = NOW() + INTERVAL '48 hours'
    RETURNING *
  ` as unknown as Record<string, unknown>[];
  return toSaleIntent(rows[0]);
}

export async function getSaleIntent(trackingCode: string, includeUsed = false) {
  await ensureAccessSchema();
  const sql = getSql();
  const rows = includeUsed
    ? await sql`SELECT * FROM atlas_sale_intents WHERE tracking_code = ${trackingCode} LIMIT 1` as unknown as Record<string, unknown>[]
    : await sql`SELECT * FROM atlas_sale_intents WHERE tracking_code = ${trackingCode} AND used_at IS NULL AND expires_at > NOW() LIMIT 1` as unknown as Record<string, unknown>[];
  return rows[0] ? toSaleIntent(rows[0]) : null;
}

export async function markSaleIntentUsed(trackingCode: string) {
  await ensureAccessSchema();
  const sql = getSql();
  await sql`UPDATE atlas_sale_intents SET used_at = COALESCE(used_at, NOW()) WHERE tracking_code = ${trackingCode}`;
}

export async function claimSale(input: {
  orderId: string;
  refId?: string;
  trackingCode: string;
  discordUserId: string;
  clientName: string;
  duration: string;
  ticketChannelId?: string | null;
  customerName?: string | null;
  customerEmail?: string | null;
  amount?: number | null;
  paymentMethod?: string | null;
  paidAt?: string | null;
}) {
  await ensureAccessSchema();
  const sql = getSql();
  const id = randomUUID();
  const durationCode = normalizeDuration(input.duration);
  const amount = Number.isFinite(Number(input.amount)) ? Number(input.amount) : null;
  const customerNameCiphertext = encryptSensitive(input.customerName);
  const customerEmailCiphertext = encryptSensitive(input.customerEmail);
  const rows = await sql`
    INSERT INTO atlas_sales (
      id, order_id, ref_id, tracking_code, discord_user_id, client_name, duration_code,
      ticket_channel_id, customer_name, customer_email, customer_name_ciphertext, customer_email_ciphertext, amount, payment_method, status, paid_at
    ) VALUES (
      ${id}, ${input.orderId}, ${input.refId || null}, ${input.trackingCode}, ${input.discordUserId},
      ${input.clientName.slice(0, 80)}, ${durationCode}, ${input.ticketChannelId || null},
      ${null}, ${null}, ${customerNameCiphertext}, ${customerEmailCiphertext}, ${amount}, ${input.paymentMethod || null},
      'processing', ${input.paidAt || null}
    )
    ON CONFLICT (order_id) DO UPDATE SET
      updated_at = NOW(),
      status = 'processing'
    WHERE atlas_sales.status = 'failed'
       OR (atlas_sales.status = 'processing' AND atlas_sales.updated_at < NOW() - INTERVAL '5 minutes')
    RETURNING *
  ` as unknown as Record<string, unknown>[];
  return rows.length > 0;
}

export async function completeSale(orderId: string, keyId: string, keyCiphertext: string) {
  await ensureAccessSchema();
  const sql = getSql();
  await sql`
    UPDATE atlas_sales
    SET status = 'paid', key_id = ${keyId}, key_ciphertext = ${keyCiphertext}, updated_at = NOW()
    WHERE order_id = ${orderId}
  `;
}

export async function failSale(orderId: string, notes: string) {
  await ensureAccessSchema();
  const sql = getSql();
  await sql`
    UPDATE atlas_sales
    SET status = 'failed', notes = ${String(notes).slice(0, 500)}, updated_at = NOW()
    WHERE order_id = ${orderId}
  `;
}

export async function markSaleMismatch(input: {
  orderId: string;
  refId?: string;
  trackingCode: string;
  discordUserId: string;
  clientName: string;
  duration: string;
  ticketChannelId?: string | null;
  amount?: number | null;
  paymentMethod?: string | null;
  notes: string;
}) {
  await ensureAccessSchema();
  const sql = getSql();
  const amount = Number.isFinite(Number(input.amount)) ? Number(input.amount) : null;
  await sql`
    INSERT INTO atlas_sales (
      id, order_id, ref_id, tracking_code, discord_user_id, client_name, duration_code,
      ticket_channel_id, amount, payment_method, status, notes
    ) VALUES (
      ${randomUUID()}, ${input.orderId}, ${input.refId || null}, ${input.trackingCode}, ${input.discordUserId},
      ${input.clientName.slice(0, 80)}, ${normalizeDuration(input.duration)}, ${input.ticketChannelId || null},
      ${amount}, ${input.paymentMethod || null}, 'mismatch', ${String(input.notes).slice(0, 500)}
    )
    ON CONFLICT (order_id) DO UPDATE SET status = 'mismatch', notes = EXCLUDED.notes, updated_at = NOW()
  `;
}

export async function getSaleStatusByTracking(trackingCode: string) {
  await ensureAccessSchema();
  const sql = getSql();
  const rows = await sql`
    SELECT status, delivered_at FROM atlas_sales
    WHERE tracking_code = ${trackingCode}
    ORDER BY created_at DESC
    LIMIT 1
  ` as unknown as Record<string, unknown>[];
  if (!rows[0]) return "waiting";
  if (rows[0].delivered_at) return "delivered";
  return String(rows[0].status || "waiting");
}

export async function listPendingSaleDeliveries(limit = 20) {
  await ensureAccessSchema();
  const sql = getSql();
  const safeLimit = Math.max(1, Math.min(100, Math.trunc(limit)));
  const rows = await sql`
    SELECT s.*, k.expires_at AS key_expires_at
    FROM atlas_sales s
    LEFT JOIN atlas_access_keys k ON k.id = s.key_id
    WHERE s.status = 'paid' AND s.delivered_at IS NULL AND s.key_ciphertext IS NOT NULL
    ORDER BY s.created_at ASC
    LIMIT ${safeLimit}
  ` as unknown as Record<string, unknown>[];
  return rows;
}

export async function acknowledgeSaleDelivery(orderId: string) {
  await ensureAccessSchema();
  const sql = getSql();
  const rows = await sql`
    UPDATE atlas_sales
    SET delivered_at = COALESCE(delivered_at, NOW()), key_ciphertext = NULL, updated_at = NOW()
    WHERE order_id = ${orderId} AND status = 'paid'
    RETURNING id
  ` as unknown as Record<string, unknown>[];
  return rows.length > 0;
}

export async function getSaleByOrderOrRef(orderId?: string, refId?: string) {
  await ensureAccessSchema();
  const sql = getSql();
  if (orderId) {
    const rows = await sql`SELECT * FROM atlas_sales WHERE order_id = ${orderId} LIMIT 1` as unknown as Record<string, unknown>[];
    if (rows[0]) return rows[0];
  }
  if (refId) {
    const rows = await sql`SELECT * FROM atlas_sales WHERE ref_id = ${refId} ORDER BY created_at DESC LIMIT 1` as unknown as Record<string, unknown>[];
    if (rows[0]) return rows[0];
  }
  return null;
}

export async function markSaleReversed(orderId: string, status: "refund" | "chargeback") {
  await ensureAccessSchema();
  const sql = getSql();
  const rows = await sql`
    UPDATE atlas_sales
    SET status = ${status}, updated_at = NOW(), key_ciphertext = NULL
    WHERE order_id = ${orderId}
    RETURNING key_id
  ` as unknown as Record<string, unknown>[];
  return rows[0]?.key_id ? String(rows[0].key_id) : null;
}

export async function revokeAccessKeyById(id: string) {
  await ensureAccessSchema();
  const sql = getSql();
  const rows = await sql`
    UPDATE atlas_access_keys
    SET active = FALSE, session_version = session_version + 1, updated_at = NOW()
    WHERE id = ${id} AND active = TRUE
    RETURNING id
  ` as unknown as Record<string, unknown>[];
  return rows.length > 0;
}

function toReviewRecord(row: Record<string, unknown>): ReviewRecord {
  return {
    id: String(row.id),
    clerkUserId: String(row.clerk_user_id),
    accessKeyId: String(row.access_key_id),
    displayName: String(row.display_name || "Criador RageCore"),
    planTier: normalizePlanTier(String(row.plan_tier || "basic")),
    rating: Math.max(1, Math.min(5, Number(row.rating || 5))),
    body: String(row.body || ""),
    approved: Boolean(row.approved),
    createdAt: row.created_at ? new Date(String(row.created_at)).toISOString() : new Date().toISOString(),
    updatedAt: row.updated_at ? new Date(String(row.updated_at)).toISOString() : new Date().toISOString(),
  };
}

export async function listPublishedReviews(limit = 60) {
  await ensureAccessSchema();
  const sql = getSql();
  const safeLimit = Math.max(1, Math.min(100, Math.trunc(limit)));
  const rows = await sql`
    SELECT * FROM atlas_reviews
    WHERE approved = TRUE
    ORDER BY updated_at DESC
    LIMIT ${safeLimit}
  ` as unknown as Record<string, unknown>[];
  return rows.map(toReviewRecord);
}

export async function upsertReviewForAccess(access: AccessRecord, clerkUserId: string, ratingValue: number, bodyValue: string) {
  await ensureAccessSchema();
  const sql = getSql();
  const rating = Math.max(1, Math.min(5, Math.trunc(Number(ratingValue) || 5)));
  const body = String(bodyValue || "").trim().slice(0, 420);
  if (body.length < 8) throw new Error("review_too_short");
  const rows = await sql`
    INSERT INTO atlas_reviews (id, clerk_user_id, access_key_id, display_name, plan_tier, rating, body, approved)
    VALUES (${randomUUID()}, ${clerkUserId}, ${access.id}, ${access.clientName}, ${access.planTier}, ${rating}, ${body}, TRUE)
    ON CONFLICT (clerk_user_id) DO UPDATE SET
      access_key_id = EXCLUDED.access_key_id,
      display_name = EXCLUDED.display_name,
      plan_tier = EXCLUDED.plan_tier,
      rating = EXCLUDED.rating,
      body = EXCLUDED.body,
      approved = TRUE,
      updated_at = NOW()
    RETURNING *
  ` as unknown as Record<string, unknown>[];
  return toReviewRecord(rows[0]);
}



export async function consumeRateLimit(identityDigest: string, limitValue: number, windowSecondsValue: number) {
  await ensureAccessSchema();
  const sql = getSql();
  const limit = Math.max(1, Math.min(10_000, Math.trunc(limitValue)));
  const windowSeconds = Math.max(1, Math.min(86_400, Math.trunc(windowSecondsValue)));
  const cutoff = new Date(Date.now() - windowSeconds * 1000).toISOString();
  const rows = await sql`
    INSERT INTO atlas_rate_limits (identity_digest, hits, window_started, updated_at)
    VALUES (${identityDigest}, 1, NOW(), NOW())
    ON CONFLICT (identity_digest) DO UPDATE SET
      hits = CASE WHEN atlas_rate_limits.window_started < ${cutoff}::timestamptz THEN 1 ELSE atlas_rate_limits.hits + 1 END,
      window_started = CASE WHEN atlas_rate_limits.window_started < ${cutoff}::timestamptz THEN NOW() ELSE atlas_rate_limits.window_started END,
      updated_at = NOW()
    RETURNING hits
  ` as unknown as Record<string, unknown>[];
  return Number(rows[0]?.hits || 1) <= limit;
}

export async function listReviewsForModeration(limit = 100) {
  await ensureAccessSchema();
  const sql = getSql();
  const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit)));
  const rows = await sql`SELECT * FROM atlas_reviews ORDER BY updated_at DESC LIMIT ${safeLimit}` as unknown as Record<string, unknown>[];
  return rows.map(toReviewRecord);
}

export async function setReviewApproval(idValue: string, approved: boolean) {
  await ensureAccessSchema();
  const sql = getSql();
  const id = String(idValue).trim().slice(0, 80);
  const rows = await sql`
    UPDATE atlas_reviews SET approved = ${Boolean(approved)}, updated_at = NOW()
    WHERE id = ${id}
    RETURNING *
  ` as unknown as Record<string, unknown>[];
  return rows[0] ? toReviewRecord(rows[0]) : null;
}

export async function deleteReview(idValue: string) {
  await ensureAccessSchema();
  const sql = getSql();
  const id = String(idValue).trim().slice(0, 80);
  const rows = await sql`DELETE FROM atlas_reviews WHERE id = ${id} RETURNING id` as unknown as Record<string, unknown>[];
  return rows.length > 0;
}


export async function touchPresence(identityKeyValue: string, labelValue?: string | null) {
  await ensureAccessSchema();
  const sql = getSql();
  const identityKey = String(identityKeyValue || "guest").trim().slice(0, 120) || "guest";
  const label = String(labelValue || "").trim().slice(0, 120) || null;
  await sql`
    INSERT INTO atlas_presence (identity_key, label, last_seen, created_at)
    VALUES (${identityKey}, ${label}, NOW(), NOW())
    ON CONFLICT (identity_key) DO UPDATE SET
      label = COALESCE(EXCLUDED.label, atlas_presence.label),
      last_seen = NOW()
  `;
}

export type AtlasPublicStatus = {
  online: boolean;
  responseMs: number;
  accounts: number;
  activeNow: number;
  activeKeys: number;
  buildsToday: number;
};

export async function getAtlasPublicStatus(): Promise<AtlasPublicStatus> {
  await ensureAccessSchema();
  const sql = getSql();
  const started = Date.now();
  const rows = await sql`
    WITH accounts AS (
      SELECT COUNT(DISTINCT discord_user_id)::int AS total FROM atlas_access_keys
    ),
    active AS (
      SELECT COUNT(*)::int AS total
      FROM atlas_access_keys
      WHERE active = TRUE AND (expires_at IS NULL OR expires_at > NOW())
    ),
    presence AS (
      SELECT COUNT(*)::int AS total
      FROM atlas_presence
      WHERE last_seen > NOW() - INTERVAL '15 minutes'
    ),
    builds AS (
      SELECT COUNT(*)::int AS total
      FROM atlas_credit_transactions
      WHERE delta < 0
        AND created_at >= DATE_TRUNC('day', NOW())
        AND reason ILIKE 'export%'
    )
    SELECT
      (SELECT total FROM accounts) AS accounts,
      (SELECT total FROM active) AS active_keys,
      (SELECT total FROM presence) AS active_now,
      (SELECT total FROM builds) AS builds_today
  ` as unknown as Record<string, unknown>[];
  const row = rows[0] || {};
  return {
    online: true,
    responseMs: Math.max(1, Date.now() - started),
    accounts: Number(row.accounts || 0),
    activeNow: Number(row.active_now || 0),
    activeKeys: Number(row.active_keys || 0),
    buildsToday: Number(row.builds_today || 0),
  };
}


export async function saveAtlasProject(accessKeyIdValue: string, kindValue: string, nameValue: string, payloadValue: unknown) {
  await ensureAccessSchema();
  const sql = getSql();
  const accessKeyId = String(accessKeyIdValue).trim().slice(0, 100);
  const kind = String(kindValue).trim().replace(/[^a-z0-9_-]/gi, "").slice(0, 40) || "project";
  const name = String(nameValue).trim().slice(0, 90) || "Projeto RageCore";
  const id = randomUUID();
  const payload = JSON.stringify(payloadValue ?? {});
  const rows = await sql`
    INSERT INTO atlas_projects (id, access_key_id, kind, name, payload)
    VALUES (${id}, ${accessKeyId}, ${kind}, ${name}, ${payload}::jsonb)
    RETURNING id, kind, name, payload, created_at, updated_at
  ` as unknown as Record<string, unknown>[];
  return rows[0] || null;
}

export async function listAtlasProjects(accessKeyIdValue: string, kindValue?: string) {
  await ensureAccessSchema();
  const sql = getSql();
  const accessKeyId = String(accessKeyIdValue).trim().slice(0, 100);
  const kind = kindValue ? String(kindValue).trim().replace(/[^a-z0-9_-]/gi, "").slice(0, 40) : "";
  const rows = kind
    ? await sql`SELECT id, kind, name, payload, created_at, updated_at FROM atlas_projects WHERE access_key_id = ${accessKeyId} AND kind = ${kind} ORDER BY updated_at DESC LIMIT 30`
    : await sql`SELECT id, kind, name, payload, created_at, updated_at FROM atlas_projects WHERE access_key_id = ${accessKeyId} ORDER BY updated_at DESC LIMIT 30`;
  return rows as unknown as Record<string, unknown>[];
}
