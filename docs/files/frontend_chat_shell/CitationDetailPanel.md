# CitationDetailPanel.js — Slide-in drawer that surfaces the KG source record behind any cited claim

**Location:** `frontend/components/CitationDetailPanel.js` (+ `CitationDetailPanel.css`) · **Subsystem:** Frontend — Chat Shell & Chrome · **~152 lines JS / ~246 lines CSS** · **Process:** Next.js 15 frontend (browser, client component — `'use client'`)

---

## What it is

CitationDetailPanel is the "show your work" drawer for the AI investigator. Whenever the synthesized case file emits a citation badge (e.g. `F1`, `E3`) the user can click it; this component slides in from the left with the exact KG node — including the original normalized text, integration/stream provenance, node type, timestamp, and up to 8 NLI-verified facts — that grounded that claim. It is the final centimeter of the hallucination firewall: the user can verify that every sentence in the answer traces back to a real, stored, provenance-stamped knowledge-graph record. Nothing is synthesized inside this panel; it renders the stored node verbatim.

---

## Where it sits

**Upstream (who triggers it):**

- `frontend/app/page.js` owns the `openCitation` state (`useState(null)`) and passes it as the `citation` prop. It also passes `onClose` as `() => setOpenCitation(null)`.
- `components/Message.js` → `CitationChip` component: when a citation chip in the prose is clicked, `onOpenCitation(citation)` fires, which bubbles up to `setOpenCitation` in `page.js`. The `citation` object (`{ id, claim, node_id, timestamp }`) is built by `lib/parseCaseFile.js → buildEvidenceCitations(result)` from the `evidence_chain` array of the investigation result (each row carries `cite`, `claim`, `node_id`, `timestamp`).
- `components/report/ReportView.js` also fires `onOpenCitation`; it passes either a full citation object or a bare `node_id` string, which `Message.js` normalises into the same shape before forwarding.

**Downstream (what it calls):**

- `lib/investigateStream.js → fetchNode(nodeId)`: a thin `fetch` wrapper around `GET /api/graph/node/{nodeId}` (FastAPI server.py, `.venv`). The endpoint reads the ArcadeDB `atmos_kg` graph and returns `{ node, source, facts }` — the KG node record, its originating `signal_clean` row, and its `kg_node_facts` entries.

**Data flow summary:**

```
User clicks [F1] citation chip in chat prose
  → CitationChip (Message.js) fires onOpenCitation({ id:"F1", claim:"...", node_id:"#123:0", timestamp:"..." })
    → page.js setOpenCitation(citation)
      → CitationDetailPanel receives citation prop, slides open
        → useEffect calls fetchNode(node_id)
          → GET /api/graph/node/{id}  (FastAPI → ArcadeDB atmos_kg)
            → returns { node, source, facts }
              → panel renders: claim / integration+stream+type+timestamp / normalized text / facts
```

---

## Code walkthrough

### `Icon({ name, w })` — lines 7–13

Renders a single `<svg>` using a `<use href="#i-{name}" />` sprite reference. Used inline throughout the panel for clock, db, layers, info, link, and x icons. `w` defaults to 16px; smaller values (12, 13) are passed for denser contexts. No logic — pure presentational wrapper.

### `MetaRow({ icon, label, value })` — lines 15–26

Renders one `<dt>/<dd>` row inside the Details section. Returns `null` if `value` is `null` or `''`, so the section self-compacts when the cited node lacks certain fields (e.g., a topic node has no `stream`). Uses a 116px fixed column for the label (CSS `grid-template-columns: 116px 1fr`), ensuring all keys align regardless of their icon width.

### `Facts({ facts })` — lines 28–43

Renders up to 8 NLI-verified predicate/value pairs from `kg_node_facts`. The hard cap `facts.slice(0, 8)` prevents overflowing the drawer on richly-extracted entities. Predicates are rendered with underscores replaced by spaces (`(f.predicate || '').replace(/_/g, ' ')`), turning `has_version` into `has version` for readability. Returns `null` if `facts` is empty or absent — the section simply doesn't appear.

### `CitationDetailPanel({ citation, onClose })` — lines 45–152 (main export)

**State:**

| State var | Purpose |
|---|---|
| `shown` | Holds the last non-null citation so the panel content does not vanish during the close animation (the `citation` prop goes `null` immediately on close). |
| `node` | The fetched KG record (`{ node, source, facts }`). Cleared to `null` on each new citation so stale content never flashes. |
| `loading` | Boolean; drives the spinner inside "Source record". |

