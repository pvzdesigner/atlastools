import { spawn } from "node:child_process";
import * as path from "node:path";
import * as fs from "node:fs";

const projectRoot = process.cwd();
const tscPath = path.join(projectRoot, "node_modules", ".bin", "tsc.cmd");

console.log("Running tsc from:", tscPath);
console.log("Project root:", projectRoot);

const child = spawn(tscPath, ["--noEmit", "--pretty", "false"], {
  cwd: projectRoot,
  shell: false,
});

let stdout = "";
let stderr = "";

child.stdout.on("data", (data) => {
  stdout += data.toString();
});

child.stderr.on("data", (data) => {
  stderr += data.toString();
});

child.on("close", (code) => {
  console.log("\n=== STDOUT ===");
  console.log(stdout || "(empty)");
  console.log("\n=== STDERR ===");
  console.log(stderr || "(empty)");
  console.log("\n=== EXIT CODE ===");
  console.log(code);

  const combined = `STDOUT:\n${stdout}\n\nSTDERR:\n${stderr}\n\nEXIT_CODE: ${code}\n`;
  const outPath = path.join(projectRoot, "tsc_output_captured.txt");
  fs.writeFileSync(outPath, combined, "utf8");
  console.log(`Saved to: ${outPath}`);
  process.exit(code ?? 0);
});

child.on("error", (err) => {
  console.error("Failed to start tsc:", err);
  process.exit(1);
});
