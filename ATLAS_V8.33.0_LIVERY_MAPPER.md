# ATLAS FiveM Tools v8.33.0 — Livery Mapper

## O que mudou
- `textureeditor` agora abre um Livery Mapper dedicado a veículos.
- Fluxo em 2 etapas: selecionar painéis -> gerar/pintar sheet -> preview 3D -> exportar.
- Seleção de painéis no próprio modelo 3D e em lista lateral.
- Seleção automática de carroceria, portas, capô, teto, para-choques, paralamas e saias; vidros/rodas/interior/luzes ficam fora por padrão.
- Sheet gerado por projeção de seis vistas em 1024/2048/4096.
- Editor em camadas reaproveita o `TextureWorkbench` do ATLAS: brush, fill, imagens, flip, undo/redo, opacidade e layers.
- Preview 3D ao vivo usa `uvOverrides` e o sheet atual.
- Export automático escolhe dois modos:
  - **Native Livery UV#2**: quando todos os painéis selecionados possuem sampler de livery e canal UV nativo editável. O ATLAS grava o sheet no YTD, altera somente o canal de livery, espelha o patch nos YFT/LODs correspondentes e ajusta `vehicles.meta`/`carvariations.meta` quando presentes.
  - **Universal Bake**: fallback para veículos sem slot de livery comprovado. A arte do sheet é projetada de volta nos diffuse originais por triângulo e o YFT fica intacto.
- Export inclui `livery_sheet.png` e `livery_design.png`.
- `patchDrawableUvs` agora aceita `channel?: number`, mantendo compatibilidade com os editores antigos.

## Arquivos principais
- `components/livery-mapper.tsx`
- `lib/vehicle/livery-mapper.ts`
- `lib/rage/resource-rebuild.ts`
- `components/atlas-workspace.tsx`
- `components/tools-hub.tsx`
- `app/globals.css`

## Validação executada
- security scan: PASS
- UI regression: 13/13
- Livery Mapper regression: 12/12
- TypeScript strict isolado do motor de projeção: PASS
- Transpile TS/TSX dos arquivos modificados: PASS

O `next build` completo não foi executado localmente porque o ambiente não tinha todas as dependências npm em cache e o install offline falhou por pacote ausente.
