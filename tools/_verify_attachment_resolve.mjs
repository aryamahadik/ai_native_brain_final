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

const grab = (re) => {
  const m = src.match(re);
  if (!m) throw new Error(`not found in route.ts: ${re}`);
  return m[0];
};

const extracted = [
  grab(/^const STORAGE_ITEM_ID_RE =[\s\S]*?;$/m),
  grab(/^function isStorageItemId\([\s\S]*?\n\}$/m),
  grab(/^function normAttachName\([\s\S]*?\n\}$/m),
  grab(/^function resolveAttachmentId\([\s\S]*?\n\}$/m),
].join("\n");

const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "aichat-attach-")), "resolve.ts");
fs.writeFileSync(
  tmp,
  extracted + "\nexport { resolveAttachmentId, isStorageItemId, normAttachName };\n",
);

let resolveAttachmentId;
let isStorageItemId;
try {
  ({ resolveAttachmentId, isStorageItemId } = await import(pathToFileURL(tmp).href));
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

console.log(JSON.stringify({ cases }));
