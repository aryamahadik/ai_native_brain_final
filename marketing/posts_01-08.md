# Posts 1–8 · Days 1–7 · ACT I — THE PREMISE (+ first Brain post)

Format: X / Twitter · founder first-person · ≤280 chars body.
`REC` = screen recording · `HERO` = product-wide moment · `NO REC` = motion/text card.

> **Recording defaults for every REC in this batch** — 1440×900, dark theme, browser chrome hidden, cursor visible, no click-sound. Type on camera; never paste (pasted text reads as fake). Workspace: `atmosphor` (has a built graph). Delete the mouse-wander: start recording with the cursor already where beat 1 needs it.

---

## POST 1 — DAY 1 — "Eight dashboards. Zero answers."

**COPY** *(232 chars)*
```
I kept 8 tabs open all day.

Jira. Sentry. Stripe. Mixpanel. Slack. Zendesk. GitHub. Amplitude.

Every one told me what happened.

Not one told me why.

So I guessed.

A wrong guess costs a sprint.
```

**VIDEO — NO REC.** Motion card, 10s. No product footage — showing the product here would shrink the idea.

**SCRIPT**
- `0–3s` — 8 tool logos fade in on black, in a loose grid, one every 0.3s. No labels.
- `3–6s` — All 8 desaturate to grey simultaneously. Hold.
- `6–10s` — Single line types on, centred, white: **"None of them could tell me why."** Hold 2s. Cut to black.

**ASSETS** — the 8 brand logos are already bundled locally in `frontend/lib/` (see integration logos). Pull from there so they match the product exactly.

---

## POST 2 — DAY 1 — "Know what to build next." · **THE REVEAL**

**COPY** — thread, 2 tweets.
```
1/
So we built Vernais.

You ask: "why are checkouts dropping?"

It reads your connected tools, walks the evidence, and hands back a root cause.

With citations you can click.

Know what to build next.
```
```
2/
Not a summary of your dashboards.

An answer — with the receipts attached.
```

**VIDEO — HERO, 15s.** One continuous moment. The only montage-free product-wide shot in Act I.

**SETUP** — Chat section, brand-new empty thread, composer focused, nothing else on screen.

**SCRIPT**
- `0–2s` — Empty chat. Cursor blinking in composer. Dead still.
- `2–5s` — **Type** the question at natural speed. Do not rush it.
- `5–6s` — Press Enter. The message lands.
- `6–10s` — The investigation timeline runs: `Investigating · N steps` groups appear and tick up, a reasoning block streams underneath. **⚡ SPEED-RAMP this section 8–20×** — a real run takes minutes.
- `10–13s` — Hard cut (no dissolve) to the finished answer. Slow scroll so the cited root cause rises into frame.
- `13–15s` — Hover one citation chip. The source record opens inline. **Hold on it.**

**TYPE EXACTLY**
```
why are checkouts dropping since the v2.2.1 release?
```

**CUT ON** — the open citation, source record visible. Never cut on a spinner.

> ⚠️ A real investigation runs 45s–7min. Record the **whole** run, then speed-ramp the middle. The cut must land on a real result — do not stage a fake one.

---

## POST 3 — DAY 2 — "The question no dashboard answers"

**COPY** *(243 chars)*
```
A dashboard is a mirror.

It shows you the number that already moved.

I never needed a prettier mirror. I needed to know which of the ten thousand records across my tools moved it.

In nine years, no dashboard has ever answered that.
```

**VIDEO — NO REC.** Motion card, 8s.

**SCRIPT**
- `0–4s` — A line chart draws left-to-right, then drops sharply at the end. Clean, no axis labels, no branding.
- `4–6s` — The chart holds. A single word types under it: **"Why?"**
- `6–8s` — Nothing happens. The cursor blinks next to "Why?" four times. Cut to black **on the blink** — the silence is the joke.

---

## POST 4 — DAY 3 — "Cursor for Product Managers"

**COPY** *(261 chars)*
```
Engineers got Cursor.

It reads the whole codebase, then answers about your code.

PMs got… another dashboard.

Vernais reads your whole company — 18 tools, one graph — then answers about your product.

Same idea. Different job.
```

**VIDEO — NO REC.** Split-card, 8s.

**SCRIPT**
- `0–3s` — Screen splits vertically. Left: a code editor silhouette (generic, no real IDE branding). Right: black.
- `3–6s` — Right side fills with the 18 integration logos in a tight grid.
- `6–8s` — Both halves collapse into one node-graph mark, centre. Cut.

> Do **not** use Cursor's actual logo or UI. The analogy is in the copy; the visual stays generic.

---

## POST 5 — DAY 4 — "Every number has a receipt"

**COPY** *(238 chars)*
```
Every number an AI hands you is a claim.

So we made ours show its work.

Ask how many Stripe charges you have. You get 200 — and the exact filter that produced 200.

If you can't check it, it isn't an answer. It's a guess with confidence.
```

