# ATLAS v8.36.3 — Supabase/Postgres Driver

- Remove dependência do driver HTTP específico do Neon no backend de autenticação/keys.
- `DATABASE_URL` agora usa um driver PostgreSQL genérico (`postgres` / postgres.js).
- Compatível com Supabase Transaction Pooler (PgBouncer), Neon e PostgreSQL padrão.
- `prepare: false` evita prepared statements incompatíveis com transaction pooling.
- Mantém Clerk, keys, créditos e todo o fluxo de livery existente.
- Nenhuma variável `NEON_*` é necessária.
