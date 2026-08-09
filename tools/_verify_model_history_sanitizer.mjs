/* Executable companion for verify_webscrape_wizard.py.

   The config wizards are browser-owned setup UI, not tools registered with the
   provider.  They are deliberately persisted as completed local tool results so
   a reload can restore the card.  This driver extracts the real route helper and
   proves those local cards are removed from model-bound history while ordinary
   provider tools survive intact. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const routePath = process.argv[2];
const source = fs.readFileSync(routePath, "utf8");
const start = source.indexOf("const BROWSER_OWNED_WIZARD_TOOLS");
const end = source.indexOf("/** For a server-rendered attachment artifact", start);
if (start < 0 || end < 0) {
  throw new Error("could not locate model-history sanitizer in route.ts");
}

const extracted = source.slice(start, end);
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "aichat-model-history-"));
const tempPath = path.join(tempDir, "sanitize.ts");
fs.writeFileSync(
  tempPath,
  `${extracted}\nexport { isBrowserOwnedWizardPart, sanitizeForModel };\n`,
);

let isBrowserOwnedWizardPart;
let sanitizeForModel;
try {
  ({ isBrowserOwnedWizardPart, sanitizeForModel } = await import(pathToFileURL(tempPath).href));
} catch (error) {
  console.log(JSON.stringify({ unsupported: `${error.code || error.name}: ${String(error.message).slice(0, 180)}` }));
  process.exit(0);
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}

const scrapeWizard = {
  type: "tool-web_scrape_config",
  toolCallId: "scrape-setup",
  state: "output-available",
  input: { query: "jiffy shirts" },
  output: { pending: true, kind: "web_scrape_config" },
};
const investigationWizard = {
  type: "dynamic-tool",
  toolName: "investigation_scrape_config",
  toolCallId: "investigation-setup",
  state: "output-available",
  input: { query: "why are checkouts dropping?" },
  output: { pending: true, kind: "investigation_scrape_config" },
};
const renderHtml = {
  type: "tool-render_html",
  toolCallId: "artifact",
  state: "output-available",
  input: { html: "<main>report</main>" },
  output: { ok: true },
};
const webSearch = {
  type: "dynamic-tool",
  toolName: "web_search",
  toolCallId: "search",
  state: "output-available",
  input: { query: "Jiffy Shirts" },
  output: { sources: [] },
};

const messages = [
  {
    role: "assistant",
    parts: [
      { type: "text", text: "I have the result and can continue." },
      scrapeWizard,
      investigationWizard,
      renderHtml,
      webSearch,
    ],
  },
  { role: "assistant", parts: [scrapeWizard] },
  { role: "assistant", parts: [investigationWizard] },
  { role: "assistant", parts: [renderHtml, webSearch] },
];
const sanitized = sanitizeForModel(messages);

const wizardFree = (parts) =>
  Array.isArray(parts) && !parts.some((part) => isBrowserOwnedWizardPart(part));
const hasTool = (parts, name) =>
  (parts || []).some(
    (part) =>
      part?.toolName === name || part?.type === `tool-${name}`,
  );
const safeText = (message) =>
  Array.isArray(message?.parts) &&
  message.parts.length === 1 &&
  message.parts[0]?.type === "text" &&
  message.parts[0]?.text === "[setup handled in chat UI]";

const cases = [
  {
    name: "static and dynamic browser-owned wizard cards are stripped from mixed model history",
    pass: wizardFree(sanitized[0]?.parts),
    detail: JSON.stringify(sanitized[0]?.parts),
  },
  {
    name: "ordinary static render_html tool survives wizard sanitization",
    pass: hasTool(sanitized[0]?.parts, "render_html"),
    detail: JSON.stringify(sanitized[0]?.parts),
  },
  {
    name: "ordinary dynamic web_search tool survives wizard sanitization",
    pass: hasTool(sanitized[0]?.parts, "web_search"),
    detail: JSON.stringify(sanitized[0]?.parts),
  },
  {
    name: "wizard-only static assistant message becomes safe model text",
    pass: safeText(sanitized[1]),
    detail: JSON.stringify(sanitized[1]),
  },
  {
    name: "wizard-only dynamic assistant message becomes safe model text",
    pass: safeText(sanitized[2]),
    detail: JSON.stringify(sanitized[2]),
  },
  {
    name: "ordinary tool-only assistant message is unchanged",
    pass: sanitized[3] === messages[3] && hasTool(sanitized[3]?.parts, "render_html") && hasTool(sanitized[3]?.parts, "web_search"),
    detail: JSON.stringify(sanitized[3]),
  },
];

console.log(JSON.stringify({ cases }));
