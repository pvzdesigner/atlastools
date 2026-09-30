# ATLAS v8.36.8 — Batch Key Fix

- Corrigida a geração de keys em lote no Supabase/Postgres.
- Removido o uso de `jsonb_to_recordset()` no caminho principal do lote.
- Inserção agora usa bulk INSERT nativo do Postgres.js em blocos de 250 registros.
- Lote inteiro é inserido dentro de transação para evitar lote parcialmente criado.
- `expires_at` agora é calculado corretamente para 30d, 90d e 365d.
- Auditoria de créditos continua opcional e não derruba a geração das keys.
- Endpoint agora retorna o erro real sanitizado em vez de apenas “Falha interna”.
- Limite continua em 1–1000 keys por lote.
