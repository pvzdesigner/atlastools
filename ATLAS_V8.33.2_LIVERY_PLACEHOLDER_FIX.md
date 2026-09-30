# ATLAS v8.33.2 — Livery Placeholder Fix

## Corrigido

- Slots minúsculos como `blank`/`dummy` não são mais bloqueados quando o próprio shader confirma que eles são a livery nativa (`DiffuseSampler2` / slot `livery`).
- O nome do arquivo e o tamanho 4x4 deixam de ter prioridade sobre o vínculo real do shader.
- O botão **Colocar textura** fica habilitado nesses casos.
- O preview continua usando a UV nativa correta (ex.: UV#2).
- Quando uma livery nativa usa um placeholder 4x4, o ATLAS pode ampliar somente esse slot para uma resolução útil baseada na arte enviada, até 4096px.
- A reconstrução do YTD realoca a página GPU quando necessário, sem alterar YFT/YDD nem remapear UVs.
- A validação após exportação confere a nova resolução do slot e preserva o formato original.

## Regra importante

`blank 4x4` + vínculo real com `DiffuseSampler2/livery` = **canvas de livery editável**.

`blank 4x4` sem vínculo de livery = **slot técnico bloqueado**.
