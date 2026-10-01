# ATLAS v8.36.14 — Texture Studio Neon Creator

## O que entrou
- Criador **NEON / EMISSIVE** dentro do Texture Studio ativo.
- Camada virtual de Neon aparece junto das camadas quando uma livery válida está selecionada.
- Detecção de `EmissiveSampler` / `EmissionSampler`.
- A arte Neon usa a mesma UV da livery e é reprojetada para o UV do sampler emissivo quando necessário.
- PNG/WEBP/JPG podem ser enviados como arte Neon.
- A camada Neon fica visualmente acima da pintura no canvas usando composição `screen`.
- Exportação grava a arte na textura emissiva real do YTD, sem misturá-la na textura normal.
- Texturas emissivas pequenas podem ser ampliadas para uma resolução de trabalho de até 4096px.
- Se o veículo não tiver sampler/material emissivo detectável, o ATLAS informa isso em vez de criar uma textura que não teria efeito no jogo.

## Fluxo
1. Carregar o veículo.
2. Selecionar a textura de livery/carroceria.
3. Clicar em **Criar camada Neon**.
4. Enviar a arte Neon usando a mesma UV da livery.
5. Exportar o YTD.

A textura emissiva permanece separada da pintura normal.
