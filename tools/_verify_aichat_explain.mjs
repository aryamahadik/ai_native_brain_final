/* Driver for verify_aichat_reliability G12 — the error EXPLAINER, executed.
 *
 * WHY THIS IS BEHAVIOURAL AND NOT A SOURCE GREP. The first fix for the redacted
 * "An error occurred." shipped a second bug of the same family: the user got
 * "Something went wrong generating the answer — [object Object]". A provider failure does NOT
 * arrive as an `Error` — @ai-sdk/openai-compatible surfaces the parsed error FRAME, so `error` is
 * a plain object and `String(error)` is that literal. No amount of grepping the source would have
 * caught it; only running it against the shapes providers actually send does.
 *
 * The functions are EXTRACTED VERBATIM from route.ts and executed via Node's native TypeScript
 * type-stripping — deliberately not re-implemented, and deliberately not hand-stripped (a regex
 * "TS remover" mangled `as` casts and produced a syntax error that looked like a code fault).
 *
 * Prints ONE line of JSON on stdout. Exits non-zero only if it could not run at all.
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
  grab(/^const ERR_KEYS =[\s\S]*?;$/m),
  grab(/^function tryJson\([\s\S]*?\n\}/m),
  grab(/^function errText\([\s\S]*?\n\}/m),
  grab(/^function errDump\([\s\S]*?\n\}/m),
  grab(/^function explainError\([\s\S]*?\n\}/m),
].join("\n");

const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "aichat-explain-")), "explain.ts");
fs.writeFileSync(tmp, extracted + "\nexport { explainError };\n");

let explainError;
try {
  ({ explainError } = await import(pathToFileURL(tmp).href));
} catch (e) {
  // Node < 22.18 cannot strip types. Report it rather than failing the tree for a toolchain gap.
  console.log(JSON.stringify({ unsupported: `${e.code || e.name}: ${String(e.message).slice(0, 160)}` }));
  process.exit(0);
} finally {
  fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
}

const circular = { message: "" };
circular.self = circular;

/* Every shape below has been observed from one of the three gateways in the chain, or is a
   degenerate value the SDK can hand us. `expect` is a substring the answer MUST contain. */
const CASES = [
  ["openai-compatible error frame", { error: { message: "Upstream error: ResourceExhausted: Worker local total request limit reached (38/32)", code: 502 } }, "rate-limited"],
  ["flat provider object", { message: "This model's maximum context length is 163840 tokens", type: "invalid_request_error" }, "maximum context length"],
  ["error field is a string", { error: "Service Unavailable" }, "Service Unavailable"],
  ["detail field", { detail: "Model is overloaded, please retry" }, "overloaded"],
  ["doubly nested", { error: { error: { message: "rate limit exceeded" } } }, "rate-limited"],
  ["APICallError (reason hides in responseBody)", Object.assign(new Error("Bad Request"), { statusCode: 400, responseBody: '{"error":{"message":"max_tokens too large"}}' }), "max_tokens too large"],
  ["Error with empty message + cause", Object.assign(new Error(""), { cause: new Error("socket hang up") }), "connection dropped"],
  ["truncated tool argument", new Error("Invalid JSON in tool call arguments: Unexpected end of JSON input"), "cut off part-way"],
  /* The EXACT shape a transport timeout arrives as — measured live against a stalling server:
     TypeError("fetch failed") with cause HeadersTimeoutError. It contains BOTH "fetch failed" and
     "Headers Timeout Error", so it also proves the branches are ordered most-specific-first. */
  ["undici headers timeout", Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("Headers Timeout Error"), { code: "UND_ERR_HEADERS_TIMEOUT" }) }), "timed out"],
  ["undici body timeout", Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("Body Timeout Error"), { code: "UND_ERR_BODY_TIMEOUT" }) }), "timed out"],
  // …and a GENUINE socket drop must still read as a drop, or the reorder has over-fired.
  ["genuine socket drop", Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("terminated"), { code: "UND_ERR_SOCKET" }) }), "connection dropped"],
  ["provider-side timeout", { error: { message: "Request timed out" } }, "timed out"],
  ["abort (Stop pressed)", Object.assign(new Error("The operation was aborted."), { name: "AbortError" }), "cancelled"],
  ["plain Error", new Error("This model does not support image inputs"), "does not support image inputs"],
  ["string", "boom", "boom"],
  ["empty object", {}, "cancelled"],
  ["circular object", circular, "cancelled"],
  ["null", null, "cancelled"],
  ["array", [{ message: "weird" }], "weird"],
  /* Data-report turns: name the pipeline, never "file too big". Second arg is explainError ctx. */
  ["data-report headers timeout", Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("Headers Timeout Error"), { code: "UND_ERR_HEADERS_TIMEOUT" }) }), "analyze_data then build_report", { preferDataPipeline: true }],
];

const cases = [];
for (const row of CASES) {
  const [name, err, expect, ctx] = row;
  let out;
  let threw = null;
  try {
    out = ctx ? explainError(err, ctx) : explainError(err);
  } catch (e) {
    threw = String(e && e.message);
  }
  const problems = [];
  if (threw) problems.push(`threw: ${threw}`);
  else {
    // THE regression this exists for.
    if (out.includes("[object Object]")) problems.push("renders [object Object]");
    if (typeof out !== "string" || !out.length) problems.push("empty");
    if (out.length > 400) problems.push(`too long (${out.length})`);
    if (expect && !out.toLowerCase().includes(expect.toLowerCase())) {
      problems.push(`missing ${JSON.stringify(expect)} — got ${JSON.stringify(out.slice(0, 80))}`);
    }
    // Never put credentials or server paths in front of the user.
    if (/Bearer |sk-[A-Za-z0-9]|api[_-]?key["' :=]|\/Users\/|\/root\/|node_modules/i.test(out)) {
      problems.push("leaks a secret or a server path");
    }
    /* A TIME limit must not be reported as a SIZE limit. The first wording said "if you attached a
       large file … ask for it in smaller pieces", and the user who hit it replied "it's a 1M context
       and it's only 190,000 chars, what is going on" — they were right, and they were sent to shrink
       something that was never the problem. */
    if (expect === "timed out" && /large file|too big/i.test(out) && !/nothing here was too big/i.test(out)) {
      problems.push("blames the attachment for a transport timeout");
    }
  }
  cases.push({ name, pass: problems.length === 0, detail: problems.join("; ") });
}

console.log(JSON.stringify({ cases }));
