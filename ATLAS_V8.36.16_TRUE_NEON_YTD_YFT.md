# ATLAS v8.36.16 — True Neon YTD/YFT

## Correção
A camada Neon do Texture Studio não é mais apenas uma sobreposição de preview nem substitui silenciosamente a textura emissiva existente.

## Fluxo real
1. O usuário seleciona a livery.
2. ATLAS encontra o sampler emissivo nativo do material.
3. A arte Neon é reprojetada pela UV da livery.
4. O exportador cria uma NOVA entrada de textura no `.ytd`, com nome `atlas_neon_*`.
5. O hash table e a coleção de texturas do YTD são atualizados.
6. O YFT é rebindado: o parâmetro emissivo passa a apontar para a nova textura `atlas_neon_*`.
7. A textura emissiva original permanece no YTD.
8. O preview continua mostrando Neon sobre a pintura.

## Segurança
- Não altera vértices, faces, normais ou skeleton.
- Não cria sampler fictício.
- Usa o sampler emissivo que já existe no material.
- Se o material não possuir um sampler emissivo nativo utilizável, a exportação é recusada em vez de gerar um YTD que não funcionará no jogo.
- YTD é validado após a criação da nova textura.

## Limitação técnica
Adicionar uma textura a um `.ytd` não faz o GTA V emitir luz sozinho. É necessário existir um material/shader emissivo no `.yft`. O ATLAS usa esse sampler real e apenas cria/referencia a nova textura Neon.
