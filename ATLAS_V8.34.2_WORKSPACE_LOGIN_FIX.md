# ATLAS v8.34.2 — Workspace Login Fix

## Correção
- Usuário autenticado no Clerk não fica mais preso na landing quando o backend de créditos/licenças está ausente ou temporariamente indisponível.
- Após login Google, o ATLAS abre o workspace normalmente.
- Se DATABASE_URL / KEY_PEPPER / SESSION_SECRET estiverem corretos, a conta FREE é criada/carregada normalmente e recebe o saldo real do backend.
- Se o backend de acesso falhar, o workspace abre em fallback ATLAS FREE com 0 créditos locais.
- O fallback NÃO libera exportações grátis: endpoints de exportação/créditos continuam fazendo validação server-side.
- A landing permanece apenas para usuário deslogado (ou erro real do Clerk).
- O menu FREE agora mostra o saldo realmente carregado em vez de texto fixo de 25 créditos.

## Motivo do bug da v8.34.1
A v8.34.1 separou corretamente Clerk de DATABASE_URL, mas ainda retornava AccessGate depois do login quando `isAccessConfigured()` era falso ou quando a consulta ao banco falhava. Como `AccessGate` é a landing page, o usuário aparecia autenticado (avatar do Clerk) mas nunca chegava ao ToolsHub.
