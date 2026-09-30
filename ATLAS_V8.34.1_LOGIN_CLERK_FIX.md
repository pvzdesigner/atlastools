# ATLAS v8.34.1 — Login / Clerk Fix

- Corrige a landing que desativava o botão Google quando o banco/licenciamento ainda não estava configurado.
- Clerk agora é validado separadamente de DATABASE_URL, KEY_PEPPER e SESSION_SECRET.
- Usuário pode autenticar com Google sempre que as duas chaves Clerk estiverem presentes.
- Depois do login, o sistema de plano/keys é validado sem confundir falha de banco com falha de autenticação.
- A rota /sign-in agora mostra um diagnóstico seguro se as chaves Clerk estiverem ausentes, em vez de montar o componente sem ClerkProvider.

## Variáveis mínimas para o botão Google funcionar

- NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
- CLERK_SECRET_KEY

## Variáveis necessárias para liberar workspace/plano/keys

- DATABASE_URL
- KEY_PEPPER (32+ caracteres)
- SESSION_SECRET (32+ caracteres)

Após alterar variáveis na Vercel, faça um novo deploy.
