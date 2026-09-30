# ATLAS v8.36.4 — Supabase Connection Diagnostics

- Mantém Postgres.js com `prepare:false` para Supabase Shared Pooler.
- Valida DATABASE_URL antes de abrir conexão.
- Detecta URL Direct/IPv6, usuário do pooler incorreto, porta errada, placeholder de senha e URI inválida.
- `/api/bot/access` agora diferencia autenticação, DNS, timeout, SSL, permissão e schema sem expor segredos.
- As mensagens incluem `v8.36.4`, permitindo confirmar se o bot está chamando o deployment correto.
- Adicionada ação autenticada `diagnose` ao endpoint do bot para retornar apenas host/porta/provider mascarados.
