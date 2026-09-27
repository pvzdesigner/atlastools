import { build } from "esbuild";
import { createServer } from "node:http";
const result = await build({entryPoints:["scripts/test-texture-workbench.tsx"],bundle:true,write:false,format:"esm",jsx:"automatic",define:{"process.env.NODE_ENV":'"development"'}});
const javascript=result.outputFiles[0].text;
const worker = await build({entryPoints:["workers/vehicle-uv-bake.worker.ts"],bundle:true,write:false,format:"esm"});
createServer((req,res)=>{ if(req.url==="/workers/vehicle-uv-bake.worker.ts") {res.setHeader("Content-Type","application/javascript");res.end(worker.outputFiles[0].contents);} else if(req.url==="/test.js") {res.setHeader("Content-Type","application/javascript");res.end(javascript);} else {res.setHeader("Content-Type","text/html");res.end('<!doctype html><html><head><meta charset="UTF-8"><title>ATLAS isolated tests</title></head><body><h1>ATLAS Texture Workbench — isolated component tests</h1><script type="module" src="/test.js"></script></body></html>');} }).listen(3018,"127.0.0.1",()=>console.log("Isolated texture tests: http://127.0.0.1:3018"));
