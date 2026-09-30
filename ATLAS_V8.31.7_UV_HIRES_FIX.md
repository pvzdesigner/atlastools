# ATLAS v8.31.7 — UV Hi-Res Fix

- UV preview no longer inherits the YTD slot resolution.
- UV-only mode renders at 2048x2048.
- UV download exports at 4096x4096.
- Shared wireframe edges are deduplicated before drawing to avoid overdraw/blur.
- Texture/UV combined mode uses a minimum high-resolution working canvas while keeping the texture source unchanged.
- No UV organizer reintroduced.
- FiveM Safe export flow unchanged.
