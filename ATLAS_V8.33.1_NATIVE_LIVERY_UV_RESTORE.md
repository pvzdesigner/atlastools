# ATLAS FiveM Tools v8.33.1 — Native Livery UV Restore

## Correção principal
A v8.33.0 colocou o `textureeditor` em um Livery Mapper novo que criava uma projeção artificial em seis vistas. Em veículos reais isso podia ligar vértices de vistas diferentes e gerar o wireframe “teia” mostrado no bug report.

A v8.33.1 remove esse fluxo da rota ativa e restaura a interface original do **ATLAS Texture Studio**.

## Funcionamento novo/restaurado
- O editor lista as texturas/camadas reais do YTD.
- Liveries ligadas pelo shader são detectadas e priorizadas automaticamente.
- Para cada camada selecionada, o ATLAS lê o `textureReference` do material e usa o `uvChannel` real daquele sampler.
- `DiffuseSampler2` em `vehicle_paint3` continua usando UV#2 (channel 1).
- O wireframe é desenhado usando a UV nativa da camada selecionada, sem criar sheet em seis vistas.
- O preview 3D força a textura selecionada somente nos meshes vinculados a ela e usa o mesmo canal UV exibido no canvas.
- A textura pode ser importada, movida e redimensionada diretamente sobre a UV real.
- O download de UVMap continua usando o wireframe nativo em 4096×4096.
- Exportação continua em modo FiveM Safe: altera o YTD selecionado e preserva YFT/YDD byte a byte.

## Interface
- `textureeditor` voltou a abrir `TextureReplacer`/Texture Studio.
- O hub voltou a chamar a ferramenta de **Texture Studio**.
- Slots de livery recebem badge `LIVERY` e mostram o canal UV/quantidade de meshes vinculados.
- O painel selecionado informa explicitamente quando está usando uma livery nativa.

## Validação
- Security scan: PASS.
- UI regression: 13/13 PASS.
- Native Livery UV regression: 11/11 PASS.
- Transpile sintático dos TSX alterados: PASS.
- `tsc --noEmit` completo não pôde ser concluído neste ambiente porque `node_modules` não estava instalado; `npm ci` excedeu o tempo disponível.
