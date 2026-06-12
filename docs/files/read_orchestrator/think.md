# think.py — Pre-investigation planning monologue (R0.5)

**`brain/read/think.py`** · Read Path · Investigator Orchestration · ~53 lines · system python3 (spawned by `/api/investigate` SSE endpoint)

---

## What it is

`think.py` implements **R0.5 of the RJR algorithm**: a short, first-person chain-of-thought
monologue that the investigator produces *before* looking at any data. The model reasons out
loud — restating what the user is really asking, naming plausible causes (deploy, config
change, third-party outage, pre-existing issue), deciding which of the 18 connected SaaS tools
to look at for each angle, and stating the plan for confirming cause vs. correlation. It is
planning, not findings. The output is a 2–4 paragraph prose block the frontend originally
rendered as the "Chain of thought" block at the top of the thinking dropdown.

**Current status:** The module is fully functional and the `think()` function can be called
directly, but the invocation was **removed from the active investigation pipeline** when the
project migrated to gpt-oss-120b (see the comment at `investigate_all.py:368`). The rationale
is stated in the codebase: gpt-oss's real `reasoning_content` — streamed live from every major
stage — now IS the visible chain of thought, making a separate canned monologue redundant.
`think_mod` is still imported in `investigate_all.py` and the module is live; it can be
re-enabled via the `READ_THINK` knob without code changes.

---

## Where it sits

```
investigate_all.py
  └── imports think as think_mod          (imported, not currently called)

think.py
  ├── reads:  brain/config.py             (READ_THINK, THINK_MODEL, THINK_MAX_TOKENS)
  └── calls:  brain/read/llm.complete_safe()  (non-blocking, degrades to "" on error)
```

**In the read path:** R0.5 was designed to fire immediately after R1 decompose returns its
sub-questions, inserting a "here is my plan" card before R2/R3 scope work begins. It sits
between the R0 router decision and the first data-touching stage (R2 topic scope). It has no
upstream DB reads and no downstream writes — it is a pure LLM I/O leaf that enriches the
user-facing timeline without touching the KG.

**Frontend placement:** The resulting string was to be emitted as a `stage` event
(`type="stage"`, `stage="think"`) via the `Emitter` in `investigate_all.py` and rendered by
`Investigation.js` as a live "Chain of thought" card. That wiring is dormant while the stage
is disabled.

---

## Code walkthrough

### Module-level docstring (lines 1–12)

```python
"""R0.5 — the opening CHAIN OF THOUGHT (Mistral-Medium), shown like Claude's initial
thinking before the investigation timeline runs.
...
temperature=0 + fixed seed → reproducible.
"""
```

Declares the stage number (`R0.5`), the original model attribution (`Mistral-Medium`, now
overridden by `THINK_MODEL` which defaults to `GPTOSS_MODEL = "openai/gpt-oss-120b"`), and the
two key invariants: (1) it reasons about what to check, not what it found; (2) it is
deterministic (temp=0 + fixed seed).

---

### `_SYSTEM` prompt (lines 16–34)

The system prompt is the hallucination firewall for this stage. It is a single string constant
assembled at import time (no dynamic parts). Key structural elements:

**Persona and framing:**
```python
"You are a senior product-operations analyst at a company whose data spans 18 SaaS "
"tools (Jira, Linear, GitHub, GitLab, Zendesk, Intercom, Slack, Teams, Notion, "
"Confluence, Figma, Google Drive, Stripe, Amplitude, Mixpanel, PostHog, Datadog, "
"Sentry). You are THINKING OUT LOUD before you investigate..."
```
All 18 integrations are enumerated in the prompt, forcing the model to reason in terms of the
actual connected tool set rather than hallucinating generic "your databases".

**Four required paragraphs:**
1. Restate what the user is really asking and why it matters.
2. Lay out plausible explanations worth checking — named as categories
   (deploy/release, config change, third-party outage, pre-existing issue).
3. Map each angle to specific tools — deploys → GitHub/GitLab, errors → Sentry/Datadog,
   impact → Amplitude/Mixpanel/PostHog/Stripe, voice-of-customer → Zendesk/Intercom.
4. State the plan to confirm cause vs. correlation and quantify impact.

