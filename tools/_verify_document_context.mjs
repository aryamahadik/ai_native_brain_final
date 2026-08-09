/* Driver for verify_aichat_reliability G19 — the document reaches the model, EXECUTED.
 *
 * THE BUG: on any attachment-artifact turn the route ran `compactAttachmentBodiesForArtifact`,
 * which replaces the whole `<attachment>` envelope with `[attached: NAME]`.  So a request to
 * "generate the html visualisation of this" handed the model a FILENAME and nothing else — it had
 * never seen a character of the document, and generic output was the only thing it could produce.
 *
 * The property under test is therefore blunt: on a DOCUMENT turn the text must SURVIVE, and on a
 * DATA turn it must still be stripped.  The cap is the structural anti-timeout guard — reading is
 * cheap, writing is what measured 390-906s — so an over-cap document must be cut AND must say so.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const routePath = process.argv[2];
const src = fs.readFileSync(routePath, "utf8");

/* Two islands: the attachment helpers (ATTACHMENT_BLOCK, sanitizeForModel, withoutAttachments,
 * compactAttachmentBodiesForArtifact), then the bounded-context helper under test.  Slicing the
 * REAL source rather than re-implementing it is the point — a re-implementation only ever proves
 * the re-implementation correct. */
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
    "\nexport { boundAttachmentBodies, compactAttachmentBodiesForArtifact, DOCUMENT_CONTEXT_MAX_CHARS, DOCUMENT_ARTIFACT_DIRECTIVE };\n",
);

let boundAttachmentBodies, compactAttachmentBodiesForArtifact, DOCUMENT_CONTEXT_MAX_CHARS, DOCUMENT_ARTIFACT_DIRECTIVE;
try {
  ({ boundAttachmentBodies, compactAttachmentBodiesForArtifact, DOCUMENT_CONTEXT_MAX_CHARS, DOCUMENT_ARTIFACT_DIRECTIVE } =
    await import(pathToFileURL(tmp).href));
} catch (e) {
  console.log(JSON.stringify({ unsupported: `${e.code || e.name}: ${String(e.message).slice(0, 160)}` }));
  process.exit(0);
}
fs.rmSync(path.dirname(tmp), { recursive: true, force: true });

const cases = [];
const t = (name, pass, detail = "") => cases.push({ name, pass, detail });

/* A real BLUEPRINT.md-shaped envelope: the same shape backend-attachment-adapter.ts emits. */
const SECTION = "## 3.2 The routing lane\nThe write path builds a knowledge graph, and the read path traverses it.\n";
const BODY = `# THE ORGANIZATIONAL BRAIN\n${SECTION.repeat(400)}`;
const envelope = (body, name = "BLUEPRINT.md", id = "fil_aaaaaaaa11112222") =>
  `<attachment name="${name}" id="${id}" chars="${body.length}">${body}</attachment>`;
const turn = (body) => [{
  role: "user",
  parts: [
    { type: "file", url: "/api/storage/item/fil_aaaaaaaa11112222/raw", filename: "BLUEPRINT.md" },
    { type: "text", text: `${envelope(body)}\ngenerate the html visulization o this` },
  ],
}];

const textOf = (msgs) =>
  (msgs[0]?.parts ?? []).filter((p) => p.type === "text").map((p) => p.text).join("");

// ── THE REPORTED BUG: the model must SEE the document ────────────────────────────────────────
{
  const out = textOf(boundAttachmentBodies(turn(BODY), DOCUMENT_CONTEXT_MAX_CHARS));
  t("the document's text survives into model context",
    out.includes("THE ORGANIZATIONAL BRAIN") && out.includes("The routing lane"));
  t("a document under the cap is passed through byte-for-byte",
    out.includes(BODY), `kept ${out.length} of ${BODY.length}`);
  t("the user's own question survives alongside it",
    out.includes("generate the html visulization o this"));
  t("the envelope attributes survive (name + id stay resolvable)",
    out.includes('name="BLUEPRINT.md"') && out.includes('id="fil_aaaaaaaa11112222"'));

  // THE OLD BEHAVIOUR, as the negative control: this is what produced generic HTML.
  const stripped = textOf(compactAttachmentBodiesForArtifact(turn(BODY)));
  t("the OLD compaction really did erase the document (control)",
    !stripped.includes("The routing lane") && stripped.includes("[attached: BLUEPRINT.md]"));
  t("bounded context and compaction are genuinely different",
    out.length > stripped.length * 5, `${out.length} vs ${stripped.length}`);
}

// ── the cap is a real structural guard, and it declares itself ───────────────────────────────
{
  const cap = 5_000;
  const out = textOf(boundAttachmentBodies(turn(BODY), cap));
  t("an over-cap document is actually cut", out.length < BODY.length);
  t("the kept prefix is the document's real opening",
    out.includes("THE ORGANIZATIONAL BRAIN"));
  t("truncation is DECLARED, never silent", out.includes("truncated for reasoning"));
  t("the declaration states the true original size",
    out.includes(BODY.length.toLocaleString("en-US")));
  t("it names the tool that can still see the whole file",
    out.includes("build_document"));
  t("the envelope is still closed after truncation",
    out.includes("</attachment>"));
}

// ── a small document must not be touched at all ──────────────────────────────────────────────
{
  const small = "# Tiny plan\nOne short paragraph.\n";
  const out = textOf(boundAttachmentBodies(turn(small), DOCUMENT_CONTEXT_MAX_CHARS));
  t("a small document is untouched", out.includes(small) && !out.includes("truncated for reasoning"));
}

// ── several attachments in one message are each bounded independently ────────────────────────
{
  const cap = 2_000;
  const msgs = [{
    role: "user",
    parts: [{ type: "text", text: `${envelope(BODY, "a.md", "fil_aaaaaaaa11112222")}${envelope("short", "b.md", "fil_bbbbbbbb33334444")}\nmake it visual` }],
  }];
  const out = textOf(boundAttachmentBodies(msgs, cap));
  t("a long attachment is cut", out.includes("truncated for reasoning"));
  t("a short sibling attachment is preserved whole",
    out.includes(">short</attachment>"));
  t("both envelopes are still present", (out.match(/<attachment /g) || []).length === 2);
}

// ── inherited guarantees must not regress ────────────────────────────────────────────────────
{
  const out = boundAttachmentBodies(turn(BODY), DOCUMENT_CONTEXT_MAX_CHARS);
  t("binary file parts are still stripped before the provider",
    (out[0].parts ?? []).every((p) => p.type !== "file" && p.type !== "image"));
  const plain = [{ role: "user", parts: [{ type: "text", text: "no attachment here at all" }] }];
  t("a turn with no attachment is passed through unchanged",
    textOf(boundAttachmentBodies(plain, DOCUMENT_CONTEXT_MAX_CHARS)) === "no attachment here at all");
}

// ── the directive the model is actually given ────────────────────────────────────────────────
{
  t("the directive tells it to read before building",
    /READ IT FIRST/.test(DOCUMENT_ARTIFACT_DIRECTIVE));
  t("the directive forbids transcription",
    /SYNTHESISE, NEVER TRANSCRIBE/.test(DOCUMENT_ARTIFACT_DIRECTIVE));
  t("the directive names all three tools",
    ["render_html", "build_document", "build_diagram"].every((n) => DOCUMENT_ARTIFACT_DIRECTIVE.includes(n)));
  t("the default cap leaves real room to reason",
    DOCUMENT_CONTEXT_MAX_CHARS >= 40_000, `cap=${DOCUMENT_CONTEXT_MAX_CHARS}`);
}

console.log(JSON.stringify({ cases }));
