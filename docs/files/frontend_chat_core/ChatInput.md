# ChatInput.js — Composer bar that gates every query entering the RJR investigator

**Location:** `frontend/components/ChatInput.js` · **Subsystem:** Frontend · Chat & Investigation Core UI · **~177 lines** · **Next.js frontend** (React client component, runs in the browser)

---

## What it is

`ChatInput` is the message composer that sits at the bottom of every chat view. It is the entry gate for all user queries: casual follow-ups, scoped lookups, and full "why is X happening?" investigations that trigger the backend RJR pipeline. The component enforces hard character limits, reads multi-file attachments (images, PDFs, text/code), surfaces a live context-window meter and a reasoning-effort selector, and is deliberately disabled while any investigation or stream is running — preventing double-submission to the costly SSE pipeline. It is the one place in the UI where user intent transitions to the backend investigator.

---

## Where it sits

**Rendered by:** `frontend/app/page.js` — instantiated in two places: the empty-stage centered composer (`!hasContent` branch) and the persistent footer composer inside the scrollable chat column. Both receive the same props from the `App` root component.

**Props it receives:**
- `onSend(text, attachments)` — fires into `page.js`'s `sendMessage`, which calls `runInvestigation` (SSE) or `runChat`; the attachment array rides alongside the query.
- `disabled` — set to `true` while `isThinking || isStreaming || !!liveInv || !!liveViz?.running`; blocks re-submission while a run is live.
- `tokenBudget` — passed to the embedded `ContextMeter`; sourced from `GET /api/chat/threads/{id}/budget` via `lib/chatApi.getTokenBudget`.
- `effort` / `onEffortChange` — passed to the embedded `EffortSelector`; the selected level (`low/med/high/extra/max`) is carried forward to the investigation request.

**Child components it mounts:**
- `ContextMeter` (`components/ContextMeter.js`) — token-budget progress bar + breakdown popover; only renders when `tokenBudget` is non-null.
- `EffortSelector` (`components/EffortSelector.js`) — five-level reasoning effort toggle (`low/med/high/extra/max`); only renders when `onEffortChange` is provided.

**Calls nothing directly on the backend** — all backend interaction is delegated upstream through the `onSend` callback.

---

## Code walkthrough

### Module-level constants (lines 8–9)

```js
const MAX_SOFT = 8000;
const MAX_HARD = 10000;
```

Two-tier length gate. `MAX_SOFT` (8,000 chars) triggers the visual error state on the composer box (`composer-box--error`, red border + glow) and turns the character counter red. `MAX_HARD` (10,000 chars) is wired into the `<textarea maxLength>` attribute — the browser hard-blocks input beyond this. The gap gives the user a visible warning window before the absolute cap bites.

### `formatSize(bytes)` (lines 11–15)

Utility that formats a file size integer into a human-readable string with three tiers: raw bytes (< 1 KB), rounded kilobytes (< 1 MB), and one-decimal megabytes. Used exclusively to display the size sub-label inside each attachment chip.

### `fileKind(file)` (lines 17–21)

Classifies a `File` object into one of three string tags — `'image'`, `'pdf'`, or `'text'` — based on `file.type`. The kind tag governs the `readAttachment` branching (data URL vs text read) and the `att-chip--{kind}` CSS class applied to the chip.

### `readAttachment(file)` (lines 23–37)

Returns a `Promise` that resolves to an attachment object the backend can interpret:

```js
function readAttachment(file) {
  return new Promise((resolve) => {
    const kind = fileKind(file);
    const reader = new FileReader();
    reader.onerror = () => resolve(null);
    if (kind === 'image' || kind === 'pdf') {
      reader.onload = () => resolve({ name, size, kind, mime, dataUrl: reader.result });
      reader.readAsDataURL(file);
    } else {
      reader.onload = () => resolve({ name, size, kind: 'text', mime, text: String(reader.result || '') });
      reader.readAsText(file);
    }
  });
}
```

Images and PDFs are read as base64 data URLs (binary-safe transport). All other accepted types (`text/*`, `.py`, `.js`, `.sql`, `.csv`, `.yaml`, etc.) are read as plain text strings. `reader.onerror` resolves to `null` (not rejects), so a failed read is silently filtered out by the `.filter(Boolean)` in `onFiles`. The resulting objects are stored in the `attachments` state array and eventually passed through `onSend`.

### `ChatInput` component (lines 39–176)

**State and refs:**

```js
const [value, setValue] = useState('');
const [focused, setFocused] = useState(false);
const [attachments, setAttachments] = useState([]);
const textareaRef = useRef(null);
const fileRef = useRef(null);
```

`value` holds the current textarea string. `focused` drives the focus ring CSS class. `attachments` is the ordered array of read attachment objects accumulated before send. `textareaRef` enables direct DOM height manipulation for auto-resize; `fileRef` is the hidden `<input type="file">` element that the attach button clicks programmatically.