**The anti-hallucination constraint (the `STRICT` block):**
```python
"STRICT: This is BEFORE you have looked at any data. Do NOT state findings, root "
"causes, or any specific numbers, versions, ticket IDs, or names as if known — you "
"have not investigated yet. Reason about WHAT YOU WILL CHECK, not what you found."
```
This is the semantic boundary that separates R0.5 from the actual R8 hypothesis stage. A model
that confuses "planning" with "findings" would corrupt the user's mental model of what is known
vs. what is speculation. The explicit prohibition on numbers, versions, and ticket IDs
eliminates the most common hallucination vector at this stage.

**Memory continuity hook:**
```python
"If a prior investigation is in the conversation memory, you may briefly note you'll build on it."
```
Allows the monologue to acknowledge an ongoing thread (e.g. a follow-up query) without
re-routing or re-running from scratch.

**Format constraints:**
```python
"Plain prose, no headings, no bullet lists, no JSON."
```
Forces free-form readable prose — not structured data — so the frontend can render it as a
narrative block without a parser.

---

### `think(query, context="", sub_questions=None)` (lines 37–48)

```python
def think(query, context="", sub_questions=None):
    """Return the opening chain-of-thought string. Never raises (degrades to '')."""
    if not config.READ_THINK or not llm.have_keys():
        return ""
    ctx = f"Recent conversation (memory):\n{context}\n\n" if context else ""
    sq = ""
    if sub_questions:
        sq = "Angles I'm considering: " + "; ".join(sub_questions[:5]) + "\n\n"
    user = f"{ctx}{sq}The user asks: {query}\n\nThink step by step about how you'll investigate this."
    out = llm.complete_safe(user, model=config.THINK_MODEL, system=_SYSTEM,
                            max_tokens=config.THINK_MAX_TOKENS, default="")
    return (out or "").strip()
```

**Step 1 — Feature flag + key guard.**
```python
if not config.READ_THINK or not llm.have_keys():
    return ""
```
Two independent short-circuits: the `READ_THINK` env knob (default `"1"`, i.e. on) lets
operators disable the stage without code changes; `llm.have_keys()` returns `True` if either
the NVIDIA API key or any Mistral key is configured, preventing a crash when the process has
no credentials.

**Step 2 — Context injection (optional).**
```python
ctx = f"Recent conversation (memory):\n{context}\n\n" if context else ""
```
If a prior conversation context string is provided (e.g. the server-injected `[EVIDENCE FRAME]`
/ `[MEASURED NUMBERS]` / prior investigation text), it is prepended. When absent, no prefix is
added (no "Recent conversation: " header without content).

**Step 3 — Sub-question seeding (optional).**
```python
if sub_questions:
    sq = "Angles I'm considering: " + "; ".join(sub_questions[:5]) + "\n\n"
```
If R1 decompose has already run and produced sub-questions, they are fed to the monologue so
the model can anchor its "angles I'll check" paragraph to the actual decomposition rather than
guessing. The cap of `[:5]` prevents a prompt that grows unboundedly if decompose returns more
sub-questions than usual.

**Step 4 — User message assembly.**
```python
user = f"{ctx}{sq}The user asks: {query}\n\nThink step by step about how you'll investigate this."
```
The trailing instruction ("Think step by step about how you'll investigate this.") is a
standard chain-of-thought elicitation pattern. Combined with the system prompt's structure
requirements, this pushes the model toward the four-paragraph plan format.

**Step 5 — Non-critical LLM call.**
```python
out = llm.complete_safe(user, model=config.THINK_MODEL, system=_SYSTEM,
                        max_tokens=config.THINK_MAX_TOKENS, default="")
```
`llm.complete_safe()` wraps `llm.complete()` and swallows any `LLMError`, returning `default`
(`""`) on failure. This is the correct choice for R0.5: the monologue is presentational — a
failed call silently returns an empty string and the investigation continues unaffected.
The model defaults to `GPTOSS_MODEL` (`"openai/gpt-oss-120b"` on NVIDIA NIM); `THINK_MAX_TOKENS`
defaults to `300`, deliberately small (a 2–4 paragraph plan does not need more, and the note
in `config.py` records the historical change from Mistral-Medium — the slowest single
front-of-pipeline call — to the fast gpt-oss model with a tighter token budget so the opening
does not stall the question-breakdown phase).

No `temperature` or `seed` is passed explicitly to `complete_safe`, so `llm.complete()` will
apply `config.LLM_TEMPERATURE` (`0.0`) and `config.LLM_SEED` (`0`) from its defaults — the
same determinism lock applied to every read-path call.

