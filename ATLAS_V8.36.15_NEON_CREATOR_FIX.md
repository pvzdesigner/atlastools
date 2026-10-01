# ATLAS v8.36.15 — Neon Creator Fix

- Corrigida a detecção: a camada Neon não fica mais bloqueada apenas porque o parser não conseguiu provar o vínculo do EmissiveSampler com o mesmo mesh da livery.
- Adicionado fallback global para encontrar a textura emissiva real do mesmo YTD e usar a UV da livery selecionada.
- O ATLAS prioriza emissive/neon/livery/decal/sign e evita texturas de farol, brake, turn, lamp, interior etc.
- Corrigido o layout da barra esquerda: NEON / EMISSIVE agora ocupa apenas uma linha pequena e a lista de texturas volta a ocupar todo o espaço restante com scroll.
- A textura Neon continua separada da pintura normal e é exportada no sampler emissivo selecionado.
