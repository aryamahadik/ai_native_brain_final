/* Executable companion for verify_webscrape_wizard.py.

   The web-scrape route ends a successful stream with an intentionally parked
   `input-available` tool call.  The client cancel-repair must not mistake that
   for a cut-off model tool call.  Extract the REAL predicate from the runtime
   source and exercise both AI SDK representations rather than duplicating the
   predicate in this test. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const runtimePath = process.argv[2];
const source = fs.readFileSync(runtimePath, "utf8");
const start = source.indexOf("const PARKED_INTERACTIVE_TOOL_NAMES");
const end = source.indexOf("// The chat runtime", start);
if (start < 0 || end < 0) {
  throw new Error("could not locate parked interactive-tool predicate in runtime source");
}

const extracted = source.slice(start, end);
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "aichat-parked-tool-"));
const tempPath = path.join(tempDir, "predicate.ts");
fs.writeFileSync(
  tempPath,
  `${extracted}\nexport { isIntentionallyParkedInteractiveTool };\n`,
);

let isIntentionallyParkedInteractiveTool;
try {
  ({ isIntentionallyParkedInteractiveTool } = await import(pathToFileURL(tempPath).href));
} catch (error) {
  console.log(JSON.stringify({ unsupported: `${error.code || error.name}: ${String(error.message).slice(0, 180)}` }));
  process.exit(0);
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}

const cases = [
  [
    "dynamic web-scrape wizard input is parked",
    { type: "dynamic-tool", state: "input-available", toolName: "web_scrape_config" },
    true,
  ],
  [
    "dynamic investigation gate input is parked",
    { type: "dynamic-tool", state: "input-available", toolName: "investigation_scrape_config" },
    true,
  ],
  [
    "static web-scrape wizard input is parked",
    { type: "tool-web_scrape_config", state: "input-available" },
    true,
  ],
  [
    "static investigation gate input is parked",
    { type: "tool-investigation_scrape_config", state: "input-available" },
    true,
  ],
  [
    "streaming wizard input is still treated as interrupted work",
    { type: "dynamic-tool", state: "input-streaming", toolName: "web_scrape_config" },
    false,
  ],
  [
    "a regular input-available model tool is still finalized",
    { type: "dynamic-tool", state: "input-available", toolName: "render_html" },
    false,
  ],
  [
    "a completed wizard call is not mistaken for a parked input",
    { type: "dynamic-tool", state: "output-available", toolName: "web_scrape_config" },
    false,
  ],
  ["unknown part is not parked", { type: "text", state: "input-available" }, false],
];

console.log(JSON.stringify({
  cases: cases.map(([name, part, expected]) => {
    const actual = isIntentionallyParkedInteractiveTool(part);
    return {
      name,
      pass: actual === expected,
      detail: actual === expected ? undefined : `got ${String(actual)} want ${String(expected)}`,
    };
  }),
}));
