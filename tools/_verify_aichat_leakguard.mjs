/* Driver for verify_aichat_reliability G7.
 *
 * It EXTRACTS the leak-guard predicates out of route.ts and EXECUTES them, rather than
 * re-implementing them — a re-implementation only ever proves the re-implementation correct, and
 * this guard's whole failure mode was behaviour that differed from what its comments claimed.
 *
 * Prints ONE line of JSON on stdout. Emits a non-zero exit only when it could not run at all;
 * a behavioural failure is reported in the JSON so the Python side can name the case.
 */
import fs from "node:fs";

const routePath = process.argv[2];
const src = fs.readFileSync(routePath, "utf8");

const grab = (name, kind = "function") => {
  const re =
    kind === "function"
      ? new RegExp(`^function ${name}\\([\\s\\S]*?\\n\\}`, "m")
      : new RegExp(`^const ${name} =[\\s\\S]*?;$`, "m");
  const m = src.match(re);
  if (!m) throw new Error(`not found in route.ts: ${name}`);
  return m[0];
};

// Strip the TS annotations these few declarations use, so they run as plain JS.
const js = [
  grab("LEAK_MARKERS", "const"),
  grab("LEAK_CLOSERS", "const"),
  grab("LEAK_JSON_OPENERS", "const"),
  grab("LEAK_HOLDBACK", "const"),
  grab("LEAK_FALLBACK", "const"),
  grab("normLeak"),
  grab("findLeak"),
  grab("leakTailHold"),
]
  .join("\n")
  .replace(/: string|: boolean|: number/g, "");

const mod = await import(
  "data:text/javascript," +
    encodeURIComponent(js + "\nexport { LEAK_FALLBACK, findLeak, leakTailHold };")
);
const { findLeak, leakTailHold, LEAK_FALLBACK } = mod;

/* Replays the transform's per-delta logic (route.ts leakGuardTransform). Kept in lockstep with it
   by G7's own assertions on the call sites in route.ts. */
function run(deltas) {
  const s = { buf: "", killed: false, sent: false };
  let out = "";
  let emitted = false;
  let killedAny = false;
  for (const d of deltas) {
    if (s.killed) continue;
    s.buf += d;
    const at = findLeak(s.buf, killedAny, !s.sent);
    if (at >= 0) {
      const keep = s.buf.slice(0, at).replace(/\s+$/, "");
      s.buf = "";
      s.killed = true;
      killedAny = true;
      if (keep) {
        emitted = true;
        out += keep;
      }
      continue;
    }
    const hold = leakTailHold(s.buf, !s.sent, killedAny);
    const o = hold ? s.buf.slice(0, s.buf.length - hold) : s.buf;
    s.buf = hold ? s.buf.slice(s.buf.length - hold) : "";
    if (o) {
      emitted = true;
      s.sent = true;
      out += o;
    }
  }
  if (!s.killed && s.buf) {
    emitted = true;
    out += s.buf;
  }
  if (killedAny && !emitted) out += LEAK_FALLBACK;
  return { out, killed: s.killed };
}

const chunk = (s, n) => {
  const a = [];
  for (let i = 0; i < s.length; i += n) a.push(s.slice(i, i + n));
  return a;
};

// [name, text, mustBeKilled]
const CASES = [
  // ── ANSWERS. Each of these is a legitimate reply this product can produce, and each must
  //    arrive INTACT at every delta size. The `</function>` and JSON ones were MEASURED broken.
  ["prose mentioning </function>", "In OpenAI harmony syntax a call is closed with </function> and then the model continues. Nothing changes for us.", false],
  ["prose mentioning </tool_call>", "A harmony block ends with </tool_call> — we use native tool calling, so you will never see one.", false],
  ["prose then a JSON record", 'Here is the record:\n\n{"name": "acme", "seats": 12}', false],
  ["fenced JSON after prose", 'Sure:\n\n```json\n{"name": "acme"}\n```\nThat is the payload.', false],
  ["markdown answer", "## Result\n\nWe have **200** Stripe charges. See [stripe.com](https://stripe.com).", false],
  ["fenced html block", "Sure:\n\n```html\n<!doctype html><html><body><div>hi</div></body></html>\n```", false],
  ["math with pipes + a table", "The absolute value |x| = 5 and:\n\n| a | b |\n|---|---|\n| 1 | 2 |", false],
  ["citation opener", "[1] The first source says the rate rose. [2] The second disagrees.", false],
  ["bold opener", "**Summary** — checkout conversion fell 12% after the v2.2.1 deploy.", false],

  // ── MACHINERY. Every one of these must still be killed; these are the controls that stop the
  //    fix above from being "make the guard stop guarding".
  ["harmony leak", "<tool_call><function=web_search><parameter=query>x</parameter></function></tool_call>", true],
  ["deepseek fullwidth leak", "Let me check.<｜tool▁call▁begin｜>function<｜tool▁sep｜>kg_count", true],
  ["bare-JSON call at the start", '{"tool": "kg_count", "args": {"integrations": ["jira"]}}', true],
  ["python_tag", '<|python_tag|>{"name":"web_search"}', true],
  ["harmony commentary", 'commentary to=functions.web_search {"query":"x"}', true],
  ["opener after prose", "Sure, one moment.<tool_call><function=kg_count>", true],
];

const cases = [];
for (const [name, text, mustKill] of CASES) {
  // Delta size is the variable that made this guard's verdict non-deterministic in the first
  // place, so every case is replayed across the realistic range AND as one whole chunk.
  const sizes = [4, 8, 12, 16, 24, 64, 1000];
  const bad = [];
  for (const sz of sizes) {
    const r = run(chunk(text, sz));
    const good = mustKill ? r.killed : !r.killed && r.out === text;
    if (!good) bad.push(`delta=${sz}${mustKill ? " not killed" : ` lost ${text.length - r.out.length}ch`}`);
  }
  cases.push({
    kind: mustKill ? "machinery" : "answer",
    name,
    pass: bad.length === 0,
    detail: bad.join(", "),
  });
}

// A leak whose opener landed in an EARLIER text part leaves a bare tail in a later one. That must
// still be caught — which is exactly why the closers are kept rather than deleted.
const splitCaught = findLeak("</function></tool_call>", true, true) >= 0;
// …and the same tail with NO prior leak in the message is ordinary prose.
const closerAloneKills = findLeak("</function></tool_call>", false, true) >= 0;

console.log(JSON.stringify({ cases, splitCaught, closerAloneKills }));
