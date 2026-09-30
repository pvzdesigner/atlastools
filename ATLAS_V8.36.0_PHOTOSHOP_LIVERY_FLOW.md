# ATLAS v8.36.0 — Photoshop Livery Flow

This replaces the previous livery-remap UI with the workflow the user actually requested:

1. Upload the vehicle resource (ZIP or YFT + YTD).
2. ATLAS automatically detects paintable body meshes.
3. It builds a clean six-view Photoshop sheet (left, right, top, front, rear, optional underside).
4. Projection is per TRIANGLE/CORNER using the real face normal. Shared vertices no longer create the spider-web/seam bug from the old per-vertex projection.
5. Download `*-uvmap-organizada.png`.
6. Paint it externally in Photoshop/Photopea/GIMP/Krita.
7. Upload the finished PNG.
8. ATLAS inverse-bakes every projected triangle back into the vehicle's ORIGINAL UV and rebuilds the original YTD texture(s), preserving untouched textures and mipmaps.
9. Download the ready YTD. In this mode the original YFT does not need to be replaced because the organized sheet is an editing coordinate system, not a destructive replacement UV.

Important technical correction:
- Old mapper: one six-view UV per shared vertex -> triangles crossing top/side projection seams could become stretched/webbed.
- New mapper: one six-view UV per triangle corner -> clean projection seams and deterministic inverse bake.
- The output that goes in the game is the rebuilt YTD using the car's native UV, which is why the final file stays aligned without requiring a geometry rewrite.
