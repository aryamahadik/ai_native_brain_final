/* Driver for verify_aichat_reliability G19 — ONE attachment lane, EXECUTED.
 *
 * THE BUG had two halves that pointed the same way.  A DOCUMENT was stripped to `[attached: NAME]`
 * before the model saw it, so "generate the html visualisation of this" handed it a FILENAME and
 * nothing else — generic output was the only thing it could produce.  A DATA file went down an
 * entirely separate locked pipeline instead.  Same request, two unrelated behaviours, neither able
 * to answer it.
 *
 * The unified rule under test: every attached file reaches the model, bounded by KIND.  Prose gets
 * room to be reasoned about; records get a sample deliberately too small to transcribe or tally by
 * eye, which is what keeps a statistic coming from analyze_data instead of from a model's reading
 * of a truncated copy.  Truncation is always declared.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const routePath = process.argv[2];
const src = fs.readFileSync(routePath, "utf8");

/* Two islands from the REAL source — slicing rather than re-implementing is the point, since a
 * re-implementation only ever proves the re-implementation correct. */
const a0 = src.indexOf("const ATTACHMENT_BLOCK");
const a1 = src.indexOf("type AttachmentProfile", a0);
const b0 = src.indexOf("const DOCUMENT_CONTEXT_MAX_CHARS");
const b1 = src.indexOf("function makeTools(", b0);
if (a0 < 0 || a1 < 0 || b0 < 0 || b1 < 0) {
  console.log(JSON.stringify({ unsupported: "could not locate the helper islands in route.ts" }));
  process.exit(0);
}
const extracted = src.slice(a0, a1) + "\n" + src.slice(b0, b1);

const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "aichat-doc-")), "ctx.ts");
fs.writeFileSync(
  tmp,
  extracted +
    "\nexport { boundAttachmentBodies, withoutAttachments, attachmentContextCap, " +
    "DOCUMENT_CONTEXT_MAX_CHARS, DATA_CONTEXT_MAX_CHARS, ATTACHMENT_ARTIFACT_DIRECTIVE };\n",
);

let boundAttachmentBodies, withoutAttachments, attachmentContextCap;
let DOCUMENT_CONTEXT_MAX_CHARS, DATA_CONTEXT_MAX_CHARS, ATTACHMENT_ARTIFACT_DIRECTIVE;
try {
  ({
    boundAttachmentBodies, withoutAttachments, attachmentContextCap,
    DOCUMENT_CONTEXT_MAX_CHARS, DATA_CONTEXT_MAX_CHARS, ATTACHMENT_ARTIFACT_DIRECTIVE,
  } = await import(pathToFileURL(tmp).href));
} catch (e) {
  console.log(JSON.stringify({ unsupported: `${e.code || e.name}: ${String(e.message).slice(0, 160)}` }));
  process.exit(0);
}
fs.rmSync(path.dirname(tmp), { recursive: true, force: true });

const cases = [];
const t = (name, pass, detail = "") => cases.push({ name, pass, detail });

/* Shapes that match what backend-attachment-adapter.ts actually emits. */
const SECTION = "## 3.2 The routing lane\nThe write path builds a knowledge graph, and the read path traverses it.\n";
const DOC = `# THE ORGANIZATIONAL BRAIN\n${SECTION.repeat(400)}`;
const REVIEWS = JSON.stringify(
  Array.from({ length: 98 }, (_, i) => ({
    id: i,
    rating: (i % 5) + 1,
    text: `Review number ${i}: the checkout flow was confusing and the promo code failed to apply.`,
    date: `2026-0${(i % 9) + 1}-01`,
  })),
  null, 2,
);
const envelope = (body, name, id) =>
  `<attachment name="${name}" id="${id}" chars="${body.length}">${body}</attachment>`;
const turn = (body, name = "BLUEPRINT.md", ask = "generate the html visulization o this") => [{
  role: "user",
  parts: [
    { type: "file", url: "/api/storage/item/fil_aaaaaaaa11112222/raw", filename: name },
    { type: "text", text: `${envelope(body, name, "fil_aaaaaaaa11112222")}\n${ask}` },
  ],
}];
const textOf = (msgs) =>
  (msgs[0]?.parts ?? []).filter((p) => p.type === "text").map((p) => p.text).join("");

// ── THE REPORTED BUG: a document must reach the model ────────────────────────────────────────
{
  const out = textOf(boundAttachmentBodies(turn(DOC), attachmentContextCap("document")));
  t("a document's text survives into model context",
    out.includes("THE ORGANIZATIONAL BRAIN") && out.includes("The routing lane"));
  t("a document under the cap is passed through byte-for-byte",
    out.includes(DOC), `kept ${out.length} of ${DOC.length}`);
  t("the user's own question survives alongside it",
    out.includes("generate the html visulization o this"));
  t("the envelope attributes survive (name + id stay resolvable)",
    out.includes('name="BLUEPRINT.md"') && out.includes('id="fil_aaaaaaaa11112222"'));

  // The OLD behaviour as the negative control: this is what produced generic HTML.
  const stripped = withoutAttachments(textOf(turn(DOC)));
  t("the old envelope stripping really did erase the document (control)",
    !stripped.includes("The routing lane") && stripped.includes("[attached: BLUEPRINT.md]"));
  t("bounded context and stripping are genuinely different",
    out.length > stripped.length * 5, `${out.length} vs ${stripped.length}`);
}