**Step 6 — Strip and return.**
```python
return (out or "").strip()
```
The `(out or "")` guard handles the case where `complete_safe` returns `None` despite
`default=""` (defensive; also guards against the `(x or default)` corruption bug documented
in MEMORY.md for the `0.0` case — here the default is a string so the risk is absent, but the
pattern is consistent with the codebase's hardened style). `.strip()` removes leading/trailing
whitespace before the caller emits the string.

---

### `__main__` block (lines 51–52)

```python
if __name__ == "__main__":
    print(think("why are our checkouts dropping?"))
```

A single-line smoke test using the canonical example question from the product spec. Running
`python3 -m brain.read.think` prints the planning monologue directly to stdout, useful for
prompt-tuning the `_SYSTEM` constant without standing up the full pipeline.

---

## Data in → Data out

**Inputs:**
| Parameter | Type | Source | Notes |
|---|---|---|---|
| `query` | `str` | User's raw question | Passed from `investigate_all._investigate()` |
| `context` | `str` | Prior conversation memory | Server-injected `[EVIDENCE FRAME]`, `[MEASURED NUMBERS]`, full prior answer |
| `sub_questions` | `list[str]` or `None` | R1 decompose output | Optional; `[:5]` cap applied |

**Config knobs (all env-overridable):**
| Knob | Default | Effect |
|---|---|---|
| `READ_THINK` | `"1"` (on) | Disable entirely → `""` |
| `READ_THINK_MODEL` | `GPTOSS_MODEL` (`"openai/gpt-oss-120b"`) | Which LLM to use |
| `READ_THINK_MAX_TOKENS` | `300` | Output token budget |

**Output:**
- `str` — a 2–4 paragraph first-person planning monologue, or `""` (if disabled / no keys / LLM error).
- No DB reads. No DB writes. No SSE events emitted by this function (the caller decides how to
  wrap the return value into an `Emitter.stage()` call).

---

## The moat

**Anti-hallucination boundary between planning and findings.** The `STRICT` clause in
`_SYSTEM` enforces a hard semantic separation: R0.5 reasons about what to look at, while R8
(`hypothesize.py`) reasons from what was found. Without this boundary a model asked "why are
checkouts dropping?" at the planning stage could fabricate "v2.2.1 caused the drop" before a
single KG node has been scored. The constraint forbids specific numbers, version strings, and
ticket IDs at the moment they cannot yet be grounded — a concrete, auditable safety property.

**Tool-grounded reasoning from the start.** By enumerating all 18 integrations in the system
prompt and mapping cause categories to specific tools (deploys → GitHub/GitLab, errors →
Sentry/Datadog, impact → Amplitude/Stripe), the monologue anchors the user's mental model to
the system's actual evidence surface before any data is retrieved. This prevents the user from
expecting findings the system cannot produce (e.g., asking about a tool that is not connected).

**Graceful degradation at zero cost.** The combination of `READ_THINK` flag, `have_keys()` guard,
and `complete_safe()` with `default=""` means that a failure in this non-critical stage —
network error, missing key, rate limit — produces an empty string and the investigation
proceeds without interruption. This is the cost principle applied to UX: the monologue is
presentational, so spending retry budget on it would be wrong. The 300-token cap reflects the
same logic: a planning paragraph does not need the full `GPTOSS_MAX_TOKENS` (32,000) budget
that R10 synthesis uses for its cited answer.

**Dormancy without deletion.** The module was not removed when gpt-oss's real `reasoning_content`
replaced it — it was deactivated via a flag. This preserves the option to re-enable it (e.g.,
for a different frontend presentation, a model that does not emit reasoning tokens, or a
mode that wants to show the planning monologue alongside live CoT). The design avoids the
technical debt of re-implementing from scratch.

---

## Website angle

- **"Thinks before it looks."** Atmos shows its reasoning plan — which tools to check, which
  hypotheses to test — before it touches a single data record. Unlike a black-box AI that
  returns an answer, you can read the model's investigative strategy and verify it matches the
  real question before the 45-second RJR pipeline runs.

- **No premature conclusions.** The system prompt bans specific numbers, version strings, and
  ticket IDs at the planning stage. This is the same anti-hallucination discipline that governs
  the whole pipeline: every claim is tied to the stage that produced it, and the planning stage
  cannot produce claims — only a plan.

- **18-tool situational awareness out of the box.** The planning monologue routes each
  hypothesis angle to the tool most likely to hold the evidence (deploy → GitHub; error rate →
  Sentry/Datadog; revenue impact → Stripe; funnel drop → Amplitude/Mixpanel). This
  cross-tool reasoning is grounded in the actual integration catalog, not a generic template.
