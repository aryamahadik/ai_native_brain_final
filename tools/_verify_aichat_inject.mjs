/* Driver for verify_aichat_reliability G15 — server-side attachment-data injection, EXECUTED.
 *
 * WHY IT EXISTS. A dashboard over an attached dataset used to require the model to COPY every
 * record into the page, because the page is one tool argument. MEASURED: a "most detailed, most
 * premium" dashboard over a 98-record scrape ran 40m55s at the provider and had still not finished
 * when it was stopped — ~190,000 characters of output, overwhelmingly the user's own data being
 * typed back one field at a time. Raising our transport ceilings did NOT help (headers 600s, body
 * 900s, both deployed, still cut) because the clock is the PROVIDER's. The only fix is to stop the
 * model writing the data at all.
 *
 * So this is behavioural: the functions are extracted VERBATIM from route.ts and run. A source
 * grep would happily pass on a substitution that produced invalid JavaScript.
 *
 * Prints ONE line of JSON on stdout. Exits non-zero only if it could not run at all.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const src = fs.readFileSync(process.argv[2], "utf8");
const grab = (re) => {
  const m = src.match(re);
  if (!m) throw new Error(`not found in route.ts: ${re}`);
  return m[0];
};


/** Extract a top-level `function NAME(...) {...}` by MATCHING BRACES, not by regex.
 *  ⚠️ A `[\s\S]*?\n\}` pattern stops at the first line beginning with `}` — and a function whose
 *  body contains a template literal (`})();</script>`) has one INSIDE a string. That silently
 *  truncates the source and the import fails with ERR_INVALID_TYPESCRIPT_SYNTAX, which reads like a
 *  bug in the code rather than in the extractor. */
const grabFn = (name) => {
  const start = src.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`not found in route.ts: ${name}`);
  /* ⚠️ NOT the first `{` after the name — a RETURN-TYPE annotation has one
     (`): { html: string; injected: boolean } {`), and counting from there closes on the type and
     yields only the signature, whose export then "is not defined". The BODY brace is the last one
     on the signature line. */
  const sigEnd = src.indexOf("\n", start);
  const i = src.lastIndexOf("{", sigEnd);
  let depth = 0, q = null;
  for (let j = i; j < src.length; j++) {
    const c = src[j], p = src[j - 1];
    if (q) { if (c === q && p !== "\\") q = null; continue; }
    if (c === '"' || c === "'" || c === "`") { q = c; continue; }
    if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return src.slice(start, j + 1);
  }
  throw new Error(`unbalanced: ${name}`);
};

const extracted = [
  grab(/^const DATA_PLACEHOLDER =[\s\S]*?;$/m),
  grabFn("lastAttachmentUrl"),
  grabFn("injectAttachmentData"),
  // injectAttachmentData CALLS this, so the driver must carry it or the import fails.
  grabFn("withErrorReporter"),
].join("\n");

const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "aichat-inject-")), "inject.ts");
fs.writeFileSync(tmp, extracted + "\nexport { lastAttachmentUrl, injectAttachmentData, DATA_PLACEHOLDER };\n");

let mod;
try {
  mod = await import(pathToFileURL(tmp).href);
} catch (e) {
  console.log(JSON.stringify({ unsupported: `${e.code || e.name}: ${String(e.message).slice(0, 160)}` }));
  process.exit(0);
} finally {
  fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
}
const { lastAttachmentUrl, injectAttachmentData, DATA_PLACEHOLDER } = mod;

const cases = [];
const ok = (name, pass, detail = "") => cases.push({ name, pass: !!pass, detail: pass ? "" : detail });

/* A synthetic dataset of the same SHAPE and order of magnitude as the one that failed, so the gate
   does not depend on one machine's Downloads folder. */
const dataset = JSON.stringify(
  { query: "jiffy shirts reviews", items: Array.from({ length: 98 }, (_, i) => ({
      title: `Review ${i}`, text: "Ordered a bulk run of tees. ".repeat(20), rating: (i % 5) + 1,
      sentiment: ["positive", "negative", "neutral"][i % 3], source: "resellerratings.com" })) },
  null, 1,
);
const msgs = [
  { role: "user", parts: [{ type: "text", text: "earlier turn" }] },
  { role: "user", parts: [{ type: "text", text: `<attachment name="scrape.json" chars="${dataset.length}">\n${dataset}\n</attachment>\n\nmake me a dashboard` }] },
];

const msgsWithFile = [{ role: "user", parts: [
  { type: "text", text: `<attachment name="scrape.json">\n${dataset}\n</attachment>\n\nmake a dashboard` },
  { type: "file", filename: "scrape.json", mimeType: "application/json",
    data: "http://localhost:8000/api/storage/item/fil_x/download?inline=1" },
] }];
ok("the raw-download URL is recovered from the file part",
   lastAttachmentUrl(msgsWithFile).includes("/api/storage/item/"));
