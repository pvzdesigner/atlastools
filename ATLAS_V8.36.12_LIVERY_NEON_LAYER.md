# ATLAS v8.36.12 — Livery Neon / Emissive Layer

- Livery Mapper now detects EmissiveSampler/EmissionSampler references from the vehicle material.
- Adds a separate NEON / EMISSIVE layer using the same organized body UV sheet.
- Neon art is baked into the emissive texture using the sampler's proven UV channel when available.
- Normal livery and emissive texture remain separate YTD textures; neon is visually above the normal paint.
- The preview stacks normal artwork and neon artwork with screen blending.
- If a vehicle has no emissive sampler, ATLAS refuses to pretend it can create a working neon texture without modifying the YFT material/shader.