**`resize()` + effect (lines 46–52):**

```js
const resize = () => {
  const el = textareaRef.current;
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, 260)}px`;
};
useEffect(() => { resize(); }, [value]);
```

Each keystroke triggers a layout recalculation: `height: auto` collapses to minimum, then `scrollHeight` is read and clamped to 260 px before being written back. This gives the textarea elastic growth (1 → ~10 lines) without ever exceeding the cap. The CSS also sets `max-height: 240px` with `overflow-y: auto` as a second fallback layer.

**Re-focus effect (lines 54–56):**

```js
useEffect(() => {
  if (!disabled) textareaRef.current?.focus();
}, [disabled]);
```

When `disabled` flips from `true` → `false` (investigation or stream ends), focus automatically returns to the textarea, allowing immediate follow-up typing without a click.

**`isOverLimit` (line 58):**

```js
const isOverLimit = value.length > MAX_SOFT;
```

Boolean derived from the soft limit. Used both in the CSS class selector and to conditionally apply the `composer-count--over` class.

**`submit()` (lines 60–68):**

```js
const submit = () => {
  if (disabled) return;
  const text = value.trim();
  if (!text && attachments.length === 0) return;
  onSend(text || '(see attached files)', attachments);
  setValue('');
  setAttachments([]);
  if (textareaRef.current) textareaRef.current.style.height = 'auto';
};
```

Guards: returns immediately if `disabled` is true (running investigation); returns if both text and attachments are empty. Falls back to the literal string `'(see attached files)'` if the user sends with only attachments and no text. After `onSend` fires, state is cleared and the textarea height is reset to its collapsed state.

**`onKeyDown` (lines 70–75):**

```js
const onKeyDown = (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    submit();
  }
};
```

Standard chat-box keyboard contract: plain `Enter` submits; `Shift+Enter` inserts a newline (falls through to default browser behavior). The keyboard hint in the footer renders these exact two sequences as `<kbd>` elements.

**`onFiles` (lines 77–82):**

```js
const onFiles = async (e) => {
  const files = Array.from(e.target.files || []);
  e.target.value = '';
  const read = (await Promise.all(files.map(readAttachment))).filter(Boolean);
  setAttachments((prev) => [...prev, ...read]);
};
```

Runs all `readAttachment` calls in parallel via `Promise.all`. Resets `e.target.value` immediately so the same file can be re-attached after removal. Appends (never replaces) to the existing attachment list, allowing multi-batch selection.

**`removeAttachment(i)` (line 84):**

Filters the attachment array by index. Each chip renders an `×` button wired to this function with its index.

**`sendActive` (lines 86–87):**

```js
const hasText = value.trim().length > 0;
const sendActive = hasText || attachments.length > 0;
```

Controls whether the send button activates (`composer-send--active` = accent background). An attachments-only send (no text) is valid and active.

**Render (lines 89–176):**

The component renders a `composer-outer` wrapper → `composer` (max-width 760 px, centered) → `composer-box` (the visible card).

The `composer-box` receives three conditional CSS classes:
- `composer-box--focused` when the textarea is active (blue accent border + focus ring).
- `composer-box--disabled` when `disabled=true` (opacity 0.6, cursor `not-allowed` on textarea).
- `composer-box--error` when `isOverLimit` (red danger border + red glow), overrides the focused state.

Inside the box, four regions stack vertically:

1. **Attachment chips strip** (`composer-attachments`): conditionally rendered only when `attachments.length > 0`. Each chip shows a paperclip SVG icon, the filename (truncated to 160 px, title-tooltip for full name), the formatted size, and a remove button. Chip kind determines `att-chip--{kind}` for type-specific styling. Entry is animated with `att-in` keyframe (slide-up + fade).

2. **Textarea** (`composer-textarea`): controlled input, `rows={1}`, `maxLength={MAX_HARD}`. Placeholder toggles between `'Generating…'` (disabled) and `'Ask anything about your workspace…'` (active). The `onFocus`/`onBlur` handlers toggle the `focused` state for the focus ring.

3. **Footer** (`composer-footer`): a flex row with `flex-wrap: wrap` that contains four elements:
   - **Attach button** (`composer-attach`): 28 × 28 px icon button, programmatically clicks the hidden `<input type="file">`. The file input's `accept` attribute covers `text/*,image/*,application/pdf,application/json,application/xml,.md,.py,.js,.jsx,.ts,.tsx,.csv,.tsv,.yaml,.yml,.log,.toml,.ini,.sql,.sh,.html,.css`.
   - **`composer-controls`**: houses `ContextMeter` (if `tokenBudget` present) and `EffortSelector` (if `onEffortChange` present). These use `flex: 0 1 auto` so they can shrink but do not grow.
   - **`composer-status`**: shows the keyboard hint (`Enter send · ⇧ Enter newline`) when the input is empty and inactive; shows the character counter (`{n.toLocaleString()} / 8,000`) once the user starts typing; turns red when `isOverLimit`.
   - **Send button** (`composer-send`): 28 × 28 px icon button using the `#i-send` SVG sprite reference. Active state = accent-colored background. Disabled when `disabled || !sendActive`. Carries `aria-busy` when disabled for screen-reader announcement.

---

## Data in → Data out

**Inputs:**

| Source | Prop/State | Description |
|---|---|---|
| User keyboard | `value` state | The typed query text |
| File picker | `attachments` state | Array of `{name, size, kind, mime, dataUrl\|text}` objects |
| `page.js` | `disabled` prop | `true` while investigation/stream is running |
| `page.js` | `tokenBudget` prop | `{used, window, breakdown, source}` from `/api/chat/threads/{id}/budget` |
| `page.js` | `effort` / `onEffortChange` props | Effort level string (`low/med/high/extra/max`) |

**Outputs:**

| Target | Mechanism | Shape |
|---|---|---|
| `page.js` `sendMessage` | `onSend(text, attachments)` | `text: string`, `attachments: Array<{name, size, kind, mime, dataUrl\|text}>` |
| ContextMeter | `tokenBudget` prop forwarded | Renders live `used / window` progress bar |
| EffortSelector | `effort` + `onEffortChange` forwarded | Renders effort level picker |
| DOM | CSS class mutations | `composer-box--focused/disabled/error` control border/glow states |
| DOM | `el.style.height` | Elastic textarea grows 1–10 lines, capped at 260 px |

---

## The moat

**Double-submission prevention — the `disabled` lockout.** The investigator's SSE pipeline (R0–R11) is a 45–60 s, multi-LLM run. Allowing a second submission mid-run would fork the investigation state and produce incoherent results. `ChatInput` hard-blocks any `submit()` call while `disabled` is true. The parent simultaneously prevents overlap at the data layer (the `isThinking || isStreaming || !!liveInv` guard in `sendMessage`). Together these form a two-layer mutual exclusion: one in the input, one in the send orchestrator.

**Attachment support without a server upload round-trip.** Files are read entirely client-side via `FileReader` before being packaged into the `onSend` payload. Images and PDFs become base64 data URLs; code/text becomes plain strings. There is no upload endpoint, no S3 pre-sign, no intermediate blob storage — the attachment travels in the JSON body of the investigation request. This is the right trade-off for a PM-facing tool where attachments are typically small evidence files (a CSV export, a screenshot), not multi-MB assets.

**Soft vs hard limit design prevents LLM cost blowup.** An uncapped 50,000-character query to a hosted LLM would cost as much as a full investigation. The `MAX_SOFT = 8000` visible warning and `MAX_HARD = 10000` browser cap enforce a predictable per-query token ceiling that keeps inference costs bounded without surprising the user with a silent rejection.

**Effort tier as a cost lever.** The `EffortSelector` (five levels: Low → Max) maps to reasoning depth in the backend. A casual follow-up can be answered at "Low" effort (fast, cheap); a root-cause investigation at "High" or "Max" engages deeper jury and synthesis passes. Surfacing this in the composer — not buried in settings — gives PMs a one-click quality/speed tradeoff before they send.

**Context window visibility in the composer.** `ContextMeter` shows the exact used/free token balance (Mistral tokenizer, not an estimate) immediately before send. This is a direct anti-hallucination affordance: a user who sees the context at 92% knows prior investigation memory may be compressed, and can start a new thread rather than getting a degraded answer from a truncated context. No other PM tool in this class surfaces token pressure at the input bar.

**Accessibility without extra cost.** `aria-label` on every icon button, `aria-busy` on the send button during generation, `role="option"`/`aria-selected` on `EffortSelector` menu items, `aria-haspopup`/`aria-expanded` on the effort trigger, and keyboard-accessible focus rings are all present. These are built into the base component, not retrofitted, so they ship with zero incremental maintenance burden.

---

## Website angle

- **"One bar. Every tool."** — The Atmos chat composer routes a single typed question across 18 live integrations — Stripe, Jira, GitHub, Sentry, Datadog, Mixpanel, and more — without the user specifying which tool to query. The proof point: the R0 router decides lookup / investigation / chat and the user only types the question.

- **"No double-runs, no wasted cost."** — The composer physically locks out new submissions while an investigation is running, and a live context-window meter shows token pressure before each send, so PMs always know what they're spending before they click.

- **"Attach evidence, get grounded answers."** — Drop a CSV export or a screenshot directly into the composer; it rides alongside the query to the investigator with zero upload infrastructure. The investigation cites both the graph evidence and the attached file.
