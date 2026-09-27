// Local integration harness: actual editors, CSS and parsing workers, without auth routes.
import { build } from "esbuild";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
const options = { bundle: true, outdir: "dist-test", write: false, format: "esm", jsx: "automatic", define: { "process.env": '{}', "process.env.NODE_ENV": '"development"' } };
const result = await build({ ...options, entryPoints: ["scripts/test-editor-ui.tsx"] });
const workers = new Map();
for (const name of ["rage-parser", "texture-decode", "mesh-islands", "vehicle-uv-bake"]) {
  const built = await build({ ...options, entryPoints: [`workers/${name}.worker.ts`] });
  workers.set(`/workers/${name}.worker.ts`, built.outputFiles[0].contents);
}
createServer(async (req, res) => {
  if (req.url === "/app.js") { res.setHeader("Content-Type", "application/javascript"); res.end(result.outputFiles[0].contents); }
  else if (workers.has(req.url)) { res.setHeader("Content-Type", "application/javascript"); res.end(workers.get(req.url)); }
  else if (req.url === "/components.css") { res.setHeader("Content-Type", "text/css"); res.end(result.outputFiles.find(f => f.path.endsWith(".css"))?.contents); } else if (req.url === "/globals.css") { res.setHeader("Content-Type", "text/css"); res.end(await readFile("app/globals.css")); }
  else { res.setHeader("Content-Type", "text/html"); res.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/components.css"><link rel="stylesheet" href="/globals.css"><title>ATLAS Editor integration</title></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>'); }
}).listen(3019, "127.0.0.1", () => console.log("Editor integration: http://127.0.0.1:3019"));


