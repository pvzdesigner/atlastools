# ATLAS v8.36.17 — TRUE NEON BUILD FIX

Corrige os três erros de TypeScript introduzidos na implementação de Neon real:

- `lib/rage/parser.ts`: `textureObjectOffset` agora faz parte do tipo local de `textureReferences`.
- `scripts/inspect-rmp-neon.ts`: usa `parseRageAsset`, que é a API exportada pelo parser.
- `scripts/test-true-neon-binary.ts`: remove dependência de Bun e usa `node:fs/promises` (`writeFile`).

Nenhuma lógica de exportação YTD/YFT foi removida.
