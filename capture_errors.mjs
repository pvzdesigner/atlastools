import { execSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

const projectRoot = process.cwd();
const tscCmd = `.\\node_modules\\.bin\\tsc.cmd --noEmit --pretty false 2>&1`;

console.log("Running TypeScript compiler...");
console.log("Project: " + projectRoot);

try {
  const output = execSync(tscCmd, {
    cwd: projectRoot,
    encoding: "utf8",
    maxBuffer: 50 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
  console.log("Success! No TypeScript errors found.");
  console.log("Output: " + (output.trim() || "(no output)"));
  const result = {
    exitCode: 0,
    errors: [],
    rawOutput: output,
  };
  fs.writeFileSync(path.join(projectRoot, "tsc_results.json"), JSON.stringify(result, null, 2));
  process.exit(0);
} catch (err) {
  const output = err.stdout || err.stderr || err.message || "";
  console.log("TypeScript found errors.");
  console.log("Raw output length:", output.length);

  const lines = output.split(/\r?\n/).filter((l) => l.trim() !== "");

  const errors = [];
  const errorRegex = /^(.+)\((\d+),(\d+)\):\s+error\s+TS(\d+):\s+(.+)$/;
  const warnRegex = /^(.+)\((\d+),(\d+)\):\s+warning\s+TS(\d+):\s+(.+)$/;

  for (const line of lines) {
    let match = line.match(errorRegex);
    if (match) {
      errors.push({
        type: "error",
        file: path.relative(projectRoot, match[1]),
        line: parseInt(match[2], 10),
        column: parseInt(match[3], 10),
        code: "TS" + match[4],
        message: match[5],
        rawLine: line,
      });
      continue;
    }
    match = line.match(warnRegex);
    if (match) {
      errors.push({
        type: "warning",
        file: path.relative(projectRoot, match[1]),
        line: parseInt(match[2], 10),
        column: parseInt(match[3], 10),
        code: "TS" + match[4],
        message: match[5],
        rawLine: line,
      });
    }
  }

  console.log(`Parsed ${errors.length} diagnostic entries.`);

  const result = {
    exitCode: err.status || 1,
    errors,
    rawOutput: output,
  };

  const outPath = path.join(projectRoot, "tsc_results.json");
  fs.writeFileSync(outPath, JSON.stringify(result, null, 2), "utf8");
  console.log(`Saved results to: ${outPath}`);
  console.log("\nFirst 50 errors preview:");
  console.log(JSON.stringify(errors.slice(0, 50), null, 2));

  process.exit(err.status || 1);
}