**`useEffect` — latch `shown`** (lines 50–50):

```js
useEffect(() => { if (citation) setShown(citation); }, [citation]);
```

When `citation` becomes non-null, copies it into `shown`. When `citation` goes back to `null` (panel closing), `shown` retains the last value so the content doesn't vanish mid-slide-out animation.

**`useEffect` — Escape key listener** (lines 53–58):

```js
const onKey = (e) => { if (e.key === 'Escape') onClose(); };
document.addEventListener('keydown', onKey);
return () => document.removeEventListener('keydown', onKey);
```

Adds a document-level keydown listener only while the panel is open (`isOpen = !!citation`). Cleaned up on close or unmount — no listener leak. Meets basic keyboard-accessibility requirements.

**`useEffect` — lazy KG fetch** (lines 62–72):

```js
let cancelled = false;
const nid = citation?.node_id;
setNode(null);
if (!nid) return undefined;
setLoading(true);
fetchNode(nid)
  .then((data) => { if (!cancelled) { setNode(data); setLoading(false); } })
  .catch(() => { if (!cancelled) setLoading(false); });
return () => { cancelled = true; };
```

- Fires whenever `citation` changes (i.e., each time the user opens a different citation).
- Resets `node` to `null` immediately to prevent stale data flashing while the new fetch is in flight.
- Uses the standard `cancelled` flag pattern to prevent state updates on an unmounted or re-triggered component (safe React concurrent-mode practice).
- Silently swallows fetch errors (`.catch(() => …)`) — the panel shows "Record not found." rather than throwing, which is appropriate for an informational drawer.
- No retry, no caching: each open triggers a fresh fetch. This is intentional — the KG node API is fast (in-process ArcadeDB read), and caching would add complexity for a panel opened rarely and one node at a time.

**Derived display values** (lines 74–79):

```js
const c = shown;
const n = node?.node || null;
const src = node?.source || null;
const snippet = (src && (src.normalized_text || src.text)) || '';
const kind = n && (n.entity_type || n.node_type);
const hasMeta = !!(c?.timestamp || n?.integration || n?.stream || kind);
```

- `snippet`: prefers `normalized_text` (the deduplicated, cleaned signal text) over raw `text`. Truncated to 400 chars in the render (`snippet.slice(0, 400)`) to keep the drawer compact.
- `kind`: falls back from `entity_type` to `node_type` so both entity nodes (`signal`, `entity`) and topic/umbrella nodes display a type label.
- `hasMeta`: the entire Details section is suppressed if none of the four fields are present, keeping the UI clean for minimal nodes.

**Render structure** (lines 81–152):

The panel uses a CSS-class-driven slide transition:

```js
<aside className={`cdp ${isOpen ? 'cdp--open' : 'cdp--closed'}`} ...>
```

`.cdp--closed` applies `transform: translateX(-100%)` and `pointer-events: none`. `.cdp--open` removes the transform. The CSS transition (`transform var(--dur-3) var(--ease-out)`) handles the slide animation. A semi-transparent backdrop (`cdp-backdrop`) is rendered as a sibling element only when open, with `onClick={onClose}` for click-outside dismissal.

Inside the `<aside>`, four sections render conditionally:

1. **Claim section** (`cdp-section--lead`, pearl background): renders `c.claim` — the exact sentence from the investigation's `evidence_chain` that this citation supports. This is the grounding anchor: the user sees exactly what assertion this source backs.

2. **Details section**: a `<dl>` of up to four `MetaRow` entries — timestamp (clock icon), integration (db icon), stream (layers icon), node type (info icon). Each is suppressed if absent.

3. **Source record section**: three states:
   - Loading spinner while fetch is in flight.
   - "No linked record for this citation." if `node_id` was absent on the citation object.
   - "Record not found." if the fetch returned no node (e.g., ArcadeDB miss).
   - On success: `n.label` (bold node label), `snippet` (normalized text, left-bordered blockquote), and `n.node_id` in a monospace chip (truncated with ellipsis via CSS).

4. **Facts section** (`Facts` component): predicate/value pairs from `kg_node_facts`, capped at 8, only if present.

**CSS animation details** (CitationDetailPanel.css):

Sections stagger in with `cdp-section-in` animation (opacity 0→1, translateY 8px→0) once the drawer is open, with delays of 0.06s / 0.11s / 0.16s / 0.21s per child section — creating a perceived sequential reveal after the drawer slides in. All animations are disabled under `prefers-reduced-motion: reduce`.

