# ATLAS V17 — Browser Editor Suite

Esta é a estrutura completa atual do ATLAS Tools, sem executável e sem integração com Photoshop.

## Texture Editor Live
- OBJ direto no navegador.
- YDD com conversão automática para OBJ.
- YTD/PNG/JPG/WEBP como textura.
- Preview 3D em tempo real.
- UV real e UV organizada.
- Editor por camadas.
- Pintura, borracha, fill e conta-gotas.
- Texto editável com fonte, peso, itálico, alinhamento, fill, contorno e sombra.
- Formas: retângulo, círculo e linha.
- Seleção por clique e marquee.
- Bounding box visual.
- Snap e guias magnéticas.
- Alinhamento em seis direções.
- Fit contain / fit cover.
- Move, escala livre/proporcional, rotação, flip, centralização, duplicação e lock.
- Recorte retangular e máscara retangular.
- Undo/redo e atalhos de teclado.
- Colar imagens direto da área de transferência.
- Pintura direta no modelo 3D quando usando UV real.
- Exportação PNG.

## Vehicle Editor
O Vehicle Editor utiliza o mesmo TextureWorkbench central. Portanto recebe as ferramentas de camadas, texto, formas, seleção, transforms, snap, máscaras e atalhos sem manter uma implementação paralela.

O fluxo existente de UV do veículo permanece com modos Peça / Carro / YTD, preview 3D, seleção de partes, pintura e composição de texturas.

## Limpeza desta versão
- removida a infraestrutura antiga de Photoshop Link;
- removidas APIs de pareamento/plugin do Photoshop;
- removido banco/bridge do ATLAS Link;
- removido download do plugin CEP;
- editor renomeado internamente para Texture Editor Live;
- projeto entregue como fonte Next.js completa.

## Build
Use Node 24.x:

```bash
npm ci
npm run build
npm run start
```

O projeto exige as variáveis de ambiente já usadas pelo ATLAS para autenticação, banco, créditos e demais serviços.
