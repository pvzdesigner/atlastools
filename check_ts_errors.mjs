import * as ts from "typescript";
import * as fs from "node:fs";
import * as path from "node:path";

const projectRoot = process.cwd();
const configPath = ts.findConfigFile(projectRoot, ts.sys.fileExists, "tsconfig.json");

if (!configPath) {
  console.error("tsconfig.json not found");
  process.exit(1);
}

const configFile = ts.readConfigFile(configPath, ts.sys.readFile);
if (configFile.error) {
  console.error("Error reading tsconfig:", configFile.error);
  process.exit(1);
}

const parsed = ts.parseJsonConfigFileContent(configFile.config, ts.sys, projectRoot);
if (parsed.errors.length > 0) {
  console.error("Errors parsing tsconfig:", parsed.errors);
}

console.log("Files to check:", parsed.fileNames.length);

const program = ts.createProgram(parsed.fileNames, parsed.options);
const diagnostics = ts.getPreEmitDiagnostics(program);

console.log("Total diagnostics found:", diagnostics.length);

const errors = diagnostics.map((d) => {
  const file = d.file ? d.file.fileName : null;
  const pos = d.file && d.start ? d.file.getLineAndCharacterOfPosition(d.start) : null;
  return {
    file: file ? path.relative(projectRoot, file) : null,
    line: pos ? pos.line + 1 : null,
    column: pos ? pos.character + 1 : null,
    message: ts.flattenDiagnosticMessageText(d.messageText, "\n"),
    code: d.code,
    category: ts.DiagnosticCategory[d.category],
  };
});

const outputPath = path.join(projectRoot, "ts_errors_detailed.json");
fs.writeFileSync(outputPath, JSON.stringify(errors, null, 2), "utf8");

console.log(`Errors saved to: ${outputPath}`);
console.log(`Exit code would be: ${diagnostics.length > 0 ? 1 : 0}`);
process.exit(diagnostics.length > 0 ? 1 : 0);
