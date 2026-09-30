# ATLAS v8.36.2 — Key Core Isolation Fix

Correção do erro exibido no site: “O banco do ATLAS precisa concluir a migração automática de keys” e do falso erro do `/gerarkey` depois de uma key já ter sido gravada.

## Causa real

A v8.36.1 ainda verificava `atlas_credit_transactions`, `atlas_credit_wallets`, `atlas_wallet_transactions` e `atlas_login_attempts` dentro de `ensureKeySchema()`. Se qualquer tabela auxiliar estivesse ausente, antiga ou sem permissão, o sistema tentava DDL e bloqueava o fluxo principal de licença. No endpoint do bot, a key também podia ser criada e a resposta virar 500 apenas porque a consulta da carteira de packs falhou depois.

## Correções

- `ensureKeySchema()` valida e migra somente `atlas_access_keys`.
- Tabelas de créditos/wallet/rate-limit foram removidas do caminho crítico.
- `/gerarkey` não falha mais porque `atlas_credit_wallets` ou tabelas de auditoria não existem.
- Leitura da carteira de packs agora retorna 0 quando a tabela auxiliar ainda não existe/não está acessível, sem invalidar a key criada.
- Rate limit continua best-effort no vínculo Google + key.
- O schema completo ainda cria as tabelas auxiliares para recursos que realmente precisam delas.
- Mensagens de erro não mandam mais “dar redeploy” quando o problema real é permissão/schema da tabela principal.
- Todas as correções anteriores de login/workspace/livery foram mantidas.