ok("no file part -> empty", lastAttachmentUrl(msgs) === "");

/* ⚠️ THE REGRESSION THIS EXISTS FOR. Injecting the MODEL-VISIBLE `<attachment>` body instead of the
   original bytes is silently catastrophic: the extractor caps it at 120,000 chars and appends a
   ~400-char truncation notice, so `JSON.parse` throws, the fallback stringifies it, and `DATA`
   becomes a giant STRING — every chart renders empty with no error anywhere. MEASURED on the real
   149 KB file: body 120,507 chars, parse THROWS, DATA typeof "string". */
const truncatedBody = dataset.slice(0, 60_000) + "\n\n[⚠️ TRUNCATED — the rest is not here.]";
const viaBody = injectAttachmentData(`<script>const D = ${DATA_PLACEHOLDER};</script>`, truncatedBody);
const badLit = (0, eval)("(" + viaBody.html.match(/const D = ([\s\S]*?);<\/script>/)[1] + ")");
ok("a truncated body degrades to a STRING (why we inject the raw bytes)", typeof badLit === "string");

const body = dataset;   // what fetchAttachment returns: the ORIGINAL bytes
/* THE POINT OF THE WHOLE FEATURE: a tiny thing to WRITE, a complete thing to RUN. */
const modelHtml = `<!doctype html><html><body><div id=app></div>
<script>const DATA = ${DATA_PLACEHOLDER};
document.getElementById('app').textContent = DATA.items.length + ' reviews';</script></body></html>`;
const { html, injected } = injectAttachmentData(modelHtml, body);
ok("substitution happened", injected);
ok("no placeholder survives", !html.includes(DATA_PLACEHOLDER));
ok("the model's output stays small", modelHtml.length < 400, `${modelHtml.length} chars`);
ok("the page carries the data", html.length > 50_000, `${html.length} chars`);
ok("the model writes >50x less than the page carries", html.length / modelHtml.length > 50,
   `${(html.length / modelHtml.length).toFixed(0)}x`);

/* It must RUN. An invalid literal would render a blank page with no clue why. */
let parsed = null;
try {
  parsed = (0, eval)("(" + html.match(/const DATA = ([\s\S]*?);\n/)[1] + ")");
} catch (e) {
  ok("the injected literal is valid JS", false, String(e.message).slice(0, 80));
}
if (parsed) {
  ok("the injected literal is valid JS", true);
  ok("every record is present", parsed.items?.length === 98, `${parsed.items?.length}`);
  ok("records are intact", typeof parsed.items?.[0]?.title === "string" && parsed.items[0].rating === 1);
}

/* ⚠️ `</script>` INSIDE THE DATA. Scraped web pages contain it, and unescaped it closes the tag
   early and spills the rest of the payload into the document as markup. */
const hostile = JSON.stringify({ items: [{ text: 'oops </script><img src=x onerror=alert(1)>' }] });
const h = injectAttachmentData(`<script>const D = ${DATA_PLACEHOLDER};</script>`, hostile).html;
ok("the data's `<` is escaped", h.includes("\\u003c/script"));
/* The DATA must contribute NO closing tag — that is the breakout. The page legitimately has two:
   the caller's own <script>, plus the error reporter injectAttachmentData prepends. So assert the
   data's contribution is zero rather than counting tags and hoping. */
const dataPart = h.slice(h.indexOf("const D = "));
ok("the data itself closes no tag", !/<\/script>/i.test(dataPart.slice(0, dataPart.indexOf(";"))));
ok("the error reporter is present", h.includes("__atmos_err"));
try {
  const d = (0, eval)("(" + h.match(/const D = ([\s\S]*?);<\/script>/)[1] + ")");
  ok("escaping round-trips to the original text", d.items[0].text.includes("</script>"));
} catch (e) {
  ok("escaping round-trips to the original text", false, String(e.message).slice(0, 80));
}

/* Degenerate inputs must yield VALID JS, never a syntax error — a blank page with no explanation is
   the worst outcome of all. A truncated attachment is routine (the extractor caps at 120,000). */
for (const [name, att] of [
  ["no attachment", ""],
  ["truncated JSON", '{"items":[{"t":"cut'],
  ["not JSON at all", "just some extracted prose"],
]) {
  const r = injectAttachmentData(`<script>const D = ${DATA_PLACEHOLDER};</script>`, att);
  let valid = true;
  try { (0, eval)("(" + r.html.match(/const D = ([\s\S]*?);<\/script>/)[1] + ")"); } catch { valid = false; }
  ok(`${name} still yields valid JS`, valid);
}

const untouched = injectAttachmentData("<p>no token here</p>", body);
ok("a page without the token is untouched", untouched.html === "<p>no token here</p>" && !untouched.injected);

console.log(JSON.stringify({ cases }));
