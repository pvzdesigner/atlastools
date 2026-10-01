# ATLAS v8.36.11 — Build Fix

Corrigido o erro de compilação em `lib/auth/database.ts` causado por duas declarações `const rows` no mesmo escopo de `bindAccessKeyToClerk`.

A primeira consulta continua buscando a key; a consulta de atualização agora usa `updatedRows`.

O comportamento de estoque permanece:
- key de lote criada com `active = false`
- `expires_at = NULL`
- ativação e início da validade somente no vínculo pelo cliente
