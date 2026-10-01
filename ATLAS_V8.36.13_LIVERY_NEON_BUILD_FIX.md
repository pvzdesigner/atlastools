# ATLAS v8.36.13 — Livery Neon Build Fix

Fixed the TypeScript build error in `components/livery-mapper.tsx`: `sheetPlan` was referenced by the preview memo before its declaration. The sheet plan is now initialized before all dependent memos. No Neon/Livery behavior was removed or changed.