// ── A DATA FILE TAKES THE SAME LANE, through a deliberately smaller window ───────────────────
{
  const cap = attachmentContextCap("records");
  const out = textOf(boundAttachmentBodies(turn(REVIEWS, "reviews.json"), cap));
  t("a data file also reaches the model (same lane, not a separate pipeline)",
    out.includes('"rating"') && out.includes("Review number 0"));
  t("its window is smaller than a document's",
    DATA_CONTEXT_MAX_CHARS < DOCUMENT_CONTEXT_MAX_CHARS,
    `${DATA_CONTEXT_MAX_CHARS} vs ${DOCUMENT_CONTEXT_MAX_CHARS}`);
  // THE SAFETY PROPERTY: too small to transcribe the corpus or tally it by eye.
  t("the corpus is NOT fully visible (a count cannot be formed by reading)",
    !out.includes("Review number 97"), `sample ${out.length} of ${REVIEWS.length}`);
  t("the data sample declares that it is truncated", out.includes("truncated for reasoning"));
  t("the sample still shows the record SHAPE the model needs",
    ["id", "rating", "text", "date"].every((k) => out.includes(`"${k}"`)));
}

// ── the cap is a real structural guard, and it declares itself ───────────────────────────────
{
  const out = textOf(boundAttachmentBodies(turn(DOC), 5_000));
  t("an over-cap document is actually cut", out.length < DOC.length);
  t("the kept prefix is the document's real opening", out.includes("THE ORGANIZATIONAL BRAIN"));
  t("truncation is DECLARED, never silent", out.includes("truncated for reasoning"));
  t("the declaration states the true original size", out.includes(DOC.length.toLocaleString("en-US")));
  t("it names the tool that can still see the whole file", out.includes("build_document"));
  t("the envelope is still closed after truncation", out.includes("</attachment>"));
}

// ── a small file must not be touched at all ──────────────────────────────────────────────────
{
  const small = "# Tiny plan\nOne short paragraph.\n";
  const out = textOf(boundAttachmentBodies(turn(small), attachmentContextCap("document")));
  t("a small file is untouched", out.includes(small) && !out.includes("truncated for reasoning"));
}

// ── several attachments in one message are each bounded independently ────────────────────────
{
  const msgs = [{
    role: "user",
    parts: [{
      type: "text",
      text: `${envelope(DOC, "a.md", "fil_aaaaaaaa11112222")}${envelope("short", "b.md", "fil_bbbbbbbb33334444")}\nmake it visual`,
    }],
  }];
  const out = textOf(boundAttachmentBodies(msgs, 2_000));
  t("a long attachment is cut", out.includes("truncated for reasoning"));
  t("a short sibling attachment is preserved whole", out.includes(">short</attachment>"));
  t("both envelopes are still present", (out.match(/<attachment /g) || []).length === 2);
}

// ── inherited guarantees must not regress ────────────────────────────────────────────────────
{
  const out = boundAttachmentBodies(turn(DOC), attachmentContextCap("document"));
  t("binary file parts are still stripped before the provider",
    (out[0].parts ?? []).every((p) => p.type !== "file" && p.type !== "image"));
  const plain = [{ role: "user", parts: [{ type: "text", text: "no attachment here at all" }] }];
  t("a turn with no attachment is passed through unchanged",
    textOf(boundAttachmentBodies(plain, DOCUMENT_CONTEXT_MAX_CHARS)) === "no attachment here at all");
  t("an unknown/absent kind falls back to the roomier document cap",
    attachmentContextCap(null) === DOCUMENT_CONTEXT_MAX_CHARS);
}

// ── ONE directive, covering every file type ──────────────────────────────────────────────────
{
  const D = ATTACHMENT_ARTIFACT_DIRECTIVE;
  t("the directive tells it to read before building", /READ IT FIRST/.test(D));
  t("the directive forbids transcription", /SYNTHESISE, NEVER TRANSCRIBE/.test(D));
  t("the directive names every renderer, so no file type is a dead end",
    ["render_html", "build_document", "build_diagram", "build_report", "analyze_data"]
      .every((n) => D.includes(n)));
  t("it makes measurement mandatory for a data file before any figure",
    /analyze_data FIRST, ALWAYS/.test(D));
  t("it warns that what the model can see is only a sample", /TRUNCATED SAMPLE/.test(D));
  t("it permits BOTH renderers after measuring (one lane, not a locked pipeline)",
    /render_html for a page you design, build_report for the standard/.test(D));
  t("the document cap leaves real room to reason",
    DOCUMENT_CONTEXT_MAX_CHARS >= 40_000, `cap=${DOCUMENT_CONTEXT_MAX_CHARS}`);
  t("the data cap is small enough to forbid transcription",
    DATA_CONTEXT_MAX_CHARS <= 20_000, `cap=${DATA_CONTEXT_MAX_CHARS}`);
}

console.log(JSON.stringify({ cases }));
