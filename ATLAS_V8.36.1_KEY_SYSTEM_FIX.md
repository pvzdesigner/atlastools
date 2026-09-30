# ATLAS v8.36.1 — Key System Fix

Correções focadas nos dois erros reportados: `/gerarkey` retornando "Falha interna ao processar a key" e o site retornando "Não foi possível vincular a key agora".

## Alterações
- O sistema de keys ganhou um schema mínimo isolado (`ensureKeySchema`). Gerar/vincular key não depende mais de tabelas de reviews, vendas, referrals, projects ou migrações de PII.
- Em produção, o backend primeiro verifica se o schema já existe e evita DDL desnecessário. Migração automática só roda quando tabela/coluna realmente está ausente.
- Auditoria de créditos não invalida mais uma key que já foi gravada com sucesso.
- O vínculo Google + key continua válido mesmo se a limpeza de rate-limit ou o cookie legado falhar; Clerk é a identidade principal.
- `SESSION_SECRET` deixou de ser requisito para `/gerarkey` e para o vínculo Clerk + key. Continua recomendado para compatibilidade legada.
- Banco pode ser informado por `DATABASE_URL`, `POSTGRES_URL`, `POSTGRES_URL_NON_POOLING` ou `NEON_DATABASE_URL`.
- Colagens de key agora normalizam hífens Unicode e caracteres invisíveis.
- A API do bot retorna diagnóstico sanitizado para erro de configuração, banco offline, permissão ou schema em vez de esconder tudo como erro interno.
- Falha opcional da wallet de referral não derruba mais a sessão principal.

## Validação local
- Key/link regression: 12/12
- Clerk regression: 7/7
- Workspace regression: 9/9
- UI regression: 13/13
- Security scan: PASS

Observação: a conexão real com o banco da produção depende das variáveis do deployment; este pacote não contém nem inventa credenciais.
