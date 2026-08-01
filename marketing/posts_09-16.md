# Posts 9–16 · Days 8–15 · ACT II — THE COMPANY BRAIN

Format: X / Twitter · founder first-person · ≤280 chars body. All 8 are screen recordings.

> **Act II's job:** earn the right to make the Act III claim. Nobody believes "it found the root cause" until they believe the graph underneath is real. So this act is almost entirely *showing the plumbing* — and the plumbing is the moat.

> **Recording defaults** — 1440×900, dark theme, chrome hidden, type on camera (never paste). Workspace `atmosphor`. Cursor already in position when recording starts.

---

## POST 9 — DAY 8 — "Connect. Test. Live."

**COPY** *(229 chars)*
```
Most tools say "connected" the second you paste a key.

Ours makes one real authenticated call to the actual API and tells you what came back.

Connection live. Credentials rejected. Couldn't reach the API.

You find out now, not at 2am.
```

**VIDEO — REC, 14s.**

**SETUP** — Integrations → Connect & Sync → catalog. Pick a connector that is **not** yet connected. Have a valid key on the clipboard (pasting a *credential* is fine — nobody types an API key on camera).

**SCRIPT**
- `0–2s` — Catalog grid. Click the disconnected card.
- `2–5s` — Click **Connect**. The credentials form opens — note it's built from that tool's own required fields, not a generic box.
- `5–8s` — Paste the key. The field masks it. Click save.
- `8–11s` — Click **Test**.
- `11–14s` — The verdict lands. **Hold on it 3s.** Cut.

**CUT ON** — the live-connection verdict, card badge now reading connected.

> Use a connector with a fast API (Jira or Sentry). If Test takes >3s, trim the wait — but never fake the verdict.

---

## POST 10 — DAY 9 — "You pick the fields. Not us."

**COPY** *(251 chars)*
```
Every ETL tool decides what to pull for you, then hides the list.

We show you the whole field tree — every nested field, with how often it's actually populated.

Tick what you want. Leave the rest.

Your graph shouldn't be full of columns nobody fills.
```

**VIDEO — REC, 15s.**

**SETUP** — Open a connected integration → **Field mapping** tab → expand one stream with a deep nested object (Jira `issues` is the best: 120 leaf fields).

**SCRIPT**
- `0–3s` — The field tree, collapsed. Fill-rate bars visible down the right.
- `3–7s` — Expand a nested object (click the parent). Children cascade open. **This is the shot** — hold while it expands.
- `7–10s` — Untick two fields. Watch the parent checkbox go to its indeterminate state.
- `10–13s` — Scroll to a field carrying an **ID** or **CURSOR** badge. Pause on it.
- `13–15s` — The selected-count chip updates. Cut.

**CUT ON** — the selected-count chip.

> The tri-state checkbox and the fill-rate bars are the two things no competitor screenshot has. Make sure both are legible.

---

## POST 11 — DAY 10 — "Synced ≠ answerable"

**COPY** *(263 chars)*
```
Syncing your tools gives you a pile of records.

It does not give you anything that can answer a question.

So there's a button. It runs 15 stages — dedup, embed, route, extract, verify, resolve, write, cluster.

Then your data can be reasoned over.

Watch it run.
```

**VIDEO — REC, 15s.**

**SETUP** — Integrations → **Run the AI Brain** panel, before a run. The raw-record count is on screen.

**SCRIPT**
- `0–3s` — The panel header and the raw record count. Hold.
- `3–5s` — Click **Run AI Brain**.
- `5–13s` — Stage rows begin streaming, each reporting its own real numbers. **⚡ SPEED-RAMP 10–15×** — a full run is minutes. Let 6–8 stage names be readable as they pass.
- `13–15s` — Land on the final stage complete. Cut.

**TYPE EXACTLY** — nothing.

**CUT ON** — the completed stage list, graph counts visible.

> Each stage reports its **real** emitted stats, not a generic word — that's the credibility. Do not crop the numbers out to make it look tidier.

---

## POST 12 — DAY 11 — "Duplicates die here"

**COPY** *(257 chars)*
```
The same incident arrives four times. Slack thread, Jira ticket, Zendesk ticket, Sentry issue.

Count them and you'll think it's four times worse than it is.

Four dedup passes run before anything reaches the graph — exact, then near, then meaning.

Volume is not evidence.
```

**VIDEO — REC, 13s.**

**SETUP** — Integrations → scroll to **"Watch one record flow through the brain"** → hit the refresh control until you land on an example whose dedup stage shows a real collapse.

**SCRIPT**
- `0–3s` — The trace panel header, the example's source integration logo visible.
- `3–8s` — Scroll slowly to the dedup stage card. It shows **in** and **out** — and the `feeds the next stage ↓` connector below it.
- `8–11s` — Pause on the in/out pair. That contrast *is* the post.
- `11–13s` — Cut.