---

## Data in → Data out

**Props in:**

| Prop | Type | Description |
|---|---|---|
| `citation` | `{ id: string, claim: string, node_id: string, timestamp: string\|null } \| null` | The clicked citation object, built by `buildEvidenceCitations()` from the investigation's `evidence_chain`. `null` = panel closed. |
| `onClose` | `() => void` | Called when the user clicks the backdrop, the X button, or presses Escape. |

**Fetched data** (`GET /api/graph/node/{node_id}` → `{ node, source, facts }`):

| Field | Source in KG | Rendered as |
|---|---|---|
| `node.label` | `kg_nodes.label` | Bold node label in Source record |
| `node.entity_type` / `node.node_type` | `kg_nodes.entity_type` / `node_type` | "Type" row in Details |
| `node.integration` | `kg_nodes` properties | "Integration" row in Details |
| `node.stream` | `kg_nodes` properties | "Stream" row in Details |
| `node.node_id` | `kg_nodes.node_id` (ArcadeDB RID) | Monospace ID chip |
| `source.normalized_text` | `signal_clean.normalized_text` | Source text snippet (≤400 chars) |
| `facts[].predicate` / `.value` | `kg_node_facts.predicate` / `.value` | Facts section (≤8 rows) |

**Output:** purely visual — a rendered slide-in drawer; no writes to any DB, no side effects beyond the fetch.

---

## The moat

**Closing the last gap of the hallucination firewall.** The investigation's NLI-checked case file cites evidence with `[F1]`, `[E3]`-style references. Without CitationDetailPanel these are opaque tokens — the user must trust the AI. With it, one click shows the verbatim `normalized_text` of the actual KG node, its exact `kg_node_facts` (NLI-verified predicate/value pairs), and the integration/stream it came from. This is not a summary or a paraphrase; it is the raw stored evidence. The user can confirm independently that the cited source actually contains what the AI claims. This matters because the case file is generated by a generative LLM (gpt-oss-120b); even with NLI gating, showing the source is the only way to let a PM fully trust a cross-tool causal chain.

**Provenance is concrete, not decorative.** Competitors that show "sources" typically list document titles or URLs. Here, the citation panel shows the ArcadeDB node ID (the exact graph record), the integration it came from (stripe / jira / sentry / etc.), the signal's normalized text, and the structured facts extracted from it — each fact itself having been passed through DeBERTa/LettuceDetect NLI verification before entering the KG. This is a traceable, machine-verifiable chain from the AI's claim to the raw record in the graph.

**Lazy per-click fetch keeps the architecture clean.** The panel does not preload all citation data. Each citation carries only `{ id, claim, node_id, timestamp }` — a tiny object. The full node is fetched only when the user opens it, against `GET /api/graph/node/{id}` which performs a single ArcadeDB point-read. This means: no bloat in the investigation SSE payload, no bulk prefetch, no cache-invalidation problem. The KG is always the source of truth at the moment of click.

**Cross-integration provenance in a single view.** Because all 18 integrations' signals land in the same KG (`atmos_kg`), the panel can surface "this came from sentry stream `issues`, v2.2.1, with fact `affects → checkout-service`" alongside a jira or stripe citation in the same format. No per-integration code path is needed; the panel is integration-agnostic by design.

**Accessibility and production polish.** Escape key dismissal, `role="dialog"`, `aria-label`, focus-visible ring on the close button, `prefers-reduced-motion` compliance, and keyboard-navigable `CitationChip` buttons (`onKeyDown Enter/Space`) make this suitable for enterprise PM users who may use keyboard navigation or screen readers.

---

## Website angle

- **"Every claim has a source, one click away."** The AI investigator cites its evidence with `[F1]`, `[E3]` tokens inline in the answer; clicking any one slides open the exact KG node — original text, integration, stream, NLI-verified facts — that grounded that specific sentence. No summaries, no paraphrases: the raw record.
- **"The hallucination firewall, made visible."** This is the user-facing proof of the backend's grounding guarantee. Every edge in the knowledge graph carries a provenance receipt (source signal id + evidence span + NLI score); the panel surfaces that receipt on demand, so PMs can audit the reasoning chain without touching a database.
- **"Cross-tool traceability in one drawer."** A single case file may cite a Sentry error, a Jira ticket, a Stripe charge, and a GitHub commit; the panel renders each in a consistent format that shows which of the 18 integrated tools it came from and the exact stream within that tool.
