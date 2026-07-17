# Motion Card Briefs — Index

This folder holds one brief per motion card across the Vernais marketing site: **90 motions across 12 pages** — one per vacant `.vph` visual card currently live on the site. Each subfolder is named `<slot-id>__<kebab-section-name>/` and contains a single `README.md` that pins down exactly what to build for that card — its location in the source, the card shape, the drawable inner white box in @1x/@2x pixels, the asset type (Video, UI working, or UI screen), why that form fits, and the exact product content and motion. The shared contract every README follows — sizing math, the three asset types, copy conventions, and the README template — lives in [`_SPEC.md`](./_SPEC.md); read it first. Pages below are ordered with **home** first, then alphabetically. Each row's last column is the motion's one-line intent.

> Briefs for two removed locations (`/beliefs`, `book-a-demo`'s old visual cards) were moved to [`_removed-pages/`](./_removed-pages/README.md) so the set above matches the live site exactly. 9 of those 10 are already covered by a live card; only `beliefs-04` (the 95/5 model-cost split) has no live equivalent.

## home (12)

| Slot | Folder | Type | Inner box @1x | What it shows |
|---|---|---|---|---|
| home-problem | home-problem__eight-dashboards-one-graph | Video | 1108x623 | Eight siloed dashboards collapse into one graph and a single blue causal path (commit to error to failed onboarding) lights up. |
| home-graph | home-graph__company-brain-graph-explorer | Video | 1108x623 | Dark Graph Explorer: a force-directed graph settles, entity v2.2.1 is selected, neighbours light up, and its inbound signals (sentry, github, stripe) fill the detail panel. |
| home-reason | home-reason__investigator-reasoning-stream | Video | 496x612 | The 11-stage Investigator reasoning engine streams live, resolving stage by stage from Decompose to Write case file. |
| home-inv-receipt-vis | home-inv-receipt-vis__root-cause-case-file | UI screen | 595x297 | A static dark root-cause receipt: InviteValidationError in onboarding-service v2.2.1, confidence high, measured impact and cited signals. |
| home-inv-visual | home-inv-visual__i-dont-know-honest-answer | UI screen | 595x297 | The honest-answer state: 'I have no evidence for this' over an empty zero-signal evidence list, no blue accent. |
| home-spine | home-spine__five-phase-initiative-spine | UI screen | 1108x623 | A static five-phase rail (Decide active, 52%) beside the IN-42 case-file card with child IDs resolving to status pills. |
| home-surfaces | home-surfaces__surfaces-converge-to-initiative | UI working | 617x617 | Four surfaces (Codex, Wire, Beam, Forge) route a signal, message, transcript and task into a central IN-42 initiative hub in a looping convergence. |
| home-evidence | home-evidence__evidence-travels-automatically | UI working | 724x404 | An interactive pane that swaps per selected evidence source (page, Wire message, meeting, proposed fix, completed investigation), each playing its short routing-and-landing beat. |
| home-sec-isolation | home-sec-isolation__workspace-isolation | UI working | 228x228 | Two isolated database-pair workspaces seal apart at a divider seam as a membership check ticks on an access call. |
| home-sec-encryption | home-sec-encryption__encrypted-where-it-matters | UI working | 228x228 | A credentials field scrambles into an AES-256-GCM cipher pill and a padlock snaps shut, with an Argon2id caption. |
| home-sec-signin | home-sec-signin__google-signin-hardened | UI working | 228x228 | A Continue-with-Google row runs an OAuth2 exchange (PKCE, OIDC) as a shield strokes closed and a check seals inside it. |
| home-sec-roles | home-sec-roles__roles-and-audit | UI working | 228x228 | Four timestamped audit lines stream into an immutable log under a role node, and a role badge pops as the log locks. |

## ai-brain (10)

| Slot | Folder | Type | Inner box @1x | What it shows |
|---|---|---|---|---|
| ai-brain-01 | ai-brain-01__drop-vs-cause | Video | 519x519 | Split screen: an activation rate chart dropping 38% after a deploy, then a live investigation resolving to a cited root cause at v2.2.1. |
| ai-brain-02 | ai-brain-02__resolved-into-one-graph | Video | 1108x623 | A force-directed knowledge graph where three Acme mentions from Stripe, Zendesk, and Slack collapse into one resolved Entity #e4471. |
| ai-brain-04 | ai-brain-04__investigator-timeline | Video | 1108x623 | A live R0 to R11 investigation timeline mid-run, with Node-Jury voting live and later stages queued. |
| ai-brain-05 | ai-brain-05__the-case-file | UI screen | 575x719 | A case-file document with root-cause header, ranked hypotheses with support bars, a measured-impact stat row, and inline citations. |
| ai-brain-06 | ai-brain-06__north-star-metric | UI screen | 482x516 | A tracking-metric card: Activation success rate, its formula, value 65.1 percent, and a closed-menu chip of allowed events. |
| ai-brain-07 | ai-brain-07__chat-router-lanes | UI working | 1108x623 | A chat composer sending a why question, the router scanning six lanes and settling on a routed to Deep Investigation chip. |
| ai-brain-08 | ai-brain-08__stored-vs-derived | UI screen | 1108x623 | Two panels: a stored-fact node with source span, Signal ID, confidence 0.94 and a passed NLI check, beside a greyed derived-at-query-time card. |
| ai-brain-09 | ai-brain-09__graph-explorer | UI working | 320x320 | Graph Explorer with one Entity node selected and its neighbors lighting up by integration color. |
| ai-brain-10 | ai-brain-10__data-browser | UI screen | 320x320 | Data browser: a filterable table faceted by Signal, Entity, and Topic with one row's detail drawer open. |
| ai-brain-11 | ai-brain-11__data-flow-walkthrough | UI working | 320x320 | A Signal's journey lighting up stage by stage from raw through dedup, embed, route, extract, verify, resolve to topic. |

## contact (4)

| Slot | Folder | Type | Inner box @1x | What it shows |
|---|---|---|---|---|
| contact-02 | contact-02__general-door | UI screen | 505x505 | Vernais unified Inbox thread routed from hello@atmosphor.com, General tag active, static. |
| contact-03 | contact-03__sales-demo-door | UI screen | 505x505 | Vernais pipeline deal card for Northwind Trading pilot, blue accent walkthrough scheduled. |
| contact-04 | contact-04__support-door | UI screen | 505x505 | Vernais support ticket IN-42 in progress, High priority, 2h SLA, static. |
| contact-05 | contact-05__security-door | UI screen | 505x505 | Vernais Trust Center panel: vuln VDR-2025-014, isolation model Entity #e4471, SOC 2 badge. |

## external-scraping (5)

| Slot | Folder | Type | Inner box @1x | What it shows |
|---|---|---|---|---|
| external-scraping-01 | external-scraping-01__old-way-chaos-to-turn | Video | 1108x623 | Chaos wall of 40 tabs and a sticky-note brief collapses into one clean Vernais chat turn that folds into the Company Brain graph. |
| external-scraping-02 | external-scraping-02__conversation-not-config | Video | 535x669 | A scripted chat thread: request, then tappable pages/depth cards, then a public-vs-paid confirm card, then a running status widget. |
| external-scraping-04 | external-scraping-04__real-sources-not-junk | UI working | 1108x623 | A gathered-sources table grouped by type with quality-signal bars, where one flagged noise domain strikes through and drops out. |
| external-scraping-05 | external-scraping-05__live-status-widget | UI working | 625x625 | A dark running-scrape status widget with Items/Pages/Sources counts ticking up and a recent-activity feed streaming new pages in. |
| external-scraping-07 | external-scraping-07__joins-your-brain | UI screen | 617x617 | An answer card citing external scraped reviews and internal Zendesk/Stripe data side by side, external EXT-tagged blue, internal INT-tagged grey. |

## integrations (6)

| Slot | Folder | Type | Inner box @1x | What it shows |
|---|---|---|---|---|
| integrations-06 | integrations-06__connect-and-shared | UI screen | 320x320 @1x (Connect) · 508x508 @1x (Shared) | Reused: the connector credential form (GitHub token / Zendesk API key+subdomain) in the dark lifecycle, and a light shared-connection panel where one Stripe connection fans to three workspace tiles behind a sealed data wall. |
| integrations-03 | integrations-03__test-connection | UI screen | 320x320 | Dark test-results panel showing the three connection outcomes as a fixed set: reachable and accepted (live), credentials rejected, and a server or network error. |
| integrations-04 | integrations-04__choose-fields | UI working | 320x320 | Dark recursive field tree for Figma comments with a tri-state parent checkbox cascading selection up and down, fill-rate bars, and ID/CURSOR/DOC badges (user.avatar_url at 0% fill). |
| integrations-07 | integrations-07__sync-projection | Video | 320x320 | Dark clip of Figma comments syncing: raw records stream in, get projected down to id/message/created_at plus pk and cursor, and land as graph nodes while the counter climbs to 218. |
| integrations-08 | integrations-08__disconnect | UI working | 320x320 | Dark two-beat loop: a Figma connection chip greys out and its cursors reset, while the already-synced Signals and Entities in the graph below stay lit and unmoved. |
| integrations-09 | integrations-09__purge | Video | 320x320 | Dark clip of a full-forget purge on Zendesk: raw payloads, Signals, and graph nodes/edges delete across both databases in sequence while shared Entities other tools still touch remain resolved. |

## live-chat (5)

| Slot | Folder | Type | Inner box @1x | What it shows |
|---|---|---|---|---|
| live-chat-01 | live-chat-01__workspace-is-the-server | UI screen | 1108x623 | Static high-fidelity shot of the full three-pane Wire app: category sidebar, active #onboarding-team channel with threads and reactions, member presence rail. |
| live-chat-02 | live-chat-02__message-becomes-evidence | Video | 1108x623 | A tagged chat message is read, correlation-scored, and morphs into a Validate card stamped related, is_solution, IN-14-S3 with the author avatar carried through. |
| live-chat-04 | live-chat-04__e2ee-ai-blind-dm | UI screen | 519x519 | Static light DM card: header with a green end-to-end encrypted lock badge, ciphertext rows, and a Not readable by the AI note. |
| live-chat-05 | live-chat-05__trapped-vs-routed | Video | 1108x623 | Split comparison: a thumbs-up message dead-ends in the scroll on the left while the same tagged message travels Validate to Decide to a task on the board on the right. |
| live-chat-06 | live-chat-06__five-phase-spine | UI working | 456x456 | Compact five-phase spine rail where a Wire chip pulses two feeds into Validate and Decide, tinting those phases blue in a clean loop. |

## pages (11)

| Slot | Folder | Type | Inner box @1x | What it shows |
|---|---|---|---|---|
| pages-02 | pages-02__familiar-surface | UI working | 503x503 | A dead PRD file converts into a tagged, classified Signal (IN-42) that slides into the Validate lane. |
| pages-03 | pages-03__editor-block-types | UI screen | 229x229 | Static palette of block-type chips: Heading, Callout, Toggle, Quote, Code, Board, Math, Synced, Embed, Comment. |
| pages-04 | pages-04__editor-database-views | UI working | 229x229 | A view switcher flips one Signals dataset across Table, Board, Gallery, and List. |
| pages-05 | pages-05__editor-subpages | UI screen | 229x229 | Static subpage tree: Product spec with Onboarding, Invite engine, and Edge cases nested inside. |
| pages-06 | pages-06__editor-synced-blocks | UI working | 229x229 | Edit one synced block and its linked twin updates in sync via a pulsing chain link. |
| pages-07 | pages-07__editor-embeds-math | UI screen | 229x229 | Static frame: an unfurled link card stacked above a rendered KaTeX equation block. |
| pages-08 | pages-08__editor-comments-backlinks | UI screen | 229x229 | Static comment bubble with an @mention and a 3 backlinks meta line. |
| pages-09 | pages-09__editor-templates | UI screen | 229x229 | Static row of template starter cards: PRD, Meeting, Research. |
| pages-10 | pages-10__editor-keyboard-first | UI working | 229x229 | Type slash, the block menu opens and the highlight moves across Board, Callout, Synced block. |
| pages-11 | pages-11__ai-in-the-doc | UI working | 609x609 | Highlight a doc line, the Ask Vernais popover offers Tighten/Expand/Rewrite, and the suggestion lands in place. |
| pages-14 | pages-14__live-initiative-block | UI working | 609x609 | A weekly-update doc with a live IN-42 Activation drop block: five-phase rail at Decide, 34 signals, 3 hypotheses, source-mix bar. |

## security (10)

| Slot | Folder | Type | Inner box @1x | What it shows |
|---|---|---|---|---|
| security-01 | security-01__why-this-page-exists | UI screen | 503x503 | A Vernais answer card with its receipt: activation-rate claim, a Sentry source chip, a blue high-confidence pill, and a passed NLI gate check. |
| security-02 | security-02__facts-in-causality-out | UI screen | 456x456 | Stored vs not-stored ledger: a grounded Signal-to-Entity resolution and a TEMPORAL_NEAR edge are stored; the caused-by conclusion is ghosted, computed on demand. |
| security-03 | security-03__closed-menu-metric-lock | UI screen | 504x504 | An allowed-events menu with on-menu event rows, an off-menu pick struck out, and a blue grounded-default fallback row. |
| security-04 | security-04__confidence-gate | UI working | 504x504 | A short loop: a causal claim hits the NLI gate, is flagged not entailed, and its confidence pill caps from high to medium. |
| security-05 | security-05__says-i-dont-know | UI screen | 1108x623 | Two answer cards side by side: a cited high-confidence answer backed by 56 events, and an honest no-evidence refusal, both correct behavior. |
| security-06 | security-06__data-isolation-wall | UI screen | 1108x623 | Two sealed workspace tiles, each with a locked knowledge-graph db and operational db, walled apart and bridged only by a blue Integrations chip. |
| security-07 | security-07__argon2id-passwords | UI screen | 228x228 | Icon badge: Argon2id memory-hard password hashing with a timing-equalized, constant-time login path. |
| security-08 | security-08__session-tokens | UI screen | 228x228 | Icon badge: an opaque session token in an HttpOnly, Secure, SameSite cookie, stored only as a SHA-256 hash. |
| security-09 | security-09__aes-256-gcm-at-rest | UI screen | 228x228 | Icon badge: AES-256-GCM encryption at rest protecting integration credentials and chat content. |
| security-10 | security-10__google-sign-in | UI screen | 228x228 | Icon badge: Google Sign-In hardened with OAuth 2.0, PKCE, and OIDC. |

## team (2)

| Slot | Folder | Type | Inner box @1x | What it shows |
|---|---|---|---|---|
| team-02 | team-02__the-founders | UI screen | 281x281 | Real founder headshot of Jay Patil, Co-founder, square portrait filling the inner box. |
| team-03 | team-03__the-founders | UI screen | 281x281 | Real founder headshot of Arya Mahadik, Co-founder, matched to the Jay portrait as a set. |

## tickets (11)

| Slot | Folder | Type | Inner box @1x | What it shows |
|---|---|---|---|---|
| tickets-01 | tickets-01__the-old-way | UI screen | 530x530 | Split frame: a dead empty Jira Create form (blinking caret) versus an Vernais board that already wrote five typed Task cards threaded to Case IN-42. |
| tickets-02 | tickets-02__decompose-to-board | Video | 456x456 | Solution IN-42-S1 decomposing: it fans out and three typed Tasks (T1 tech, T2 design, T3 tech) drop in with titles, type tags, and first stages. |
| tickets-03 | tickets-03__code-work-ladder | UI screen | 320x320 | The tech state machine as a labeled ladder: Branch, PR, Merged, Verifying (blue, gated), Done. |
| tickets-04 | tickets-04__design-work-ladder | UI screen | 320x320 | The design state machine as a labeled ladder: Draft, Review (blue), Approve, Done, with no engineering gates. |
| tickets-05 | tickets-05__non-tech-flow | UI screen | 320x320 | The lighter non-tech flow as a labeled ladder: Draft, In progress (blue), Ship, intentionally simpler than the tech ladder. |
| tickets-06 | tickets-06__workflows-editor | UI working | 1108x623 | The Workflows editor node canvas: drag the Verifying node, open the color picker, pick the blue swatch, and the stage recolors. |
| tickets-08 | tickets-08__act-board-and-plan | Video | 1108x623 | The Act view: a gate badge ticks to Verifying, a card drags across stage columns, then the Gantt tab crossfades in with capacity-aware dependency bars. |
| tickets-09 | tickets-09__assign-best-person | UI working | 538x538 | Assignee panel for IN-42-T3: fit bars fill and scores count up to Priya Rao 0.88 and Marcus Lee 0.71, with plain-language why lines fading in. |
| tickets-10 | tickets-10__github-dev-panel | Video | 538x538 | The GitHub dev panel self-advancing IN-42-T3: branch created, 30 commits, PR #218 flips to MERGED, build passes, and the Task steps to Verifying. |
| tickets-11 | tickets-11__sentry-verifying-gate | UI screen | 538x538 | The Sentry verifying gate for IN-42-T3: a soak window pinned to deploy v2.2.1 with 46h left and a strong match on InviteValidationError across 7,267 events and 150 users. |
| tickets-13 | tickets-13__lineage-ribbon | UI screen | 456x456 | The lineage ribbon across the top of a Task: IN-42-T3 to Solution IN-42-S1 to Hypothesis IN-42-H1 to Investigation to the Case file (evidence terminus in blue). |

## virtual-meet (7)

| Slot | Folder | Type | Inner box @1x | What it shows |
|---|---|---|---|---|
| virtual-meet-02 | virtual-meet-02__three-tools-vs-one-surface | Video | 1108x623 | Three static standalone-tool lanes vs the Vernais lane that hosts, transcribes, and routes the finding onto Initiative IN-42. |
| virtual-meet-03 | virtual-meet-03__calendar-one-click | UI working | 526x526 | Calendar week view with an expanded Onboarding sync event; cursor clicks the blue Start meeting button and a LiveKit room flashes live. |
| virtual-meet-04 | virtual-meet-04__live-transcription | UI working | 526x526 | A dark meeting-in-progress panel with a pulsing record dot and speaker-labeled transcript lines streaming in word by word. |
| virtual-meet-05 | virtual-meet-05__transcript-to-signal | Video | 456x456 | Transcript collapses into a correlated, classified Signal (kind=transcript) that lands in IN-42's Validate phase tagged Built. |
| virtual-meet-06 | virtual-meet-06__summary-page-writes-itself | UI screen | 530x530 | A static Codex document titled Onboarding sync 2026-07-05 with Decisions, Action Items, Topics pills, and an embedded live initiative dashboard. |
| virtual-meet-07 | virtual-meet-07__right-people-in-room | UI working | 526x526 | Meeting setup panel with linked IN-42 chip and reporter/owner rows; clicking the owner's Add button turns the row green Added. |
| virtual-meet-08 | virtual-meet-08__why-connected-record | UI screen | 483x377 | A static IN-42 detail hub whose Linked evidence panel shows the meeting, Codex summary page, and transcript Signal all pointing back to it. |

## workflow (7)

| Slot | Folder | Type | Inner box @1x | What it shows |
|---|---|---|---|---|
| workflow-02 | workflow-02__three-copies-vs-one-spine | UI working | 513x513 | Three tool copies flip to stale while the one live Vernais spine (IN-42) stays grounded. |
| workflow-05 | workflow-05__identify-problem-and-clusters | UI working | 1108x623 | Identify view: AI problem statement, related vs dashed noise clusters, and source-mix bars filling by integration and outcome. |
| workflow-06 | workflow-06__validate-hypotheses-and-metric | UI working | 1108x623 | Validate view: a new signal streams into the cosine ledger, tags related, and nudges the leading hypothesis IN-42-H1 beside the candidate-metric math card. |
| workflow-07 | workflow-07__decide-solution-cards | UI screen | 1108x623 | Decide board: two solution cards (IN-42-S1 default, IN-42-S2 from a meeting) with supports/contradicts evidence, S1 marked current in blue. |
| workflow-08 | workflow-08__act-kanban-gantt-assign | Video | 1108x623 | Act run: solution decomposes into typed tasks, Gantt schedules them, and a merged git branch auto-advances IN-42-T1 while the ranked-teammate drawer resolves. |
| workflow-09 | workflow-09__measure-lock-and-sparkline | UI working | 1108x623 | Measure view: the metric locks a 42% immutable baseline and the outcome sparkline climbs to a 68% latest reading. |
| workflow-11 | workflow-11__spine-fully-lit | UI working | 575x575 | The completed IN-42 spine lighting up in sequence across Identify, Validate, Decide, Act, Measure on one thread. |

---

**Totals:** 90 motions across 12 pages — 18 Video, 41 UI screen, 31 UI working. (10 briefs for removed pages archived in `_removed-pages/`.)