**CUT ON** — the dedup stage card, in/out both in frame.

> If the rolled example has a boring dedup stage, click refresh for a new one. Roll until it's a good example — the panel is designed for exactly that.

---

## POST 13 — DAY 12 — "Three tools. One customer."

**COPY** *(248 chars)*
```
Stripe knows them as "Acme Corp".
Zendesk knows them as acme.com.
Jira knows them as a reporter's email.

Three tools that have never heard of each other.

We resolve all three into one entity — and show you every mention we merged, so you can check the work.
```

**VIDEO — REC, 14s.**

**SETUP** — Data section → **Entities** tab → open an entity that resolved from several mentions. Detail drawer open.

**SCRIPT**
- `0–3s` — Entities tab, list visible, mention counts down the column.
- `3–6s` — Click an entity with a high mention count. Drawer slides in.
- `6–11s` — Scroll the drawer to **resolved-from mentions**. Hold. Each mention shows which tool it came from — that's the shot.
- `11–14s` — Click one neighbour to jump to the connected record. Cut.

**CUT ON** — the neighbour record, opened from the entity.

> The auditability is the whole claim. If the mention list is short, pick a different entity — a customer or a version resolves from the most.

---

## POST 14 — DAY 13 — "Topics nobody typed"

**COPY** *(266 chars)*
```
Nobody sits down and tags ten thousand records.

So we don't ask you to.

Records that mean the same thing land near each other in vector space, and the clusters fall out on their own. The names are lifted from phrases already in your own text.

Nothing invented. Nothing typed.
```

**VIDEO — REC, 13s.**

**SETUP** — Data → **Topics** tab. Open a topic with a clearly readable name and real members.

**SCRIPT**
- `0–3s` — The topics list. Several topic names visible at once. Hold — the names doing the work is the point.
- `3–6s` — Click one. Drawer opens.
- `6–10s` — Scroll to the keywords and the member list. Members are from **different integrations** — make sure that's visible in frame.
- `10–13s` — Cut.

**CUT ON** — the member list showing mixed source tools.

> Pick a topic whose members span at least 3 different tools. A single-tool topic proves nothing.

---

## POST 15 — DAY 14 — "Four links. Only two may assert."

**COPY** *(271 chars)*
```
Two records mentioning the same version is a fact.

Two records that "read similar" is a hunch.

We store both — and only let the facts carry an argument. Similarity and timing rank what to look at next. They're never allowed to be the evidence.

Most RAG systems don't draw that line.
```

**VIDEO — REC, 12s.**

**SETUP** — Data → graph view, or a node detail drawer showing inbound/outbound neighbours with their edge types.

**SCRIPT**
- `0–3s` — A node detail drawer, neighbour list visible with edge-type labels.
- `3–8s` — Scroll the neighbour list slowly so several **different** edge types pass through frame.
- `8–12s` — Stop on a hard link. Click through to the neighbour. Cut.

**CUT ON** — the neighbour record opened via a hard link.

> The edge-type labels must be readable. This is a nuance post — if the labels aren't legible the copy has nothing to land on.

---

## POST 16 — DAY 15 — "This is your company"

**COPY** *(214 chars)*
```
This is not a demo dataset.

It's one company's tools — every record, every entity, every cluster — as one graph.

I still open it just to look at it.

Then I click a node and it tells me what it's connected to.
```

**VIDEO — REC, 15s.** The beauty shot of Act II. Give it the most care of any video this week.

**SETUP** — Data → **graph** tab, full graph loaded and settled, zoomed to fit. Wait for the loader to finish — never record the solve.

**SCRIPT**
- `0–4s` — The settled full graph, still. **Do not move.** Let it be looked at.
- `4–8s` — Slow zoom in (scroll, smooth, one motion) until logos resolve on the nodes.
- `8–12s` — Click a node. Its neighbours highlight, the rest dims.
- `12–15s` — Detail drawer opens. Hold. Cut.

**TYPE EXACTLY** — nothing.

**CUT ON** — the node detail open, highlighted neighbourhood behind it.

> ⚠️ The graph pins every node after solving, so nothing drifts once it's settled — start recording **after** the loading bar clears and the picture is completely still. A wobbling graph reads as unfinished software.

---

### Batch 2 self-check
- Char counts: 229 / 251 / 263 / 257 / 248 / 266 / 271 / 214 — all under 280. Median 252.
- 8 of 8 are REC. **Shoot these in one session** — all live in Integrations and Data, and the graph only has to load once.
- Posts 12 and 18 both use the record-trace panel; roll for different examples so the two videos don't look identical.
