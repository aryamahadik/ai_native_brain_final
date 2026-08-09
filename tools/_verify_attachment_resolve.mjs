/* Driver for verify_aichat_reliability G16 — attachment_id resolution, EXECUTED.
 *
 * THE BUG: the model passed attachment_id = the DISPLAY filename
 * ("Web scrape · jiffy shirts.json"). The old resolver forwarded any truthy string
 * to the insights API, which looks up by storage id → "that attachment was not found".
 * The model then fell back toward inventing HTML from the truncated chat copy → timeout.
 *
 * Extracts the pure helpers from route.ts and runs the exact failing input against them.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const routePath = process.argv[2];
const src = fs.readFileSync(routePath, "utf8");

/* Pull the complete attachment-helper island rather than four individually-regexed functions.
 *
 * This is intentional: the regression covers the actual UIMessage transport shape as well as the
 * filename resolver.  `lastAttachmentId` is allowed to grow a small internal helper, and this
 * slice keeps that helper executable instead of silently testing an incomplete copy. */
const start = src.indexOf("const ATTACHMENT_BLOCK");
const end = src.indexOf("type AttachmentProfile", start);
if (start < 0 || end < 0) {
  throw new Error("could not locate the attachment helper island in route.ts");
}
const extracted = src.slice(start, end);

const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "aichat-attach-")), "resolve.ts");
fs.writeFileSync(
  tmp,
  extracted + "\nexport { lastAttachmentId, listStoredAttachments, resolveAttachmentId, isStorageItemId, normAttachName, wantsArchitectureDiagram };\n",
);

let resolveAttachmentId;
let isStorageItemId;
let lastAttachmentId;
let listStoredAttachments;
let wantsArchitectureDiagram;
try {
  ({ resolveAttachmentId, isStorageItemId, lastAttachmentId, listStoredAttachments, wantsArchitectureDiagram } = await import(pathToFileURL(tmp).href));
} catch (e) {
  console.log(JSON.stringify({ unsupported: `${e.code || e.name}: ${String(e.message).slice(0, 160)}` }));
  process.exit(0);
} finally {
  fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
}

const ambient = "fil_abc123def4567890";
const catalog = [
  { id: "fil_old0000000000001", name: "other.csv" },
  { id: ambient, name: "Web scrape · jiffy shirts.json" },
];

const CASES = [
  [
    "filename (the live failure) → fil_…",
    "Web scrape · jiffy shirts.json",
    ambient,
    catalog,
    ambient,
  ],
  [
    "omit attachment_id → ambient",
    undefined,
    ambient,
    catalog,
    ambient,
  ],
  [
    "empty string → ambient",
    "",
    ambient,
    catalog,
    ambient,
  ],
  [
    "real fil_ id passes through",
    "fil_deadbeefcafebabe",
    ambient,
    catalog,
    "fil_deadbeefcafebabe",
  ],
  [
    "unknown filename falls back to ambient (never forwards the name)",
    "totally-missing.json",
    ambient,
    catalog,
    ambient,
  ],
  [
    "soft match on basename suffix",
    "jiffy shirts.json",
    ambient,
    catalog,
    ambient,
  ],
];

const cases = [];
for (const [name, explicit, amb, cat, expect] of CASES) {
  const got = resolveAttachmentId(explicit, amb, cat);
  const pass = got === expect && (got === "" || isStorageItemId(got) || got === amb);
  cases.push({
    name,
    pass,
    detail: pass ? undefined : `got ${JSON.stringify(got)} want ${JSON.stringify(expect)}`,
  });
}

/* Negative: a filename must NEVER be returned as the resolved id when ambient is empty
   and the catalog has no match — empty is honest; the filename is not. */
{
  const got = resolveAttachmentId("Web scrape · jiffy shirts.json", "", []);
  const pass = got === "" && !isStorageItemId("Web scrape · jiffy shirts.json");
  cases.push({
    name: "unmatched filename with no ambient → empty (not the filename)",
    pass,
    detail: pass ? undefined : `got ${JSON.stringify(got)}`,
  });
}

/* AI SDK UIMessage file parts use `url`, not assistant-ui's legacy `data` property.  The route
 * receives UIMessage objects from the transport, so a `data`-only parser loses the stored source
 * id before the attachment-artifact preflight can run.  That reopens the raw render_html timeout.
 *
 * `lastAttachmentId` also needs a text-envelope fallback for a reloaded/legacy message where the
 * transport omitted its file part but the authenticated upload receipt remains in the envelope. */
const guideId = "fil_1234abcdeffedcba";
const guideName = "reviewinsightsONEFILE.md";
const guideUrl = `http://localhost:8000/api/storage/item/${guideId}/download?inline=1`;
const guideEnvelope = `<attachment id="${guideId}" name="${guideName}" type="text/markdown"># Guide</attachment>`;
const urlOnly = [{
  parts: [{ type: "file", url: guideUrl, mediaType: "text/markdown", filename: guideName }],
}];
const envelopeOnly = [{
  parts: [{ type: "text", text: guideEnvelope }],
}];
const legacyData = [{
  parts: [{ type: "file", data: guideUrl, mimeType: "text/markdown", filename: guideName }],
}];

const sameCatalog = (got, want) => JSON.stringify(got) === JSON.stringify(want);
for (const [name, messages, expectedId, expectedCatalog] of [
  [
    "AI SDK FileUIPart.url resolves the selected attachment",
    urlOnly,
    guideId,
    [{ id: guideId, name: guideName }],
  ],
  [
    "attachment envelope id recovers a legacy/reloaded selected attachment",
    envelopeOnly,
    guideId,
    [{ id: guideId, name: guideName }],
  ],
  [
    "legacy assistant-ui FilePart.data remains supported",
    legacyData,
    guideId,
    [{ id: guideId, name: guideName }],
  ],
]) {
  const id = lastAttachmentId(messages);
  const catalogResult = listStoredAttachments(messages);
  const pass = id === expectedId && sameCatalog(catalogResult, expectedCatalog);
  cases.push({
    name,
    pass,
    detail: pass ? undefined : `id ${JSON.stringify(id)}; catalog ${JSON.stringify(catalogResult)}`,
  });
}

/* The same direct renderer must recognise the wording from the reported failed diagram request.
 * This is intentionally narrow: a typo alone does not turn a generic HTML/report request into an
 * architecture SVG; a corroborating block/flow/diagram term is still required. */
for (const [name, query, expect] of [
  ["typo-tolerant architecture block diagram request", "can u make a beautiful archotacture block digram html", true],
  ["generic HTML report is not mistaken for an architecture diagram", "make a beautiful HTML review report", false],
]) {
  const actual = wantsArchitectureDiagram(query);
  cases.push({ name, pass: actual === expect, detail: actual === expect ? undefined : `got ${actual}` });
}

console.log(JSON.stringify({ cases }));
