# ATLAS v8.36.18 — TRUE NEON FROM SCRATCH

## Problema corrigido
A camada Neon anterior apenas criava uma textura/preview e tentava rebindar um sampler existente. Isso não criava uma segunda superfície emissiva: a pintura normal podia ser substituída e veículos sem emissive nativo não funcionavam.

## Implementação
- O Texture Studio cria uma nova textura `atlas_neon_*` dentro do YTD.
- A textura é exportada em DXT5/BC3, com mipmaps e resolução de trabalho até 4096.
- O YFT recebe um novo material baseado em `vehicle_lightsemissive`.
- A malha nativa da livery é duplicada por referência de geometria; vértices, índices, UVs, normais, skeleton e geometria original permanecem intactos.
- A nova cópia recebe o material emissivo e usa a mesma UV da livery.
- A pintura normal continua na malha original abaixo da camada emissiva.
- A nova textura emissiva fica transparente fora da arte. Fundos pretos quase puros são tratados como transparentes para evitar uma superfície preta sobre a pintura.
- Não é necessário que o carro já tenha um `EmissiveSampler`.

## Referência técnica
A estrutura segue o padrão de veículos GTA V que usam `vehicle_lightsemissive`: uma malha emissiva separada, com textura colorida/transparente, sobre a geometria do veículo.

## Validação
- YFT sem emissive nativo: `stitvoador.yft` e `angelvoador.yft` receberam nova material `vehicle_lightsemissive` e duplicação das 6 malhas de livery, sem warnings no parser.
- YTD novo: `atlas_neon_*` criado em 2048×2048, DXT5, 12 mipmaps, reimportado pelo parser sem warnings.
- YFT com emissive existente: `RMPPALMEIRAS.yft` recebeu a nova camada sem quebrar as geometrias existentes.