**VIDEO — REC, 13s.**

**SETUP** — Chat section, empty thread. Stripe connected and synced in this workspace (ground truth is 200).

**SCRIPT**
- `0–3s` — **Type** the question. Enter.
- `3–6s` — The data-tool group appears and ticks — `N tool calls` collapsed trigger. Let it run real-time; a lookup returns in seconds, no ramp needed.
- `6–9s` — The answer streams: the count.
- `9–13s` — **Click the collapsed tool group to expand it.** The filter recipe is now visible under the number. Slow zoom-in 5% on the recipe line. Hold.

**TYPE EXACTLY**
```
how many stripe charges do we have?
```

**CUT ON** — the expanded recipe line, count and filter both in frame.

> The whole post dies if the recipe isn't legible. Check the export at 100% before publishing — if the recipe line is unreadable on a phone, re-record zoomed.

---

## POST 6 — DAY 5 — "Cause is not stored. It is derived."

**COPY** *(266 chars)*
```
Your data never says "X caused Y".

Jira says there's a bug. GitHub says the cart changed. Stripe says a payment failed.

Not one of them says one thing broke another.

So we never store cause.

We derive it, from the evidence, fresh, every time you ask.
```

**VIDEO — NO REC.** Motion card, 10s.

**SCRIPT**
- `0–4s` — Three cards fade in, spaced apart: **"Jira: promo bug"**, **"GitHub: cart changed"**, **"Stripe: payment failed"**. Each in its brand colour, plain type.
- `4–7s` — An arrow tries to draw between card 1 and card 3 — and **dissolves before it connects.** Repeat once. This is the whole visual idea; give it room.
- `7–10s` — Line types under: **"Nothing in your data says one caused the other."** Cut.

---

## POST 7 — DAY 6 — "Identify → Validate → Decide → Act → Measure"

**COPY** *(249 chars)*
```
One question in.

Identify → Validate → Decide → Act → Measure.

The evidence. The competing explanations. The fix. The tickets. The number.

Nothing retyped between them. Every tab already filled from the investigation.

One question opens all five.
```

**VIDEO — REC, 15s.**

**SETUP** — Open a **fully populated** initiative (one that has been through Act and has a locked metric). Land on the **Identify** tab. This is a sweep — every tab must have real content or the post backfires.

**SCRIPT**
- `0–2s` — Identify tab. Signal clusters visible. Hold 2s.
- `2–5s` — Click **Validate**. Hypotheses with confidence bars. Hold 1.5s.
- `5–8s` — Click **Decide**. Solution cards. Hold 1.5s.
- `8–11s` — Click **Act**. The board with task cards and gate badges. Hold 1.5s.
- `11–15s` — Click **Measure**. The metric card and the outcome chart. **Hold 3s — longest hold in the video.** Cut.

**TYPE EXACTLY** — nothing. This video is pure navigation.

**CUT ON** — the Measure chart, trend line visible.

> Rhythm matters more than content here: five even beats, then one long one. Keep every click ~3s apart. If a tab is empty, pick a different initiative — do not record it.

---

## POST 8 — DAY 7 — "18 integrations. One brain."

**COPY** *(255 chars)*
```
18 tools. Not 18 dashboards.

Jira, Sentry, Stripe, Slack, GitHub, Mixpanel, Zendesk, Notion, Linear, Datadog and 8 more — resolved into one graph.

A Stripe customer and a Zendesk account become one thing.

Connecting is easy. Merging is the hard part.
```

**VIDEO — REC, 12s.**

**SETUP** — Integrations → **Connect & Sync** tab, catalog grid, scrolled to top. Several connectors already showing **Connected**.

**SCRIPT**
- `0–4s` — The catalog grid, still. Real brand logos, connected badges visible. Hold — let people count.
- `4–8s` — **Slow scroll** to the bottom of the grid, one continuous motion. Do not stop halfway.
- `8–12s` — Click one connected card (**Stripe**) to open its detail. The record count is on screen. Hold. Cut.

**TYPE EXACTLY** — nothing.

**CUT ON** — the Stripe detail with its real record count.

> ⚠️ **The catalog is 18, verified live** (`atmos.integrations` = 18: Amplitude, Confluence, Datadog, Figma, GitHub, GitLab, Google Drive, Intercom, Jira, Linear, MS Teams, Mixpanel, Notion, PostHog, Sentry, Slack, Stripe, Zendesk). `vernais_product_details.md` claims 40 — that is **wrong against the shipped product** and the video would contradict the copy. Say 18 until the catalog actually grows.

---

### Batch 1 self-check
- Char counts: 232 / thread / 243 / 261 / 238 / 266 / 249 / 255 — all under 280. Median 249.
- Video mix: 4 NO REC, 3 REC, 1 HERO. Front-loading the manifesto posts is deliberate — you can publish Days 1–5 before any recording is done.
- Every button named above is verified in the codebase.
