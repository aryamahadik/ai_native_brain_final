// AUTO-GENERATED CONTENT — the Help & docs corpus.
//
// Every page here was written against the real code and then fact-checked against
// it by a second pass. Where CLAUDE.md and the code disagreed, the CODE won.
//
// THE BLOCK DSL — every type below has a case in HelpPage.js blockHtml(). A type
// with no case renders NOTHING, so do not invent one here without adding it there.
//
//   ["h2", text] ["h3", text] ["p", text] ["quote", text] ["rule"]
//   ["list", [items]]
//   ["cols", [[term, def], ...]]
//   ["callout", "tip"|"note"|"warn"|"accent"|"info", text]
//   ["steps", [[title, desc], ...]]
//   ["params", [[name, type, required, desc], ...]]
//   ["code", lang, text]
//   ["contents"]                              // auto jump-list built from this page's h2s
//   ["pair", name, less, more, why]           // example pair; weight carries the verdict
//   ["table", [headers], [[cells]]]
//   ["anti", [[name, mechanism, fix], ...]]
//   ["thumb", [[left, right], ...]]           // ≈ calibration list
//   ["limit", [[limit, boundary, alternative], ...]]
//   ["faq", [[question, answer], ...]]
//   ["try", prompt]                           // a real prompt; click sends it to chat
//   ["related", [[slug, label], ...]]
//
// INLINE: **bold** · `code` · [[slug|Label]]

export const CATS = [
 {
  "id": "start",
  "icon": "rocket",
  "label": "Start here",
  "why": "The one rule behind every answer, and your first root cause in about twenty minutes.",
  "items": [
   "how-vernais-answers",
   "quickstart",
   "how-vernais-knows-things"
  ]
 },
 {
  "id": "asking",
  "icon": "ai",
  "label": "Asking questions that work",
  "why": "The skill that decides everything else. A good question gets a cited cause; a vague one gets nothing.",
  "items": [
   "choose-your-answer",
   "find-a-root-cause",
   "common-question-mistakes",
   "ask-a-data-question",
   "exact-vs-sample",
   "ask-follow-ups",
   "direct-the-ai",
   "get-a-picture",
   "ask-about-teammates",
   "ask-about-code"
  ]
 },
 {
  "id": "trust",
  "icon": "target",
  "label": "Evidence and trust",
  "why": "How to check an answer, read a case file, and know what Vernais will not do.",
  "items": [
   "check-where-a-number-came-from",
   "read-a-case-file",
   "confidence",
   "no-evidence",
   "what-it-wont-do",
   "what-it-knows-about-you"
  ]
 },
 {
  "id": "evidence-in",
  "icon": "layers",
  "label": "Give it more to work with",
  "why": "Vernais can only reason over what it can reach. This is how you feed it.",
  "items": [
   "connect-a-tool",
   "set-up-a-product",
   "build-the-graph",
   "stream-data-in-live",
   "tag-evidence",
   "attach-files",
   "run-a-meeting",
   "scrape-the-web",
   "write-a-scrape-request"
  ]
 },
 {
  "id": "work",
  "icon": "flag",
  "label": "Turn a finding into shipped work",
  "why": "From a finding, to a decision, to merged code, to proof it worked.",
  "items": [
   "create-an-initiative",
   "work-out-the-cause",
   "pick-and-ship-a-fix",
   "prove-it-worked",
   "watch-what-you-shipped",
   "share-a-report",
   "track-your-own-work"
  ]
 },
 {
  "id": "tools",
  "icon": "grid",
  "label": "Everyday tools",
  "why": "The surfaces you live in — and how each one feeds the evidence.",
  "items": [
   "write-things-down",
   "talk-to-your-team",
   "plan-your-week",
   "look-up-a-record",
   "keep-files",
   "see-the-state-of-play"
  ]
 },
 {
  "id": "team",
  "icon": "team",
  "label": "Your team and workspace",
  "why": "Seats, permissions, and exactly what the AI can see.",
  "items": [
   "get-into-vernais",
   "manage-your-team",
   "permissions-and-seats",
   "workspaces-and-privacy",
   "see-who-did-what"
  ]
 },
 {
  "id": "reference",
  "icon": "db",
  "label": "Reference",
  "why": "Look it up: the tools, the caps, the models, the words.",
  "items": [
   "supported-tools",
   "limits-and-caps",
   "models-and-thinking",
   "glossary"
  ]
 }
];

export const DOCS = {
 "how-vernais-answers": {
  "title": "How Vernais answers a question",
  "lede": "One rule sits under everything else: an answer about your data has to trace back to a record it can point at.",
  "kind": "explanation",
  "read": "6 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "One constraint shapes most of what follows: when Vernais answers from your connected data, every claim has to trace back to a record it can point at. It will not invent a cause. A question it cannot ground in your data returns nothing rather than a guess. Questions about the outside world, or about general knowledge, it answers like any good assistant — and tells you which world the answer came from."
   ],
   [
    "h2",
    "Three worlds, and it tells you which one"
   ],
   [
    "callout",
    "tip",
    "Before you read a reply, ask which world it came from: your records, the live web, or plain knowledge."
   ],
   [
    "table",
    [
     "World",
     "What it does",
     "How you can tell"
    ],
    [
     [
      "**Your connected data**",
      "Reads the records synced from your connected tools. Every number returns with the filter that produced it. If nothing matches, you get nothing — not a guess.",
      "Steps like `Counting events`, `Searching records` or `Classifying outcomes` appear in the thinking block above the answer."
     ],
     [
      "**The outside web**",
      "Searches the live public web, opens the best few result pages, and answers from what it read.",
      "A `N sources` pill sits under the answer, and inline `[1]` markers render as source chips."
     ],
     [
      "**General knowledge**",
      "Answers a timeless question the way any good assistant would. No tool runs.",
      "No tool steps appear. The reply starts writing straight away."
     ]
    ]
   ],
   [
    "p",
    "Which world a question belongs to is a property of the question, not a setting you pick. `how much did we bill last month` is your data. `stripe's stock price` is the web. `what is a retention cohort` is general knowledge."
   ],
   [
    "p",
    "One reply can draw on more than one of them. The model holds the data tools and the web tools in the same turn, so a question that needs both can use both. The thinking block is where you read which it actually opened."
   ],
   [
    "h2",
    "One model, deciding as it goes"
   ],
   [
    "p",
    "One model reads your message. It picks its own tools, runs them, reads what comes back, and picks again if it needs more. Nothing sorts your message into a category before the model sees it."
   ],
   [
    "p",
    "That is why the reply starts almost at once: no second system runs ahead of your question. It also means two similar questions can take slightly different paths. A model is deciding, not a rule."
   ],
   [
    "p",
    "The same model chooses the heavy work too. Ask `why` something is happening and it reaches for the root-cause investigation on its own, then streams the case file into the same reply. That run takes a few minutes, because it reads evidence across your tools rather than counting one table."
   ],
   [
    "limit",
    [
     [
      "The model gets 14 rounds of tools in one turn",
      "Past that it has to answer with whatever it already fetched",
      "Split a sprawling question into two narrower messages"
     ]
    ]
   ],
   [
    "callout",
    "accent",
    "When it picks wrong, take the wheel. The `+` menu carries Investigation, Data lookup and Web search; `/investigate`, `/lookup` and `/web` do the same for one message only. Investigation then runs end to end and cannot be quietly downgraded to a count. Data lookup and Web search push the model at your records or at the web. The test: if you already know which world holds the answer and the model keeps missing it, pick the lane yourself."
   ],
   [
    "h2",
    "How a data answer gets grounded"
   ],
   [
    "p",
    "Vernais does not know your field names in advance. Jira stores an assignee at `fields.assignee.displayName`. GitHub calls it `author`. Sentry has none. So the model samples a few real records first, learns the real keys, then filters or counts with them."
   ],
   [
    "p",
    "Every number comes back with the filter that produced it, like `count = 200 matching [integrations=['stripe']]`. That line is the receipt. If the filter says the whole Stripe tool but you meant only charges, the number is answering a different question than you asked."
   ],
   [
    "callout",
    "tip",
    "Match each number in the answer to a step in the thinking block. A data answer with no step behind it is wrong."
   ],
   [
    "limit",
    [
     [
      "A record list stops at 50 rows, and shows 20 by default",
      "The matching total printed above the list is still exact",
      "Ask for the count when you want the total — never tally the rows you can see"
     ]
    ]
   ],
   [
    "h2",
    "Why an answer can come back empty"
   ],
   [
    "p",
    "The investigation's evidence gate is where this bites hardest. Records do not become evidence by sitting nearby. Each candidate record is judged on its own by a small model that can say only supports, contradicts, or neutral. To take a side, it has to copy a real quote out of that record. If the quote is not genuinely in the text, the vote is forced to neutral."
   ],
   [
    "p",
    "So a record that never mentions your subject cannot vote for it. If not one record survives that check, you get the honest ending. It names the closest area it found, says no records there speak to your question, and asks you to name a tool, a metric, or a time frame. No confidence badge, no story."
   ],
   [
    "callout",
    "note",
    "A workspace whose knowledge graph has not been built yet looks identical to this from your seat. Syncing data and building the graph are two different jobs. See [[build-the-graph|Build the graph]]."
   ],
   [
    "h2",
    "Why we built it this way"
   ],
   [
    "p",
    "The costs are lopsided. An empty answer costs you an hour and a rephrase. A confident wrong cause costs a sprint: you brief the team, you open the tickets, engineers chase a bug that was never there, and the real problem keeps running."
   ],
   [
    "quote",
    "For a PM, a made-up cause is worse than no answer."
   ],
   [
    "p",
    "Everything slower about Vernais comes out of that trade. The quote check throws away thin records. The investigation spends minutes walking evidence instead of guessing in seconds. After the answer is written, a separate check re-reads each claim against its source and can pull the stated confidence down — never up. See [[confidence|Read the confidence badge]] for what each level means."
   ],
   [
    "p",
    "The rule stops at your data. Ask what a transformer is, or what happened in the news this morning, and you get a normal answer from a good assistant. Only claims about your own records have to carry a record behind them."
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "how-vernais-knows-things",
      "How Vernais knows things"
     ],
     [
      "choose-your-answer",
      "Choose the right kind of answer"
     ],
     [
      "no-evidence",
      "When it says it has no evidence"
     ],
     [
      "what-it-wont-do",
      "What Vernais will not do"
     ]
    ]
   ]
  ]
 },
 "quickstart": {
  "title": "Get your first root cause",
  "lede": "Connect one tool, make its data answerable, then ask one why question. About 20 minutes, and most of it is waiting.",
  "kind": "tutorial",
  "read": "8 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "One constraint shapes most of what follows: when Vernais answers from YOUR CONNECTED DATA, every claim has to trace back to a record it can point at. It will not invent a cause. A question it cannot ground in your data returns nothing rather than a guess. Questions about the outside world, or about general knowledge, it answers like any good assistant — and tells you which world the answer came from."
   ],
   [
    "h2",
    "Before you begin"
   ],
   [
    "list",
    [
     "Credentials for one tool you already use — an API key or a token. The connect form shows you where to find them.",
     "The `integrations.manage` and `brain.run` permissions. Both are elevated and off by default. The workspace owner grants them to you by name.",
     "A Max seat. It is the seat that carries `investigation.run`. A Power seat can browse data but holds no AI capability at all."
    ]
   ],
   [
    "h2",
    "Step 1: Connect a tool"
   ],
   [
    "callout",
    "tip",
    "Test the credentials before you sync. A rejected key looks a lot like an empty tool."
   ],
   [
    "p",
    "Open `Integrations` in the left nav. Eighteen tools sit there, grouped by category. Each card's footer reads `Connect`; open one and click `Connect` again in the detail. A form opens with one input per credential that tool actually needs. Stripe asks for one secret API key. Jira asks for your site subdomain, your account email and an API token. A collapsible `How to get these credentials` guide sits inside the form."
   ],
   [
    "p",
    "Vernais encrypts the secret values before it stores them, and never shows them back. You only ever see `********` per field."
   ],
   [
    "p",
    "Now click `Test sync`. Vernais makes one real authenticated call to that tool's API and tells you what came back: `Connection live`, `Credentials rejected (unauthorized)`, or `Could not reach the API`. For your first run, pick a tool that holds written text — Jira, Sentry, Zendesk. The AI needs quotable sentences to work with."
   ],
   [
    "callout",
    "accent",
    "Text tools can name a cause but not size it. Failure counts and a tracking metric come from payments or analytics data, and without it the investigation can withhold its verdict and name the test it is missing. The test: if you want to know how big the problem is, connect Stripe or your analytics tool too."
   ],
   [
    "h2",
    "Step 2: Choose streams and fields"
   ],
   [
    "callout",
    "tip",
    "Leave every field on for this first pass — the field tree does not exist until records land."
   ],
   [
    "p",
    "Open the `Field mapping` tab. The left rail lists that tool's streams: Stripe has `charges`, `customers`, `invoices` and four more; Jira has `issues`, `projects`, `users`. Each has a toggle, and turning one off keeps it out of every future sync. Your change saves about half a second after you stop clicking, and a `Saving…` marker turns to `✓ Saved` to confirm it."
   ],
   [
    "p",
    "The field tree on the right is empty right now. Vernais builds it from your real stored records. A stream you have never synced reads `No records stored for this stream yet — run a sync to discover its fields.` That is the true order: pick streams now, sync, then come back and narrow fields."
   ],
   [
    "limit",
    [
     [
      "A field you untick is dropped at write time, not hidden",
      "It stays gone until you re-select it and sync again",
      "Keep fields on for the first sync, then narrow once you know what you ask about"
     ],
     [
      "Field discovery samples about 400 stored records per stream",
      "Every fill-rate bar is measured against that sample, not your whole history",
      "A rare field can honestly read 0% — check the source tool before you untick it"
     ]
    ]
   ],
   [
    "h2",
    "Step 3: Sync"
   ],
   [
    "callout",
    "tip",
    "Open the `Logs` tab and look for `live` — a run labelled `snapshot` means your credentials never attached."
   ],
   [
    "p",
    "Click `Sync now`. Vernais calls the tool's API with your credentials, keeps your selected fields, and stores each record in your workspace's own database. A toast reports how many records landed across how many streams. Re-syncing is cheap: a record whose content has not changed is counted and skipped, so nothing duplicates."
   ],
   [
    "p",
    "Every run is recorded. Expand one in `Logs` to see each stream on its own line — records, source, and the exact error text if a stream failed. One broken stream never hides the ones that worked."
   ],
   [
    "limit",
    [
     [
      "A live sync stops at 20 pages or 2,000 records per stream",
      "The caps apply to every run, and a second sync replays from the provider's first page rather than resuming",
      "Treat the first sync as a working sample, and turn off streams you will not ask about"
     ],
     [
      "Amplitude and Mixpanel exports cover a 30-day window",
      "The window ends now and moves with the calendar",
      "Ask about recent behaviour, not about last year"
     ]
    ]
   ],
   [
    "h2",
    "Step 4: Run the AI Brain"
   ],
   [
    "callout",
    "tip",
    "Nothing you synced is answerable until this run finishes. This is the single most common first-day confusion."
   ],
   [
    "p",
    "Synced data is not answerable data. Your records are sitting in raw form. Chat cannot reason over them yet. The AI Brain is the step that turns those records into the knowledge graph the AI reads."
   ],
   [
    "p",
    "Open `Integrations`, pick `Run AI Brain` in the left rail's `Pipeline` group, then click the `Run AI Brain` button. The screen says `15 stages · a few minutes` and it means it. Stages stream past with their real numbers — dedup, embed, route, extract, verify, resolve, write the graph, then topics — and it ends on `Pipeline complete`. If nothing has synced, the run refuses and says `integration_raw is empty — nothing to process.` rather than running on nothing."
   ],
   [
    "p",
    "This first full build is required, and it is required once. After it completes, Vernais keeps up on its own: a sync that brings in new or changed records queues an incremental run for that workspace. A sync that changed nothing wakes nothing."
   ],
   [
    "callout",
    "note",
    "Run it again after a big sync, or when the graph looks stale. Re-running rebuilds the topic layer from scratch, so topic names and ids can change between runs. Your records and the entities they resolve to come back."
   ],
   [
    "h2",
    "Step 5: Ask one why question"
   ],
   [
    "callout",
    "tip",
    "You do not pick a mode. The verb you write is what steers the model."
   ],
   [
    "p",
    "Open the AI chat and type a real question. There is no mode to pick and no button to press. The chat model reads what you wrote and decides on its own to run the deep investigation."
   ],
   [
    "try",
    "why are checkouts dropping since the v2.2.1 release?"
   ],
   [
    "pair",
    "Name the symptom and the anchor",
    "show me checkout errors",
    "why are checkouts dropping since the v2.2.1 release?",
    "The first fetches records and counts them in seconds. The second names a symptom (dropping), a subject (checkout) and an anchor (v2.2.1), so the search has somewhere to start and something to trace."
   ],
   [
    "callout",
    "note",
    "An investigation takes a few minutes, not seconds. You watch roughly 15 named stages stream past while it works. If the AI provider stays rate-limited past the time budget, the run halts cleanly and says so — it will not ship a half-answer."
   ],
   [
    "p",
    "If you want the deep path regardless of how you phrased it, use the composer's `+` menu and pick `Investigation`, or type `/investigate`. Your choice overrides the model's own routing and cannot be quietly downgraded to a lookup."
   ],
   [
    "callout",
    "accent",
    "If you already know the number and want the records behind it, skip the investigation — a lookup returns them in seconds. The test: are you asking for a cause, or for a list?"
   ],
   [
    "h2",
    "Step 6: Read the case file"
   ],
   [
    "callout",
    "tip",
    "Read the confidence badge first — a check rewrites the prose to match it, so the badge and the words agree."
   ],
   [
    "p",
    "The answer arrives in the same chat turn, as a case file of collapsible sections. Here is what each one holds."
   ],
   [
    "cols",
    [
     [
      "Confidence badge",
      "`high`, `medium` or `low`, above the answer. A deterministic check can lower what the model claimed. It can never raise it."
     ],
     [
      "Evidence chain",
      "One row per claim: a mark saying whether a verifier could tie it to its source, plus a cite chip. Click the chip to expand that record inline — its stored text, fields and links — without leaving the answer."
     ],
     [
      "Measured impact (telemetry)",
      "Real counts from your event data — a by-version table of failed against succeeded, distinct users, sample failing events — scoped to this incident, not to your whole corpus."
     ],
     [
      "Tracking metric (North-Star)",
      "One number with its formula, computed now, that measures the problem it diagnosed. Read-only here — you lock it as a baseline in an initiative's Measure tab."
     ],
     [
      "Hypotheses considered",
      "The competing explanations written before any evidence was read, each carrying its assessment. A separate `Ruled out` section shows what lost, and why."
     ],
     [
      "What I'm not sure about",
      "Missing data and counter-evidence, in plain words. Below the case file, an `NLI ground-check` line counts how many claims a verifier could tie back to their sources."
     ]
    ]
   ],
   [
    "p",
    "`high` means the pattern is proven and the named mechanism covers the failures. `medium` means one named objection stood: a symptom predates the change you blamed, or the mechanism only explains part of the failing group. The caveat line names which one."
   ],
   [
    "p",
    "Sometimes Vernais finds a plausible mechanism but refuses to call it a cause. Then the badge reads `low`, the caveat opens `Causal conclusion withheld:` and names what was missing, and a `hypothesis only` marker appears on the stage. The usual reason is that no payments or analytics data was connected to prove impact."
   ],
   [
    "h2",
    "If it says it found no evidence"
   ],
   [
    "p",
    "This is a likely first result, and it is a real answer rather than an error. It reads: I couldn't find grounded evidence for this in your connected tools. The closest area was your topic, but no records there speak to your question. So it will not guess. It fires only when zero records survive the evidence check."
   ],
   [
    "quote",
    "A juror has to quote the record word for word, or its vote does not count."
   ],
   [
    "list",
    [
     "**Did the brain run finish?** An unbuilt graph looks exactly like no evidence from your seat. Check `Integrations` → `Run AI Brain` for `Pipeline complete`.",
     "**Do your words match your data's words?** Your question is matched to the closest topics. Open `Data`, filter the node type to Topic, read a few names, and reuse that vocabulary.",
     "**Do the records hold quotable text?** Pure telemetry — charges, analytics events — rarely survives on its own, because there is no sentence to quote.",
     "**Did you name the right tool?** Naming a tool folds all of its records into scope. If those tools turn out to hold under a third of the grounded evidence, you get a caveat and a high confidence drops to medium."
    ]
   ],
   [
    "h2",
    "What you have now"
   ],
   [
    "p",
    "You connected a tool, made its records answerable, and got one cited answer with its receipts attached. Connect a second tool and re-run the brain to see the real payoff. A Jira ticket and a Stripe charge that both mention `v2.2.1` resolve to one shared entity. That link is the thread an investigation walks from a symptom to a cause."
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "find-a-root-cause",
      "Write a why question that works"
     ],
     [
      "read-a-case-file",
      "Read a case file"
     ],
     [
      "build-the-graph",
      "Build the graph"
     ],
     [
      "no-evidence",
      "When it finds no evidence"
     ]
    ]
   ]
  ]
 },
 "how-vernais-knows-things": {
  "title": "How Vernais knows things",
  "lede": "Your tools become signals, signals become a map, and the map is what the AI reads instead of everything.",
  "kind": "explanation",
  "read": "7 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "h2",
    "The one constraint"
   ],
   [
    "p",
    "One constraint shapes most of what follows. When Vernais answers from YOUR CONNECTED DATA, every claim has to trace back to a record it can point at. It will not invent a cause. A question it cannot ground in your data returns nothing rather than a guess."
   ],
   [
    "p",
    "Questions about the outside world, or about general knowledge, it answers like any good assistant — and tells you which world the answer came from."
   ],
   [
    "callout",
    "tip",
    "Everything below is one idea in different clothes: if there is no record behind it, it does not get stored, and it does not get said."
   ],
   [
    "h2",
    "Signal, entity, topic"
   ],
   [
    "p",
    "Three words carry most of the model. Learn these and the rest follows."
   ],
   [
    "cols",
    [
     [
      "Signal",
      "Receipts. One record from one connected tool, after cleaning — a single Jira issue, one Slack message, one Stripe charge. Duplicates were removed before it became a signal."
     ],
     [
      "Entity",
      "Glue. One real thing that many records talk about — a customer, a version, a service, a bug. Stripe's `Acme Corp` and Zendesk's `acme.com` resolve to one entity."
     ],
     [
      "Topic",
      "Shelves. A cluster of related records, grouped by maths, not by hand — for example `Promo-code failure at checkout`. Its name is lifted from phrases in the members' own text."
     ]
    ]
   ],
   [
    "p",
    "A topic name can never be invented. Candidate phrases are pulled out of the members' real text, and the one whose meaning sits closest to the middle of the cluster becomes the name — so you can always find the words on the page."
   ],
   [
    "p",
    "Every signal keeps its original record underneath. Open any row in `Data` and expand `Raw payload` to read exactly what the tool returned. Nothing is summarised away."
   ],
   [
    "h2",
    "How much is one signal?"
   ],
   [
    "p",
    "The rule is one record, one signal. Tools differ wildly in how many records they produce, so the same week of work lands very unevenly."
   ],
   [
    "thumb",
    [
     [
      "one Jira issue",
      "1 signal"
     ],
     [
      "one Slack message",
      "1 signal"
     ],
     [
      "one scraped review",
      "1 signal"
     ],
     [
      "one Stripe charge",
      "1 signal"
     ]
    ]
   ],
   [
    "p",
    "A scraped page is not one signal — each review or post on it becomes its own. And a week of payments is hundreds of records, so it is hundreds of signals, while a week of tickets might be a dozen."
   ],
   [
    "p",
    "This is why a graph built mostly from payments looks huge but says little, and a graph with tickets and messages says a lot with fewer rows. Volume is not evidence."
   ],
   [
    "h2",
    "How one tool's data meets another's"
   ],
   [
    "p",
    "Entities are the join. This is the single move that makes cross-tool questions possible."
   ],
   [
    "p",
    "A Jira ticket mentions `v2.2.1`. A GitHub commit mentions `v2.2.1`. A Stripe charge carries `v2.2.1`. Those three records live in three tools that have never heard of each other. Vernais resolves all three mentions to one entity, and now the records are connected."
   ],
   [
    "p",
    "You can audit the merge. Open an entity and read `Resolved from N mentions`. It lists every wording that got folded into that one thing."
   ],
   [
    "quote",
    "No entity, no cross-tool answer — and the join is a decision you can inspect."
   ],
   [
    "callout",
    "note",
    "Very connected entities do not get every pair of their records linked. Above about 40 mentions, Vernais links one representative record per tool instead. Two Jira issues sharing a busy entity may have no direct line, yet they still connect through the entity itself."
   ],
   [
    "h2",
    "The four evidence links, strongest first"
   ],
   [
    "p",
    "Links between records are not equal. Vernais ranks them, and the ranking decides how much weight a link can carry."
   ],
   [
    "table",
    [
     "Link",
     "What makes it",
     "What it may do"
    ],
    [
     [
      "REFERENCES",
      "The text literally names the other record — `fixed in PR #42`",
      "Assert. It is a hard link."
     ],
     [
      "SHARED_ENTITY",
      "Both records point at the same resolved thing — both mention `v2.2.1`",
      "Assert. It is a hard link."
     ],
     [
      "SIMILAR_TO",
      "The two records read alike, by a measured similarity score",
      "Rank only. Never assert."
     ],
     [
      "TEMPORAL_NEAR",
      "They happened close together, in different tools, inside about a day",
      "Rank only. Never assert."
     ]
    ]
   ],
   [
    "p",
    "**Hard links** are the ones the AI can build an argument on. The text either says it, or both records genuinely point at the same thing. Neither is a guess."
   ],
   [
    "p",
    "**Ranking links** only decide what is worth looking at next. A deploy and an error spike an hour apart is a coincidence in time. It is a good lead. It is not proof, and Vernais never lets it become one."
   ],
   [
    "callout",
    "note",
    "A standard build writes the hard links only: a record to the thing it mentions, and records that share the same entity. `REFERENCES`, `SIMILAR_TO` and `TEMPORAL_NEAR` are switched off by default, and a second default-off setting keeps the investigation from walking them even where they exist. If you expected \"it links things that happened at the same time\" and do not see it, that is the reason — not a bug."
   ],
   [
    "h2",
    "Cause is not stored"
   ],
   [
    "p",
    "This is the heart of it. The graph never stores `X caused Y`."
   ],
   [
    "p",
    "The reason is plain: your data never says that. A Jira ticket says there is a promo bug. A commit says the cart changed. A Stripe charge says a payment failed. Not one of those records says one thing broke another. If Vernais stored a cause, it would be storing something no record supports — and once stored, a wrong cause is permanent."
   ],
   [
    "p",
    "So it stores only what it can point at, and works out the cause fresh every time you ask."
   ],
   [
    "p",
    "When you ask why, Vernais gathers candidate records and puts each one in front of a small AI juror. A juror has to copy a real quote from that record to take a side. No quote, and the vote drops to neutral. The records that survive with a real quote are the evidence — and only those."
   ],
   [
    "p",
    "If not one record survives, you get told so. Vernais names the closest area it looked in and stops. It does not guess."
   ],
   [
    "p",
    "The answer comes back as a hypothesis with its evidence chain attached, and you can click any citation to open the source record."
   ],
   [
    "callout",
    "tip",
    "The `Data` section shows grounded facts. The why lives in chat. If you want a cause, ask for one there — the map alone will never hand you one."
   ],
   [
    "try",
    "why are checkouts dropping since the v2.2.1 release?"
   ],
   [
    "callout",
    "note",
    "Working out a cause takes a few minutes, because it is real work over your records rather than a stored lookup. A quick count takes seconds."
   ],
   [
    "callout",
    "accent",
    "If you already know the cause and want the records, skip the investigation and ask for the data instead. The test: are you asking why, or asking how many? Only the first one needs the slow path."
   ],
   [
    "p",
    "The upside of deriving instead of storing: a hypothesis improves as your data grows. Nothing wrong is baked in permanently. Connect the missing tool, and the same question can return a better answer."
   ],
   [
    "h2",
    "Why a new workspace is empty"
   ],
   [
    "p",
    "Each workspace has its own private graph. Vernais always reads the workspace you are in, and always builds into the workspace you are in. Nothing leaks across."
   ],
   [
    "p",
    "So a new workspace starts genuinely empty, and stays empty until two things happen there. First, your tools sync their records in. Second, someone runs the AI Brain in that workspace."
   ],
   [
    "p",
    "Connecting a tool is not enough. Syncing data is not the same as building the map. Until the Brain runs, the `Data` table is blank and every why-question honestly reports no evidence — which looks identical to having no answer."
   ],
   [
    "callout",
    "tip",
    "The `Run AI Brain` button lives in `Integrations`, not in `Data`. It runs 15 stages and takes a few minutes."
   ],
   [
    "callout",
    "note",
    "Running the Brain is an elevated permission, off by default. Browsing `Data` is not — that one is on for everyone. A teammate can see an empty section, be told to run the Brain, and not be able to. If that is you, ask your workspace owner to grant it."
   ],
   [
    "h2",
    "Where the map is honest about its limits"
   ],
   [
    "p",
    "Some gaps are deliberate. They are the price of refusing to blur \"probably\" into \"is\"."
   ],
   [
    "limit",
    [
     [
      "Not every record lands in a topic",
      "A structured record joins one only through a shared entity, or by clearing a higher similarity floor than a text record has to; a one- or two-word stub is refused outright",
      "Follow the entity instead — telemetry connects through the thing it names, not through a shelf"
     ],
     [
      "The Nodes table reads a pool of 5,000 records",
      "The cap holds no matter how big the workspace is",
      "Filter by source or node type, or search by name — filters run against the whole graph, so they reach records past the pool"
     ],
     [
      "Re-running the AI Brain rebuilds topics from scratch",
      "Topic names and ids can change between runs. Signals and entities survive with their ids intact",
      "Cite a signal or an entity when you need a reference that stays put"
     ]
    ]
   ],
   [
    "p",
    "An untopiced record is not a broken record. It means the maths had no honest reason to file it, and Vernais would rather leave it loose than put it on the wrong shelf."
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "build-the-graph",
      "Build the graph"
     ],
     [
      "how-vernais-answers",
      "How Vernais answers"
     ],
     [
      "no-evidence",
      "When there's no evidence"
     ],
     [
      "glossary",
      "Glossary"
     ]
    ]
   ]
  ]
 },
 "choose-your-answer": {
  "title": "Get the shape of answer you want",
  "lede": "A count, a cause, an outside fact, and a plain reply are four different jobs. The words you type decide which one you get back.",
  "kind": "explanation",
  "read": "6 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "One constraint shapes most of what follows: when Vernais answers from your connected data, every claim has to trace back to a record it can point at. It will not invent a cause. A question it cannot ground in your data returns nothing rather than a guess. Questions about the outside world, or about general knowledge, it answers like any good assistant — and tells you which world the answer came from."
   ],
   [
    "h2",
    "Four jobs, four answers"
   ],
   [
    "callout",
    "tip",
    "Decide what you want back before you type: a figure, a cause, an outside fact, or a reply."
   ],
   [
    "table",
    [
     "Approach",
     "What you get back",
     "Use it when"
    ],
    [
     [
      "**Ask for a number or a slice**",
      "A count, a breakdown by some dimension, or a list of records. Each number arrives with the exact filter that produced it printed beside it.",
      "The answer is a figure or the records themselves. `how many stripe charges do we have?`"
     ],
     [
      "**Ask for a cause**",
      "A cited case file: a root cause, the evidence chain behind it, the explanations it ruled out, a confidence badge, and one metric you can track. Takes a few minutes.",
      "Something moved and you do not know why. `why are checkouts dropping since the v2.2.1 release?`"
     ],
     [
      "**Ask for an outside fact**",
      "A current answer built from pages it opened and read. Each fact carries a numbered `[n]` chip, and the turn gets a sources list you can open.",
      "The answer lives on the public internet, not in your tools. `what is stripe's pricing for uk cards?`"
     ],
     [
      "**Ask a plain question**",
      "A reply from the conversation or from what the model already knows. No tool runs.",
      "You want a summary, a definition, or a reaction to what is already on screen. `is that a lot?`"
     ]
    ]
   ],
   [
    "h2",
    "Nothing sorts your question first"
   ],
   [
    "callout",
    "tip",
    "One model reads your message and picks its own tools, the way you pick which app to open."
   ],
   [
    "p",
    "There is no sorting step ahead of your question. The model that writes the answer also chooses the first move. It can answer from the conversation, count records in your tools, search the web, or run the deep investigation. It decides per message, and it can chain several tools into one reply."
   ],
   [
    "p",
    "Every tool it runs appears as a step in the thinking block above the answer. Those steps are the receipt. A number in the answer should have a step that fetched it. If a data answer has no step behind it, treat the number as suspect."
   ],
   [
    "p",
    "A model is deciding here, not a rule. So two questions that sound alike can take different paths. That is the trade for never having to pick a mode first. When the choice comes out wrong, you can override it."
   ],
   [
    "h2",
    "How your wording steers it"
   ],
   [
    "callout",
    "tip",
    "The verb decides more than anything else in your sentence."
   ],
   [
    "p",
    "Show, list, how many, top N, latest and which point at records. Asking what a teammate is working on counts as a record question too. Why, what caused and what's driving point at a cause. Name a public company, a price or the news, and it goes to the web. Ask it to summarize or explain what is already on screen, and it answers from the conversation."
   ],
   [
    "p",
    "Three other things in your sentence pull hard:"
   ],
   [
    "list",
    [
     "**Tool names** — name Jira or Sentry and all of that tool's records are folded into the search. Name a tool that turns out to hold little of the evidence and a cause answer picks up a caveat, and a high confidence drops to medium.",
     "**Your data's own words** — record search matches your keywords as literal text, and every extra word narrows it further. Use the words your records use. Use fewer of them.",
     "**A concrete anchor** — a version number, an error name, a date window. It gives the search somewhere to push off from."
    ]
   ],
   [
    "pair",
    "Give a cause question a symptom and a subject",
    "checkout is broken, tell me about it",
    "why are checkouts dropping since the v2.2.1 release?",
    "The second names a symptom (dropping), a subject (checkout) and an anchor (v2.2.1). The investigation splits your question into three to five sub-questions, aimed at what changed, the error signature, who is affected, and the timeline. A vague question gives all four nothing to land on."
   ],
   [
    "pair",
    "Name which world you mean",
    "how is stripe doing?",
    "how many failed stripe charges do we have this month?",
    "The first could mean your payments or Stripe the company, so the model has to guess. The second names your records and an outcome, so it counts them instead."
   ],
   [
    "callout",
    "accent",
    "If you already know the number and want the records behind it, do not ask for a cause. `list those failed charges` is one tool call. `why did those charges fail` spends minutes building a case file you did not ask for. The test: can you name the thing you want to read? Then you want records, not a cause."
   ],
   [
    "h2",
    "What each shape costs you"
   ],
   [
    "callout",
    "tip",
    "A count is one tool call; a cause is minutes of real work."
   ],
   [
    "p",
    "An investigation is not a slower lookup. It breaks your question into sub-questions, walks the graph of your records, then puts each candidate record in front of a small AI juror. A juror that cannot copy a real quote out of that record has its vote forced to neutral. Only the records that survive with a quote become evidence. That is why it takes a few minutes. It is also why it can tell you honestly that it found nothing."
   ],
   [
    "limit",
    [
     [
      "A record list stops at 50 rows, whatever number you ask for",
      "The matching total printed next to the list is still exact, and the default list is 20 rows",
      "Ask for the count when you want a total; ask for records when you want to read them"
     ],
     [
      "A count with a date range inspects up to 20,000 records",
      "It says the scan was capped and the count may be a lower bound; a count with no date range is exact",
      "Name the tool, or drop the date range, then ask again"
     ],
     [
      "An investigation is bounded to about five minutes of wall clock",
      "It halts with an honest message rather than shipping half an answer, and nothing is fabricated",
      "Retry it — a halted run is not a failed one"
     ]
    ]
   ],
   [
    "callout",
    "note",
    "A cause answer can reach high confidence. It is knocked down to medium for named reasons, such as a symptom that predates the change you blamed, or a mechanism that only explains part of the failing group. The caveat line tells you which one applied."
   ],
   [
    "h2",
    "When it picks the wrong shape"
   ],
   [
    "callout",
    "tip",
    "Override it from the + menu in the chat bar instead of rewording the same question a third time."
   ],
   [
    "p",
    "The **+ menu** on the chat bar sets the lane by hand: `Investigation` runs the full root-cause pass, `Data lookup` pulls a number or slice from your connected data, `Web search` goes to the public internet. Two more toggles sit below them — `Deep research` returns a longer cited report, and `AI Web scraping` collects public pages you can ask about afterwards."
   ],
   [
    "callout",
    "warn",
    "A lane you pick from the + menu **stays on for every message after it**, not just the next one. It shows as a chip on the chat bar — clear it with the chip's × when you are done. Leave `Investigation` on by accident and your next quick question takes minutes."
   ],
   [
    "p",
    "**Slash commands are the one-message version.** Type `/` in an empty chat bar and pick: `/investigate`, `/lookup`, `/web`, `/scrape` and `/research` each direct that single send and then clear themselves. `/initiatives` folds your roadmap into the question, and `/help` asks Vernais which lane you want."
   ],
   [
    "callout",
    "tip",
    "Use a slash command for a one-off. Use the + menu when the next several questions all belong in the same lane — then clear the chip."
   ],
   [
    "callout",
    "note",
    "Forcing `Data lookup` biases the same model toward your connected data and tells it not to search the web. It is a nudge, not a separate engine. The same loop runs either way."
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "ask-a-data-question",
      "Ask a data question"
     ],
     [
      "find-a-root-cause",
      "Find a root cause"
     ],
     [
      "common-question-mistakes",
      "Common question mistakes"
     ],
     [
      "how-vernais-answers",
      "How Vernais answers"
     ]
    ]
   ]
  ]
 },
 "find-a-root-cause": {
  "title": "Find the root cause of a problem",
  "lede": "Write a why question that names the thing, the change, and the window, and Vernais can trace it back to the record that explains it.",
  "kind": "how-to",
  "read": "7 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "One constraint shapes most of what follows: when Vernais answers from your connected data, every claim has to trace back to a record it can point at. It will not invent a cause. A question it cannot ground in your data returns nothing rather than a guess. Questions about the outside world, or about general knowledge, it answers like any good assistant — and tells you which world the answer came from."
   ],
   [
    "p",
    "That single rule explains every tip on this page. A good why question is one that lands on real records. A bad one asks Vernais to reason about something no record describes, and it will say so instead of filling the gap."
   ],
   [
    "h2",
    "The anatomy of a why question"
   ],
   [
    "callout",
    "tip",
    "Name the subject, name the change, and add a window if you have one."
   ],
   [
    "p",
    "Vernais splits your question into three to five smaller ones before it searches. It aims at four angles wherever they apply: what changed, what the error looks like, who is affected and how much, and when it started. Your question has to give each angle something to grab."
   ],
   [
    "cols",
    [
     [
      "The subject",
      "The thing that is happening. `checkouts`, `signups`, `promo codes`. This picks the search area."
     ],
     [
      "The change",
      "The direction. `dropping`, `spiking`, `failing`. Without a change there is no symptom to trace."
     ],
     [
      "The window",
      "When it started. `since tuesday`, `last week`, `since the v2.2.1 release`. Optional, but it sharpens the timeline angle."
     ],
     [
      "The anchor",
      "A version, an error name, or a tool you already suspect. Optional. It gives the search a place to push off from."
     ]
    ]
   ],
   [
    "p",
    "Your wording also picks where the search starts. Vernais matches your question against the topics it discovered in your data and enters the closest few. If nothing clears the match floor it still enters the single best topic, flagged as a weak match. That is how a vague question ends up searching the wrong neighbourhood and finding nothing there."
   ],
   [
    "pair",
    "Name the thing",
    "why is everything broken",
    "why are checkouts dropping?",
    "The first has no subject and no change, so every angle asks the same empty question. The second gives the search a subject to scope to and a symptom to trace."
   ],
   [
    "pair",
    "Add the change you suspect",
    "why are checkouts dropping?",
    "why are checkouts dropping since the v2.2.1 release?",
    "Both work. The second names a version, so the search starts from the records that mention it instead of finding its way there."
   ],
   [
    "pair",
    "Ask for a cause, not a count",
    "how many failed charges last week?",
    "what caused the failed charges last week?",
    "The verb decides the path. `how many` fetches records and counts them. `what caused` runs the full investigation. Neither is better — they answer different questions."
   ],
   [
    "callout",
    "accent",
    "If you want the records behind a number rather than an explanation, skip the investigation. Ask [[ask-a-data-question|a data question]] instead — that path counts records rather than reasoning about them."
   ],
   [
    "h2",
    "Naming a tool anchors the investigation there"
   ],
   [
    "callout",
    "tip",
    "Name a tool only when you are confident the evidence lives in it."
   ],
   [
    "p",
    "Name a tool and Vernais folds all of that tool's records into the search area, then starts the search from them. You can name more than one. `did the github deploy cause the stripe failures?` anchors on both, in the order you wrote them. A tool with no data in your workspace is dropped quietly, so a stray name costs you nothing."
   ],
   [
    "p",
    "A tool that does hold data but not the answer is the expensive mistake. When the tools you named supply less than a third of the grounded evidence, Vernais adds a caveat telling you to treat that angle as tangential. It also knocks a `high` confidence down to `medium`. You did not get a better answer by pointing. You got a worse one."
   ],
   [
    "pair",
    "Point only where you know",
    "why are checkouts failing in jira?",
    "why are checkouts failing since the v2.2.1 release?",
    "Jira holds tickets about the failure. The failure itself lives in your payments and error tools. Naming Jira anchors the search on the commentary and risks the tangential caveat. Naming the version anchors it on the change."
   ],
   [
    "callout",
    "note",
    "Three tool names are ordinary English words: `teams`, `linear`, and `notion`. Vernais ignores them as tool names unless you add context. Write `in Linear` or `linear ticket`, not `linear`. Otherwise `the linear drop in signups` would scope your whole investigation to a ticket tool."
   ],
   [
    "h2",
    "What you get back"
   ],
   [
    "p",
    "You get a live timeline first, then a case file. The timeline is about fifteen named steps that stream into the chat as they run, so you can watch the work instead of watching a spinner."
   ],
   [
    "list",
    [
     "**The plan** — how it broke your question down, and which topics it entered.",
     "**The jury** — each candidate record judged one at a time, with a progress count.",
     "**The case file** — a primary explanation, written with citations you can click to open the original record.",
     "**Hypotheses considered** — the two to four candidate explanations it wrote before it looked at the evidence, each marked confirmed or refuted, plus a ruled-out list with reasons.",
     "**A confidence badge** — `high`, `medium`, or `low`."
    ]
   ],
   [
    "p",
    "The competing explanations are not decoration. Vernais is required to include at least one genuine alternative before it starts — an outside cause, or the possibility that the problem is pre-existing rather than new. It shows you how each one fared."
   ],
   [
    "p",
    "Confidence is earned, not claimed. The model proposes a label and deterministic checks can lower it. A causal answer reaches `high` when nothing objects. It drops to `medium` for named reasons: a symptom that predates the change you blamed, or a mechanism that covers less than 80% of the worst-hit group. The caveat line tells you which. Read [[confidence|what the confidence badge means]] before you act on a `medium`."
   ],
   [
    "try",
    "why are checkouts dropping since the v2.2.1 release?"
   ],
   [
    "h2",
    "How long it takes"
   ],
   [
    "p",
    "Minutes, not seconds. A healthy investigation runs a few minutes end to end. It is reading your graph, judging records one by one, and arguing with itself before it writes. If the AI provider stays rate-limited past the time budget, the run stops and says so plainly. A halted run is not a failed one — retry it rather than rewrite your question."
   ],
   [
    "callout",
    "note",
    "Ask follow-ups in the same thread. `how many users were affected?` or `summarize that` answers from the investigation's own numbers without re-running anything. Re-asking the original why question starts a fresh multi-minute run that can return a different number."
   ],
   [
    "h2",
    "When it finds nothing"
   ],
   [
    "p",
    "Every candidate record is judged by a small juror that must copy a real quote from that record to take a side. No quote, no vote. This is why Vernais cannot make things up — and why a thinly worded record rarely survives on its own."
   ],
   [
    "limit",
    [
     [
      "Zero records survive the jury",
      "The threshold is literally zero, not a low number.",
      "You get an honest \"I couldn't find grounded evidence\" and the closest topic it found. Name a tool, a metric, or a time frame, and ask again."
     ],
     [
      "Four or fewer records survive",
      "You still get a real answer.",
      "It ships with a \"limited evidence, lower certainty\" caveat. Treat it as a lead, not a verdict."
     ],
     [
      "The cause sits outside the topics your wording matched",
      "The search stays inside the area it entered, by design — a neighbouring record does not become evidence merely by being nearby.",
      "Re-ask using the words your data actually uses. The no-evidence card names the closest topic it found, which is your best clue."
     ],
     [
      "Your workspace graph was never built",
      "Syncing data is not the same as building the map. An unbuilt graph looks exactly like no evidence.",
      "Run the AI Brain once for this workspace. See [[build-the-graph|Build the graph]]."
     ]
    ]
   ],
   [
    "p",
    "If the same question keeps returning nothing, the fix is almost never a longer question. It is a more concrete one."
   ],
   [
    "rule"
   ],
   [
    "quote",
    "Ask it what you would ask a sharp new analyst who read every ticket but was never in the hallway. If they would come back and ask which tool or which week, so will Vernais."
   ],
   [
    "h2",
    "Develop your intuition"
   ],
   [
    "p",
    "These are starting points, not rules. The fastest way to get good at this is to notice what your last question was missing. When an answer disappoints you, ask yourself:"
   ],
   [
    "list",
    [
     "Was the question too broad? Did I give it a subject and a change, or only a mood?",
     "Did I name a tool that doesn't hold the evidence — and earn the tangential caveat for it?",
     "Did I ask for a cause when I wanted a count?",
     "Did I use my words, or the words that are actually in my data?",
     "Was the confidence `medium` for a reason the caveat line already told me?",
     "Am I re-running a question I could have asked as a follow-up in the same thread?"
    ]
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "read-a-case-file",
      "Read a case file"
     ],
     [
      "confidence",
      "What confidence means"
     ],
     [
      "no-evidence",
      "When Vernais finds no evidence"
     ],
     [
      "common-question-mistakes",
      "Common question mistakes"
     ]
    ]
   ]
  ]
 },
 "common-question-mistakes": {
  "title": "Avoid the six question mistakes",
  "lede": "Six named ways a question goes wrong, the mechanism behind each, and the one move that fixes it.",
  "kind": "explanation",
  "read": "7 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "One constraint shapes most of what follows: when Vernais answers from your connected data, every claim has to trace back to a record it can point at. It will not invent a cause. A question it cannot ground in your data returns nothing rather than a guess. Questions about the outside world, or about general knowledge, it answers like any good assistant — and tells you which world the answer came from."
   ],
   [
    "h2",
    "What the six have in common"
   ],
   [
    "p",
    "Every one of these asks Vernais for something it cannot ground. Sometimes there is no record to point at. Sometimes there is a record, but your words never reach it. Sometimes the grounded answer was already on screen and the question threw it away."
   ],
   [
    "p",
    "None of the six produce a lie. Vernais returns nothing, or returns a smaller number than you expected, or quietly answers a slightly different question. That is the failure mode you have to learn to spot."
   ],
   [
    "callout",
    "tip",
    "If an answer surprises you, open the thinking block and read the filter recipe on the counting step before you re-ask. It tells you which question actually ran."
   ],
   [
    "h2",
    "The six mistakes"
   ],
   [
    "anti",
    [
     [
      "The unscoped why",
      "Vernais splits a why-question along four angles — what changed, the error signature, who was hit, when it started — and a question with no subject gives all four angles nothing to land on.",
      "Name a symptom and a subject: 'why are checkouts dropping since the v2.2.1 release?'"
     ],
     [
      "The recomputed number",
      "Vernais does not keep the rows from your last answer, so a follow-up runs a fresh query using the filter it infers from your words — and a bare 'those' gives it little to infer from.",
      "Restate the subject: 'of those checkout events, how many from stripe?'"
     ],
     [
      "The counted rows",
      "A record list is capped at 20 records by default and 50 at most, so the rows on screen are a window while the matching total is exact.",
      "Read the total, or ask for the count instead of the list."
     ],
     [
      "The invented field",
      "A field name outside the alias table resolves to nothing, matches nothing, and returns zero from data that exists.",
      "Ask for a sample record first, then filter on the keys it shows you."
     ],
     [
      "The self-asserted fact",
      "Your name, title, role and company come only from your signed-in account, so anything you tell Vernais about yourself stays a claim.",
      "Edit Settings → Profile — that is the only path."
     ],
     [
      "The re-asked investigation",
      "Re-asking the original why-question starts the whole multi-minute run again and can overwrite the grounded numbers already sitting in the thread.",
      "Ask a follow-up in the same thread instead."
     ]
    ]
   ],
   [
    "h2",
    "Scope is what makes a why answerable"
   ],
   [
    "callout",
    "tip",
    "Give a why-question a symptom and a subject. A version or a time frame makes it sharper."
   ],
   [
    "p",
    "Vernais breaks your why-question into three to five sub-questions, covering four angles where they apply: what changed, the error signature, who was impacted, and the timeline. It then matches your words against the topics it found in your data, and the closest few topics become the search area."
   ],
   [
    "p",
    "Now look at what 'why is our product bad?' gives that machine. There is no symptom to trace and no subject to scope to. The topic match falls under the floor. Vernais still enters its single best-guess topic, flagged as a weak match, and every angle lands on records that have nothing to do with your real problem."
   ],
   [
    "pair",
    "The unscoped why",
    "why is our product bad?",
    "why are checkouts dropping since the v2.2.1 release?",
    "The second names a symptom (dropping), a subject (checkout) and an anchor (v2.2.1). All four angles have something real to search for, and the topic match clears the floor."
   ],
   [
    "try",
    "why are checkouts dropping since the v2.2.1 release?"
   ],
   [
    "callout",
    "accent",
    "Naming a tool costs you when the evidence lives elsewhere. If your named tools supply under a third of the grounded evidence, the answer picks up a caveat and a high confidence rating drops to medium. The test: would you bet the evidence is in that tool?"
   ],
   [
    "h2",
    "A follow-up is not a fresh question"
   ],
   [
    "callout",
    "tip",
    "Ask follow-ups in the same thread, and keep the subject inside them."
   ],
   [
    "p",
    "Two of the six live here, and they fail for different reasons."
   ],
   [
    "list",
    [
     "**The recomputed number.** Vernais does not hold the rows from your last answer. When you say 'out of those, how many from stripe', it reads the conversation and runs a new query with the filter it infers. Give it a subject to infer from and the new slice matches what you meant. Give it a bare 'those' and it can drift to a different slice.",
     "**The re-asked investigation.** An investigation is different work. It takes a few minutes, walks the graph, and stores its own sections — telemetry, errors, versions, timeline, evidence, counter-evidence. A follow-up reads those sections straight back, so the number matches the case file you already read. Re-running the same question can return a different number and overwrite the one in the thread."
    ]
   ],
   [
    "pair",
    "The re-asked investigation",
    "why are checkouts dropping since the v2.2.1 release?",
    "what was the failure breakdown by version in that investigation?",
    "The second reads the investigation's own stored section. It takes seconds and the number matches the case file. The first spends minutes recomputing an answer you already have."
   ],
   [
    "callout",
    "accent",
    "Re-run when the data moved. Vernais caches the question breakdown and its early hypotheses against a fingerprint of your graph, so new records mean genuinely fresh reasoning rather than a repeat. The test: has a sync or a Brain run happened since you last asked?"
   ],
   [
    "h2",
    "The total and the list are different numbers"
   ],
   [
    "callout",
    "tip",
    "Read the total the answer prints. Never tally the rows you can see."
   ],
   [
    "p",
    "A record search counts every match, then shows you some of them. It reports both — '200 record(s) match; showing 20' means 200 is real and 20 is a window. Ask for 200 tickets and you still get 50, the ceiling, while the total stays honest."
   ],
   [
    "p",
    "Counts behave differently depending on the filter. A count with no date range is a true database count and is exact. A count with a date range has to open each record and read the timestamp out of its own fields, so it stops at a ceiling and tells you when it hit one."
   ],
   [
    "limit",
    [
     [
      "A record list shows 20 records, 50 at most",
      "Asking for 200 returns 50; the matching total stays exact",
      "Read the total, or ask for the count"
     ],
     [
      "A cross-tool search returns about 5 records per tool, 40 merged",
      "Per-tool counts are exact; the visible rows are a sample",
      "Ask for the per-tool counts, not the rows"
     ],
     [
      "A count with a date range inspects up to 20,000 records",
      "It says 'scan capped at N rows — count may be a lower bound' when it hits the ceiling",
      "Name the tool or the stream to narrow it, then re-ask"
     ]
    ]
   ],
   [
    "callout",
    "accent",
    "If you want the records themselves rather than a figure, ask for the list — each row comes back with its source, date and resolved fields. The test: do you want a number, or the records behind it?"
   ],
   [
    "h2",
    "Field names come from your data, not your head"
   ],
   [
    "callout",
    "tip",
    "Ask for a sample record before you filter on a field you have not seen."
   ],
   [
    "p",
    "Jira stores its assignee deep inside the record. GitHub calls the same idea `author`. Sentry has no assignee at all. Vernais does not know your field names ahead of time, which is why a plain count often opens with a sample step — it is learning the real keys before it filters."
   ],
   [
    "p",
    "Some of that gap is closed for you. A short alias table maps the common field names across tools, so `assignee` still resolves on GitHub, where the field is `author`, and `priority` resolves on Sentry, where it is `severity`. Values are translated too: `open` also matches `To Do`, `In Progress`, `unresolved`, `new` and `backlog`; `high` also matches `urgent`, `critical`, `p1` and `blocker`."
   ],
   [
    "p",
    "A field outside that table gets no such help. Filter Jira on `sprint` and the name resolves to nothing, so nothing matches and the count comes back zero — no error is raised, which is why it slips past you. Ask for that field's distinct values instead and you get an empty list with a hint to check the name."
   ],
   [
    "pair",
    "The invented field",
    "how many jira issues are in sprint 12?",
    "show me a sample jira issue",
    "The sample prints the real keys and their values. Jira has no `sprint` field and no alias reaches one, so the first question returns zero from data that is sitting right there. One extra step buys you a filter that works."
   ],
   [
    "h2",
    "Who you are comes from your account"
   ],
   [
    "callout",
    "tip",
    "To change how Vernais describes you, edit Settings → Profile."
   ],
   [
    "p",
    "Vernais reads your name, title, role and company from your signed-in account. That block is the only authoritative answer to 'who am I'. Everything else you say about yourself is a claim — including a page you control. Your personal site, your LinkedIn, your bio: that is the same person speaking through a different channel, not a second opinion."
   ],
   [
    "p",
    "So it will not adopt a title you assert in chat, and it will not web-search to settle who you are. A search there would only return what you published about yourself. If you tell it the account is wrong, it says so once, points you at Settings → Profile, and answers your actual question."
   ],
   [
    "callout",
    "note",
    "Preferences are different, and they do stick. 'Remember that I track checkout weekly' is saved and recalled in later conversations. Your identity is not."
   ],
   [
    "h2",
    "Develop your intuition"
   ],
   [
    "p",
    "These six are starting points, not rules. The habit worth building is a short check on your own question before you blame the answer."
   ],
   [
    "list",
    [
     "Was the question too broad? A why with no subject has nothing to search.",
     "Did I name a tool that actually holds the evidence, or one I assume holds it?",
     "Did I ask for a cause when I only wanted a count?",
     "Am I counting rows on screen instead of reading the total?",
     "Did I invent that field name, or did I see it in a real record?",
     "Is this a follow-up? If so, does it still name its subject?",
     "Did Vernais already answer this a few minutes ago in a case file?"
    ]
   ],
   [
    "quote",
    "A surprising answer is usually a different question running, not a broken tool."
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "choose-your-answer",
      "Choose the kind of answer you want"
     ],
     [
      "ask-follow-ups",
      "Ask follow-ups that keep their scope"
     ],
     [
      "exact-vs-sample",
      "Exact totals and sampled rows"
     ],
     [
      "what-it-knows-about-you",
      "What Vernais knows about you"
     ]
    ]
   ]
  ]
 },
 "ask-a-data-question": {
  "title": "Get an exact number from your tools",
  "lede": "Ask for a count, a breakdown, or a list across your connected tools. Every number comes back with the filter that produced it, so you can check it before you quote it.",
  "kind": "how-to",
  "read": "7 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "One constraint shapes most of what follows: when Vernais answers from YOUR CONNECTED DATA, every claim has to trace back to a record it can point at. It will not invent a cause. A question it cannot ground in your data returns nothing rather than a guess. Questions about the outside world, or about general knowledge, it answers like any good assistant — and tells you which world the answer came from."
   ],
   [
    "h2",
    "Ask for a count"
   ],
   [
    "callout",
    "tip",
    "Ask for the count. Never add up the rows you can see."
   ],
   [
    "p",
    "Type the question. Nothing to configure. Vernais runs a counting tool, then reports the number next to the exact filter it used."
   ],
   [
    "try",
    "how many stripe charges do we have?"
   ],
   [
    "p",
    "The answer carries its own receipt, like `count = 200 matching [integrations=['stripe']]`. Read that filter. If it says `integrations=['stripe']` but you meant only the `charges` stream, the number is answering a different question than you asked."
   ],
   [
    "p",
    "A count with no date range is a real database count of every matching record. It is exact."
   ],
   [
    "h2",
    "Name a tool to scope it"
   ],
   [
    "callout",
    "tip",
    "Name one tool and you scope the question. Name two or more and you get a per-tool count plus a grand total."
   ],
   [
    "p",
    "Naming tools is the cheapest way to sharpen a data question. One name narrows the search to that tool's records. Several names fan the same filter out across each one."
   ],
   [
    "try",
    "error tickets in jira, sentry and datadog"
   ],
   [
    "p",
    "You get each tool's count, sorted highest first, then the total. Each count is exact. The records printed underneath are a sample."
   ],
   [
    "callout",
    "note",
    "Some plural words quietly mean several tools. `tickets` means zendesk, intercom and jira. `errors` means sentry and datadog. `docs` means notion, confluence and gdrive. `analytics` means amplitude, mixpanel and posthog. If you want one tool, name it."
   ],
   [
    "h2",
    "Success and failure are not field values"
   ],
   [
    "callout",
    "tip",
    "Scope an outcome question to a tool, because success is spelled differently in every one."
   ],
   [
    "p",
    "Almost no tool stores the word `successful`. Mixpanel puts the outcome in the event name — `Purchase` versus `Checkout Failed`. Stripe puts it in a status field, `status=succeeded`. There is nothing to text-match."
   ],
   [
    "p",
    "So Vernais works it out. It lists the distinct event names and status values in your slice, decides what each real value means, and adds up the ones that mean success. It never searches for the word."
   ],
   [
    "try",
    "how many successful mixpanel events?"
   ],
   [
    "p",
    "The answer shows its working: `success: 90 (Purchase=33, Add to Cart=30, Sign Up=27)`. That list is where you check its judgement. If you think `Add to Cart` is not a success for your funnel, you can see it and say so."
   ],
   [
    "pair",
    "Scope an outcome word",
    "how many succeeded?",
    "how many successful mixpanel events?",
    "The second one names the tool, so there is one vocabulary to classify. The first has to guess across every tool at once, where 'succeeded' means a purchase, a charge status and a resolved error all at the same time."
   ],
   [
    "h2",
    "Ask for a list instead of a total"
   ],
   [
    "callout",
    "tip",
    "A count returns a number. A list returns records. Say which one you want, name the order, and say how many."
   ],
   [
    "try",
    "latest 5 jira tickets"
   ],
   [
    "p",
    "You get the true total that matched, plus the records you asked for. The total is exact. The list is capped."
   ],
   [
    "p",
    "For a list from several tools at once, write the whole request in one message and give each tool its own ask. Vernais runs one independent search per tool, then reports each tool's exact count, the records grouped under it, and a grand total."
   ],
   [
    "try",
    "top 5 jira tickets on DTF transfer and the oldest 2 zendesk tickets on checkouts"
   ],
   [
    "p",
    "That pattern is how you get a per-each listing. Name the tools, and say how many from each. One message beats five, because each tool keeps its own keywords, order and depth instead of collapsing into one shared filter."
   ],
   [
    "limit",
    [
     [
      "A list shows 20 records by default, 50 at most",
      "Asking for 200 returns 50. The total is still exact.",
      "Ask for the count if you want the number, and use the list to read examples."
     ],
     [
      "A cross-tool search reads about 5 records per tool and prints up to 12 of them",
      "Each tool's count is exact; the visible rows are a sample.",
      "Name a single tool and ask again to read more of its records."
     ],
     [
      "A breakdown lists the top 12 values",
      "Anything past that collapses into '(+N more across M other values)'.",
      "Narrow the filter, or ask for the distinct values of one field."
     ]
    ]
   ],
   [
    "h2",
    "Learn your field names first"
   ],
   [
    "callout",
    "tip",
    "Ask for a sample record before you filter on a field you have not seen."
   ],
   [
    "p",
    "Field names differ per tool. Jira keeps the assignee at `fields.assignee.displayName`. Github calls it `author`. Sentry has no assignee at all. Vernais does not know your keys up front, so it samples real records to learn them. That is why a simple count sometimes takes an extra step."
   ],
   [
    "try",
    "show me a sample jira issue"
   ],
   [
    "p",
    "You get real records printed with their real keys and values, like `status=To Do · priority=Medium · assignee=Arya Mahadik`. Filter with those."
   ],
   [
    "p",
    "Keywords match as plain lowercase text, and every keyword must appear in the same record. Meaning-based search is switched off on this path. So use the words your data really uses, and use fewer of them. Each extra word narrows the result."
   ],
   [
    "pair",
    "Use real words, fewer of them",
    "find records about payment problems",
    "stripe charges with the word refund",
    "The first needs both 'payment' and 'problems' to appear literally in one record, so it finds almost nothing. The second names the tool and uses one word your data actually contains."
   ],
   [
    "h2",
    "Check the number before you trust it"
   ],
   [
    "p",
    "Not every number is exact, and Vernais says so when it is not. Read the line under the count."
   ],
   [
    "table",
    [
     "What you asked",
     "Is the number exact?",
     "What to do"
    ],
    [
     [
      "A count with no date range",
      "Yes. It is a real database count of every match.",
      "Quote it."
     ],
     [
      "A count with a date range",
      "It opens each record to read the date, and inspects at most 20,000 of them.",
      "If you see 'scan capped at N rows — count may be a lower bound', name the tool or stream and ask again."
     ],
     [
      "A breakdown",
      "It reads records the same way, so it can hit the same 20,000-row ceiling. Only the top 12 values are listed.",
      "Narrow the filter until the capped warning goes away."
     ],
     [
      "The total in a list result",
      "Yes. It counts every match.",
      "Read the total, not the rows."
     ]
    ]
   ],
   [
    "callout",
    "note",
    "A date range drops any record whose date cannot be read out of its own fields. There is no single date column — the time is derived from each record's payload. So a 'since April' total can be smaller than you expect."
   ],
   [
    "anti",
    [
     [
      "The tallied list",
      "You count the records on screen instead of reading the total. The list is a window, not the answer.",
      "Ask for the count as its own question."
     ],
     [
      "The invented field",
      "You filter on a field name you assumed, so you get zero results from data that exists.",
      "Ask for a sample record, then filter with the keys it shows."
     ],
     [
      "The bare 'those'",
      "A follow-up like 'out of those, how many from stripe' re-runs a tool from the conversation. It does not filter a frozen result set, so a vague pronoun can drift.",
      "Restate the subject: 'of those checkout events, how many are from stripe?'"
     ]
    ]
   ],
   [
    "h2",
    "A count will not tell you why"
   ],
   [
    "callout",
    "accent",
    "If you already know something moved and you want the cause, skip the count and ask the why-question. An investigation chains evidence across signals and returns a cited case file, but it takes a few minutes. The test: if the answer you want is a number, ask for the number; if the answer you want is a reason, ask for the reason."
   ],
   [
    "p",
    "A lookup fetches. An investigation reasons. `how many checkout events failed?` is a lookup and lands quickly. `why are checkouts dropping since the v2.2.1 release?` is an investigation, and Vernais calls that pipeline itself when you ask a causal question. See [[find-a-root-cause|Find a root cause]]."
   ],
   [
    "p",
    "Counts are still the right first move. They tell you whether something moved at all, and they give the investigation a number to explain."
   ],
   [
    "h2",
    "Develop your intuition"
   ],
   [
    "p",
    "These are starting points, not rules. When a data answer looks wrong, the fault is usually in the question. Read the receipt, then ask yourself:"
   ],
   [
    "list",
    [
     "Was the question too broad? An unscoped 'how many succeeded' has to guess across every tool.",
     "Did I name a tool that holds the evidence? Mixpanel has no status field to filter on.",
     "Did I invent a field name instead of sampling a record first?",
     "Did I tally the rows on screen instead of reading the exact total?",
     "Did the answer carry a capped warning that I read past?",
     "Did I ask for a cause when I only wanted a count?",
     "Did my follow-up keep its subject, or did I lean on a bare 'those'?"
    ]
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "exact-vs-sample",
      "Exact totals versus samples"
     ],
     [
      "common-question-mistakes",
      "Why a question came back wrong"
     ],
     [
      "ask-follow-ups",
      "Ask a good follow-up"
     ],
     [
      "find-a-root-cause",
      "Find a root cause"
     ]
    ]
   ]
  ]
 },
 "exact-vs-sample": {
  "title": "When a number is exact and when it is a sample",
  "lede": "The total is counted in the database, and it is exact. The rows you can see are a sample. Never tally the rows.",
  "kind": "explanation",
  "read": "6 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "Ask for records and two numbers come back. One is how many matched. The other is how many printed. They are almost never the same number, and only one of them belongs in your deck."
   ],
   [
    "h2",
    "The total is counted, the list is a window"
   ],
   [
    "callout",
    "tip",
    "Read the total on the first line. Never add up the rows underneath it."
   ],
   [
    "p",
    "A record search answers in one line before it prints anything:"
   ],
   [
    "code",
    "text",
    "200 record(s) match; showing 20:"
   ],
   [
    "p",
    "`200` is real. Vernais filtered every record in your workspace and counted what survived the filter. `20` is how many it chose to print. The other 180 matched too. They are not on screen."
   ],
   [
    "p",
    "A plain count is stricter still. Ask for a count with no date range and the database counts every matching row itself and hands back one number. It never opens a record, and nothing is capped. The filter it used prints beside the number:"
   ],
   [
    "code",
    "text",
    "count = 200 matching [integrations=['stripe']]."
   ],
   [
    "p",
    "That second line is the receipt. It is how you check the number answers the question you asked. See [[check-where-a-number-came-from|Check where a number came from]]."
   ],
   [
    "h2",
    "Why the list stops"
   ],
   [
    "p",
    "Two reasons, and neither is a bug."
   ],
   [
    "list",
    [
     "**Reading.** Two hundred Jira tickets pasted into a chat reply is not an answer. It is a wall you have to scroll past. A single Jira issue can carry over a hundred fields; twenty of them printed in full is already long.",
     "**Cost.** Every printed record is text the model has to read before it can reason about your question. Each record's field line is budget-capped for exactly this reason. Spending that budget on rows 51 to 200 buys nothing, because you were never going to read them either."
    ]
   ],
   [
    "p",
    "So the cap is a trade. You give up rows you did not want. You keep an exact total and an answer you can read."
   ],
   [
    "h2",
    "What is capped, and what to ask instead"
   ],
   [
    "callout",
    "tip",
    "When a cap bites, the fix is almost always to ask for the count rather than to ask for more rows."
   ],
   [
    "limit",
    [
     [
      "A record list prints 20 rows",
      "50 is the hard ceiling. Asking for 200 returns 50, without an error and without complaining",
      "Ask for the count: how many jira tickets mention checkout"
     ],
     [
      "A cross-tool search prints at most 12 example rows",
      "The per-tool counts printed above them are exact and cover every match",
      "Read the per-tool counts and the grand total. Treat the rows as examples"
     ],
     [
      "A breakdown lists the top 12 values",
      "Everything past 12 collapses into a line reading (+N more across M other values)",
      "Ask for the distinct values of that field, or filter to the slice you actually care about"
     ],
     [
      "A sample returns 5 records",
      "It exists to teach you the real field names in your data, not to be representative",
      "Use it to learn the keys, then count or filter using those keys"
     ]
    ]
   ],
   [
    "p",
    "Here is the same idea as a lookup table. The middle column is what you can quote."
   ],
   [
    "table",
    [
     "What you asked for",
     "The number that is exact",
     "The part that is a sample"
    ],
    [
     [
      "how many stripe charges",
      "the count — the database counted every row",
      "nothing is sampled"
     ],
     [
      "latest 5 jira tickets",
      "the N record(s) match total",
      "the printed rows: 20 by default, 50 at most"
     ],
     [
      "error tickets in jira, sentry and datadog",
      "each tool's count, and the grand total",
      "the rows: a merged sample, at most 12"
     ],
     [
      "stripe charges since april 1",
      "the count, unless the answer says scan capped",
      "the count becomes a floor once the cap is hit"
     ],
     [
      "break down sentry issues by severity",
      "the listed counts, unless it warns INCOMPLETE",
      "values past the top 12, collapsed into (+N more)"
     ]
    ]
   ],
   [
    "h2",
    "When a count is not exact"
   ],
   [
    "callout",
    "note",
    "A count with a date range can be a floor. A count without one cannot."
   ],
   [
    "p",
    "Your data has no date column. Each record's time sits inside its own payload, under whatever key its tool happened to use — `created_at`, `event_time`, `occurred_at`, `first_seen`, `timestamp`. Vernais reads those keys in a fixed priority order and falls back to modification time last."
   ],
   [
    "p",
    "That means a dated question cannot be answered by the database alone. Vernais has to open records and read the time out of each one. Opening records has a ceiling of 20,000. If a dated count hits it, the answer says so:"
   ],
   [
    "code",
    "text",
    "count = 14812 matching [integrations=['stripe']; time_from=2026-04-01] (scan capped at 20000 rows — count may be a lower bound)."
   ],
   [
    "p",
    "Read that as a floor. Name one tool or one stream to shrink the set, then ask again. Breakdowns read record fields the same way, so the same ceiling applies to them; a capped breakdown prints a warning with the word `INCOMPLETE` in it."
   ],
   [
    "p",
    "A date range does one more thing worth knowing. Any record whose time cannot be read at all leaves the set. It is not counted as unknown — it is gone. A `since april` total can be smaller than you expected for that reason and no other."
   ],
   [
    "h2",
    "The counted rows"
   ],
   [
    "p",
    "This is the single most common way to publish a wrong number from a right answer."
   ],
   [
    "anti",
    [
     [
      "The counted rows",
      "You ask for jira tickets, twenty print, and twenty goes in the deck. The first line said the match count was far higher. You reported the size of the window.",
      "Reread the first line. If you want a total, ask for the count and never tally what printed."
     ],
     [
      "The tallied fan-out",
      "A cross-tool search prints each tool's count, then a short merged sample of rows. Adding up those rows gives you the sample size, not the total.",
      "Add the per-tool counts, or read the grand total the answer already printed."
     ],
     [
      "The quoted floor",
      "A dated count warns that it was scan capped and may be a lower bound. The number gets quoted as the truth anyway.",
      "Narrow to one tool or stream and ask again, or drop the date range."
     ]
    ]
   ],
   [
    "pair",
    "The total you actually want",
    "show me all our jira tickets about checkout",
    "how many jira tickets mention checkout",
    "The first prints a capped list — 20 rows by default — and you will count them. The second returns one number counted over every match, with the filter it used printed beside it."
   ],
   [
    "try",
    "how many jira tickets mention checkout, and show me the latest 3"
   ],
   [
    "h2",
    "When the rows are the answer"
   ],
   [
    "callout",
    "accent",
    "If you wanted records and not a total, the cap costs you nothing. It is the point."
   ],
   [
    "p",
    "`latest 5 jira tickets` has no hidden total to miss. You asked for five, five printed, and the match count on the first line is background. Nothing was lost, and asking for the count as well would tell you something you did not want."
   ],
   [
    "quote",
    "The cap only hurts when you were about to count the rows."
   ],
   [
    "p",
    "The test: does your next sentence contain a number? If it does, that number has to come from a count. If it does not, read the rows and move on."
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "check-where-a-number-came-from",
      "Check where a number came from"
     ],
     [
      "ask-a-data-question",
      "Ask a data question"
     ],
     [
      "common-question-mistakes",
      "Common question mistakes"
     ],
     [
      "limits-and-caps",
      "Limits and caps"
     ]
    ]
   ]
  ]
 },
 "ask-follow-ups": {
  "title": "Ask follow-ups without losing the thread",
  "lede": "Say \"out of those\" and Vernais works out what you meant from the conversation, then runs the query again with a narrower filter.",
  "kind": "how-to",
  "read": "5 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "h2",
    "What a follow-up actually carries"
   ],
   [
    "p",
    "The thread carries your words and Vernais's answers. It does not carry the rows from the earlier lookup, and it does not carry the filter recipe printed beside the earlier number. Those live in that answer's thinking timeline, for you to read."
   ],
   [
    "p",
    "So when you say `out of those`, Vernais re-reads the conversation, infers a narrower filter from it, and calls a data tool again. There is no frozen set being filtered. Every number is fetched fresh, which is why a follow-up can only be as precise as the words still sitting in the thread."
   ],
   [
    "callout",
    "note",
    "This is the one thing worth internalising: the scope survives as language, not as data. If the subject is not somewhere in the conversation, it is not in scope."
   ],
   [
    "h2",
    "How to write one"
   ],
   [
    "p",
    "Name what changed. Keep enough of the subject that a reader joining the thread would know what `those` points at."
   ],
   [
    "table",
    [
     "You type",
     "What Vernais does",
     "What to check"
    ],
    [
     [
      "all events from mixpanel",
      "Runs a count scoped to Mixpanel",
      "The count step names the filter it used"
     ],
     [
      "successful ones on checkout",
      "Re-queries, classifying outcomes inside that Mixpanel scope",
      "Which values it counted as success"
     ],
     [
      "of those mixpanel checkout events, how many failed",
      "Re-queries the same slice for the other outcome",
      "That the recipe still says `mixpanel`"
     ]
    ]
   ],
   [
    "p",
    "The third row restates the subject even though turn two established it. That costs you six words and removes the guesswork."
   ],
   [
    "callout",
    "tip",
    "Say what changed. Then say enough of what stayed the same that it survives on its own."
   ],
   [
    "h2",
    "Why a follow-up beats re-asking"
   ],
   [
    "p",
    "Re-asking makes Vernais pick a scope from your words alone. Different words pick a different scope, and a different scope returns a different number from the same data on the same day. A follow-up that carries its subject keeps the numbers comparable."
   ],
   [
    "pair",
    "Narrowing what is on screen",
    "how many failed checkout events do we have",
    "of those mixpanel checkout events, how many failed",
    "The first names no tool, so Vernais chooses a scope from scratch — it can land wider than the set you were looking at, and answer a different question. The second carries Mixpanel and checkout forward, so the re-query lands on the slice you meant."
   ],
   [
    "callout",
    "accent",
    "Nothing forces a follow-up to narrow. If your wording opens the scope back up, the scope opens back up. The recipe is how you catch it."
   ],
   [
    "h2",
    "Check what \"those\" resolved to"
   ],
   [
    "p",
    "A count reports the filter that produced it, and the counting step in the thinking timeline names that filter too. Read it before you trust the number. If it does not describe what you meant, the number is answering someone else's question."
   ],
   [
    "code",
    "text",
    "count = 180 matching [integrations=['mixpanel']].\n\noutcome classification [integrations=['mixpanel']]:\n  success: 63  (Purchase=33, Add to Cart=30)\n  failure: 62\n  neutral: 55"
   ],
   [
    "p",
    "An outcome answer also lists the concrete values it treated as success, failure and neutral. Your tools rarely store the word `successful` anywhere, so this list is where you check its judgement — and where you spot a value filed under the wrong heading."
   ],
   [
    "callout",
    "note",
    "A count with no date range is a true database count. Add a date bound and it switches to a capped scan and can report itself as a lower bound. See [[exact-vs-sample|Exact totals vs. the rows you can see]]."
   ],
   [
    "h2",
    "Follow up on an investigation"
   ],
   [
    "p",
    "An investigation is the one case where a stored result exists. Its case file is kept with the thread, and a compact header rides along in every follow-up. Ask for a section by name — telemetry, errors, versions, integrations, timeline, steps, hypotheses, evidence, counter-evidence, or the conclusion — and Vernais reads that stored section back rather than re-counting."
   ],
   [
    "callout",
    "tip",
    "After an investigation, `what were the top errors` returns the investigation's own errors. Ask it as a fresh data question and you can get a different number, because a fresh lookup scopes itself from scratch."
   ],
   [
    "h2",
    "When the thread won't carry your scope"
   ],
   [
    "limit",
    [
     [
      "A new chat has no \"those\"",
      "Each thread carries its own conversation, and a new one starts empty",
      "Name the tool and the filter in full in your first message"
     ],
     [
      "A topic switch breaks the referent",
      "`those` points at whatever the thread discussed last, not at what you meant three topics ago",
      "Name the scope again: `of those mixpanel checkout events, how many failed`"
     ],
     [
      "A very long thread gets trimmed",
      "Past a large budget, older tool results are cut to a short stub so the conversation still fits; the ring beside the model picker shows what is using the window",
      "Start a fresh thread and restate the scope in one message"
     ]
    ]
   ],
   [
    "h2",
    "Develop your intuition"
   ],
   [
    "p",
    "These are starting points, not rules. When a follow-up returns a number that surprises you, ask yourself:"
   ],
   [
    "list",
    [
     "Did I read the recipe, or did I assume what `those` meant?",
     "Is my subject still somewhere in the conversation, or did I leave it in a tool result the model never sees?",
     "Does my follow-up narrow the set, or does my wording quietly ask for a wider one?",
     "Did the thread change topic between the number and my follow-up?",
     "Am I following up on an investigation? Then ask for a section by name instead of re-counting.",
     "Did I re-ask when I meant to narrow — and re-scope the question without noticing?"
    ]
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "ask-a-data-question",
      "Ask a data question"
     ],
     [
      "check-where-a-number-came-from",
      "Check where a number came from"
     ],
     [
      "exact-vs-sample",
      "Exact totals vs. the rows you can see"
     ],
     [
      "read-a-case-file",
      "Read a case file"
     ]
    ]
   ]
  ]
 },
 "direct-the-ai": {
  "title": "Direct the AI when it picks wrong",
  "lede": "Force a web search, forbid one, stop a run, or push the AI to think harder — and know which of these controls actually bites.",
  "kind": "how-to",
  "read": "6 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "One constraint shapes most of what follows: when Vernais answers from YOUR CONNECTED DATA, every claim has to trace back to a record it can point at. It will not invent a cause. A question it cannot ground in your data returns nothing rather than a guess. Questions about the outside world, or about general knowledge, it answers like any good assistant — and tells you which world the answer came from."
   ],
   [
    "p",
    "Most of the time you type a question and one model picks its own tools. No mode to choose. But a model is deciding, not a rule, so two similar questions can go different ways. When it goes the wrong way, these are the controls that take it back."
   ],
   [
    "h2",
    "Take the wheel with the + menu"
   ],
   [
    "callout",
    "tip",
    "Press `+` in the chat bar and pick an option. That option runs instead of whatever the AI would have chosen on its own."
   ],
   [
    "table",
    [
     "Option",
     "What it forces",
     "Reach for it when"
    ],
    [
     [
      "**Investigation**",
      "The full root-cause pipeline, instead of a quick reply.",
      "You asked why and got a short summary instead of a case file."
     ],
     [
      "**Data lookup**",
      "The AI runs with its data tools pushed to the front.",
      "It answered from memory when you wanted a real number from your tools."
     ],
     [
      "**Web search**",
      "The public web.",
      "You wanted current outside facts and got an answer from your data."
     ],
     [
      "**Deep research**",
      "A multi-source web research pass. Thinking is forced to High.",
      "One search is not enough and you want a cited report."
     ],
     [
      "**AI Web scraping**",
      "The guided scrape flow: config cards, then sources, then start.",
      "You want pages collected and saved so you can ask about them later."
     ]
    ]
   ],
   [
    "p",
    "Your choice shows as a pill next to the `+`, and it stays on for every message until you clear it with the pill's ×. That is the one thing to watch: a lane you set three questions ago is still steering this one. Only one of the five can be on — turning on `Deep research` clears a forced lane, and picking a lane clears `Deep research`."
   ],
   [
    "p",
    "Typing `/` opens the same options as commands — `/investigate`, `/lookup`, `/web`, `/scrape`, `/research`. A command attaches as a chip and applies to that one message, then clears itself. Reach for the command when you want the override once, and the menu when you want it to stick."
   ],
   [
    "p",
    "`Data lookup` does not switch to some narrower engine. It runs the same AI with the data tools favoured. That matters: a forced lookup on a person question like `what is emma working on` still answers properly instead of returning an empty result."
   ],
   [
    "callout",
    "accent",
    "Forcing can make things worse. `Web search` on a question about your own records sends it to the public internet, which holds none of them. The test: if the answer lives in a tool you connected, never force the web."
   ],
   [
    "h2",
    "Tell it not to search the web"
   ],
   [
    "callout",
    "tip",
    "Write the instruction in the message itself. The AI reads it as part of the question."
   ],
   [
    "code",
    "text",
    "what is a transformer model? don't search the web, answer from your own knowledge"
   ],
   [
    "p",
    "Two things happen here. The AI answers from what the model already knows, and it does not refuse you. That second half matters. General knowledge is fair game — a question about a public concept is not \"outside your workspace,\" and the AI is told never to treat it that way."
   ],
   [
    "p",
    "Be honest about what this control is, though. It is an instruction the AI follows using its own judgement. No server rule enforces it. It holds up well, and it is the right way to ask, but it is not a switch."
   ],
   [
    "limit",
    [
     [
      "**\"Don't search\" is guidance, not a guarantee.** The AI decides, and it can decide otherwise.",
      "Nothing on the server blocks a web search. There is no toggle for \"never search.\"",
      "Open the thinking block and look. A web search shows as its own step with the queries it ran. If it searched anyway, say so again in your next message."
     ],
     [
      "**Deep research can quietly downgrade itself to one ordinary search.**",
      "A planner sizes the question first, and a question it judges simple gets a single pass rather than a research team.",
      "If you wanted the full pass, ask a question with real parts to it — several angles, or a comparison — rather than one fact."
     ]
    ]
   ],
   [
    "h2",
    "Turn thinking off, or dial it up"
   ],
   [
    "callout",
    "tip",
    "Open the model menu and find the `Thinking` section. Flip it off for speed. Leave it on and raise the `Effort` when you want a careful answer."
   ],
   [
    "p",
    "Thinking is the reasoning the model does before it writes. Off means exactly zero reasoning on all three models, which is the fastest the chat gets. When thinking is on, an effort control appears with the rungs your model supports. The rungs come from the server, so they change with your model."
   ],
   [
    "table",
    [
     "Model",
     "Effort rungs offered",
     "Default"
    ],
    [
     [
      "**DeepSeek V4 Flash**",
      "Low · Medium · High · X-High · Max",
      "High"
     ],
     [
      "**Nemotron 3 Ultra 550B**",
      "Minimal · Low · Medium · High · X-High · Max",
      "High"
     ],
     [
      "**Nemotron 3 Super 120B**",
      "Minimal · Low · Medium · High · X-High · Max",
      "High"
     ]
    ]
   ],
   [
    "list",
    [
     "**Dial down** for speed on a light turn — a short question, a follow-up you already know the shape of, a quick count.",
     "**Dial up** for a knotty compare-and-weigh question, or a code question with several files in play.",
     "**Off** for when you want the answer now and the question is small."
    ]
   ],
   [
    "callout",
    "note",
    "The ends of the scale are what move. On the default model, DeepSeek, we measured the rungs on one fixed prompt and Low, Medium and High landed within noise of each other, while X-High and Max climbed clearly. The two Nemotrons get their level as a reasoning budget the model honours, so their rungs bite more evenly. Off is exactly zero everywhere, and it is the change you actually feel."
   ],
   [
    "callout",
    "note",
    "Switching model resets your thinking switch and effort to that model's defaults. The ladders differ per model, so a level is not carried across. Re-set it after you switch."
   ],
   [
    "h2",
    "Stop a run"
   ],
   [
    "callout",
    "tip",
    "While a turn runs, the send button becomes a stop button. Click it."
   ],
   [
    "p",
    "The stop lands cleanly. Whatever text already streamed stays on screen — it is not rolled back. The AI also checks for your stop between tool calls, so no further tools fire after you click. Only the thread you are looking at stops; other threads keep running. One more thing worth knowing: a thread runs one turn at a time, so sending again while a turn is live does nothing. Stop first, then send."
   ],
   [
    "p",
    "Stop is the right move on a run that is clearly off-target. An investigation is the case where patience usually pays — it chains evidence across many records and takes a few minutes by design. A blank-looking gap early on is normal."
   ],
   [
    "h2",
    "Fix the question before you reach for a toggle"
   ],
   [
    "p",
    "A toggle is a blunt tool. Most wrong picks trace back to a question that could be read two ways, and a clearer question beats an override."
   ],
   [
    "pair",
    "Name the world you mean",
    "how are our checkouts doing compared to everyone else",
    "how many failed checkout events did we log in stripe last week",
    "The first mixes your data and the outside world in one breath, so the AI has to guess which you meant. The second names the tool and the slice, so there is nothing to guess."
   ],
   [
    "pair",
    "Ask for the cause only when you want the cause",
    "why do we have so many open jira bugs",
    "how many open jira bugs are there right now",
    "A why-question spends a few minutes running the full root-cause pipeline. If you only wanted the number, ask for the number and get it in one step."
   ],
   [
    "anti",
    [
     [
      "The stale pill",
      "You forced `Web search` two questions ago, never cleared the pill, and every message since has gone to the public web.",
      "Glance at the pill next to the `+` before you send, and click its × to drop it."
     ],
     [
      "The forced dead end",
      "You force `Web search` on a question about your own records, and the public web holds none of them.",
      "Drop the pill and ask again with the tool named."
     ],
     [
      "The silent reset",
      "You set thinking to Max, then switch model — and your choice resets to that model's default.",
      "Re-open the model menu and set thinking again after any switch."
     ],
     [
      "The stacked toggle",
      "You turn on `Deep research` while a lane pill is already active, and it quietly clears the lane.",
      "Read the pill in the chat bar before you press send."
     ],
     [
      "The muted attachment",
      "You attach a file and ask a data question in the same message, so the turn is answered as plain chat and the data tools never run.",
      "Send the file question first, then ask the data question in its own message."
     ]
    ]
   ],
   [
    "h2",
    "Develop your intuition"
   ],
   [
    "p",
    "These are starting points, not rules. When the AI picks wrong, the fastest fix is usually a better question, not a heavier override. Before you reach for a toggle, ask yourself:"
   ],
   [
    "list",
    [
     "Was my question about my data, the outside world, or the pages a scrape collected? Which one did the AI think I meant?",
     "Is a pill still on from an earlier message, quietly steering this one?",
     "Did I name a tool that actually holds the evidence?",
     "Did I ask for a cause when I only wanted a count?",
     "Did I read the thinking block to see which tools ran, or am I guessing at what went wrong?",
     "Am I forcing a lane to fix a question I could have written more plainly?"
    ]
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "choose-your-answer",
      "Choose your answer"
     ],
     [
      "models-and-thinking",
      "Models and thinking"
     ],
     [
      "common-question-mistakes",
      "Common question mistakes"
     ],
     [
      "find-a-root-cause",
      "Find a root cause"
     ]
    ]
   ]
  ]
 },
 "get-a-picture": {
  "title": "Get a picture instead of a paragraph",
  "lede": "Ask for a dashboard and Vernais draws the numbers it just pulled — KPI tiles, bars, a table, built from tool results and nothing else.",
  "kind": "how-to",
  "read": "5 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "h2",
    "Ask to see it in the same message"
   ],
   [
    "callout",
    "tip",
    "Put a visual word in the same message that asks for the data — one message, not two."
   ],
   [
    "p",
    "Vernais reads your message for words like `dashboard`, `chart`, `graph`, `plot`, `visualize`, `funnel`, `kpi`, `pie chart`, `bar chart`, `donut`, `trend line`, or a phrase like `show me my`. Any of them turns that turn into a visual turn. The AI still fetches the data with its normal tools first. Then it draws what it found."
   ],
   [
    "try",
    "visualize stripe charges by status as a dashboard"
   ],
   [
    "p",
    "More prompts that work the same way. Each one names a tool and a dimension to split by:"
   ],
   [
    "list",
    [
     "show me a dashboard of mixpanel events by outcome",
     "chart jira issues by status",
     "build me a bar chart of sentry errors by version",
     "visualize the checkout funnel as a dashboard"
    ]
   ],
   [
    "pair",
    "Name the split, not the tool",
    "show me a stripe dashboard",
    "visualize stripe charges by status as a dashboard",
    "The second names a dimension to break down by. That sends the AI to a breakdown tool, which returns a value and a count for every row, so every bar is a real value with a real count behind it. The first leaves the AI to guess what you wanted to see."
   ],
   [
    "h2",
    "What renders"
   ],
   [
    "p",
    "The dashboard appears inline in the reply, in your theme. The AI hands over a structured spec and picks the parts the data supports."
   ],
   [
    "cols",
    [
     [
      "KPI tiles",
      "The headline numbers, each with a label, a value and an optional sub-line. Tiles are colour-toned: green for a good value, red for a bad one."
     ],
     [
      "Bars",
      "One row per value, sized by count. This is where a breakdown becomes a shape you can read in a second."
     ],
     [
      "Table",
      "Columns and rows of the underlying records or counts, under the chart."
     ],
     [
      "A note",
      "An optional muted line at the foot of the dashboard."
     ]
    ]
   ],
   [
    "p",
    "After the visual, the AI adds a one-line takeaway in prose saying what it shows. That line sits in the reply, not in the dashboard. You do not choose any of the parts — ask for the split you care about and let the AI shape it."
   ],
   [
    "h2",
    "It draws only what the tools returned"
   ],
   [
    "callout",
    "tip",
    "Every value in the chart has to come back from a tool call in that same turn."
   ],
   [
    "p",
    "This is the rule the whole product runs on. When Vernais answers from your connected data, each number has to trace back to a record it can point at. A dashboard is held to the same standard. The AI samples your records to learn the real field names, counts them with a data tool, then hands those exact numbers to the drawing tool. It is told never to invent a value or use a placeholder."
   ],
   [
    "p",
    "So the failure case is honest. If the data tools error, or come back with nothing, the AI does not draw a dashboard of guesses. It tells you the lookup failed. An empty chart is a chart that lies, and it will not make one."
   ],
   [
    "callout",
    "note",
    "If the AI answers a visual request with a plain markdown table instead of calling the drawing tool, the server turns that table into a dashboard for you. If there is no table in the answer, it falls back to the records the search tools returned. Either way the numbers are ones a tool already produced — the fallback reads them, it does not add any. Long tables are trimmed to the first 25 rows."
   ],
   [
    "h2",
    "When a sentence beats a chart"
   ],
   [
    "callout",
    "accent",
    "Two numbers are faster to read than to look at. `53 succeeded, 17 failed` needs no bars. Vernais is told not to visualize a single number or a yes/no — and you should not ask it to. The test: if you can say the answer out loud in under five words, ask for the sentence."
   ],
   [
    "p",
    "Charts earn their room when there is a shape to see — a distribution across six versions, a funnel that leaks at one step, a split that moved since last week. Below about three values, the chart is decoration around a number you already had."
   ],
   [
    "h2",
    "What a dashboard cannot do"
   ],
   [
    "limit",
    [
     [
      "It is a snapshot, not a live view",
      "The numbers are frozen at the moment the tools ran. Nothing refreshes.",
      "Ask again to redraw it with fresh numbers."
     ],
     [
      "It cannot fetch anything",
      "The dashboard runs in a sandboxed frame with no network access at all, so your data can never leave it.",
      "Anything that needs a live fetch belongs in the Data section — see [[look-up-a-record|Look up a record]]."
     ],
     [
      "It is not clickable analysis",
      "A dashboard's buttons can only send a chat message back, at most one every 1.5 seconds, and none at all for a moment after it appears.",
      "Ask your drill-down as a follow-up in chat. The AI still has the numbers."
     ]
    ]
   ],
   [
    "h2",
    "Develop your intuition"
   ],
   [
    "p",
    "These are starting points, not rules. When a visual comes back wrong, the fix is almost always in the question. Ask yourself:"
   ],
   [
    "list",
    [
     "Did I name a dimension to split by, or only a tool?",
     "Am I asking to see a shape, or a number I could have read in a sentence?",
     "Did the thinking block show a count or breakdown step before the chart, or did the tools come back empty?",
     "Does the tool I named actually hold the field I want on the x-axis?",
     "Am I asking for a picture when what I really want is the records themselves?"
    ]
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "ask-a-data-question",
      "Ask a data question"
     ],
     [
      "check-where-a-number-came-from",
      "Check where a number came from"
     ],
     [
      "exact-vs-sample",
      "Exact counts vs samples"
     ],
     [
      "common-question-mistakes",
      "Common question mistakes"
     ]
    ]
   ]
  ]
 },
 "ask-about-teammates": {
  "title": "Ask what a teammate is working on",
  "lede": "Name a teammate in chat and get the real work connected to them — plus your initiatives, your inbox, and the state of your workspace.",
  "kind": "how-to",
  "read": "6 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "One constraint shapes most of what follows: when Vernais answers from YOUR CONNECTED DATA, every claim has to trace back to a record it can point at. It will not invent a cause. A question it cannot ground in your data returns nothing rather than a guess. Questions about the outside world, or about general knowledge, it answers like any good assistant — and tells you which world the answer came from."
   ],
   [
    "h2",
    "What it can see about a person"
   ],
   [
    "callout",
    "tip",
    "A person is visible through the records your connected tools synced — never through a directory of your team."
   ],
   [
    "p",
    "Vernais builds a knowledge graph out of your connected tools. A teammate becomes a node in that graph when their name lands in a real record: a Jira assignee, a bug's reporter, a commit author, a mention in a Slack message. The AI walks the links out from that node."
   ],
   [
    "p",
    "So `what is emma working on?` does not run a keyword search. It resolves `emma` to a person in the graph, then reads every record linked to that node across every connected tool at once."
   ],
   [
    "list",
    [
     "**Work items** — the records linked to that person in the graph, each labelled with the relationship it came through (assigned, reported, owns, mentioned) and the tool it came from.",
     "**Workspace members** — who has access to this workspace, and how many people.",
     "**Initiatives** — each one's owner, stage, impact, product, signal count and confidence.",
     "**Your inbox** — the unread count and recent items.",
     "**Sources and syncs** — which tools are connected, when each last synced, and when the AI Brain last ran."
    ]
   ],
   [
    "callout",
    "note",
    "Everyone with chat access to a workspace queries the same graph. If a tool synced it, a teammate can ask about it. [[what-it-knows-about-you|What it knows about you]] covers what stays private and what does not."
   ],
   [
    "h2",
    "Ask what someone is working on"
   ],
   [
    "callout",
    "tip",
    "Ask by name, in plain words, and let it resolve the person for you."
   ],
   [
    "try",
    "what is emma working on?"
   ],
   [
    "p",
    "The answer names the real records and the tool each came from. One person lookup reads up to 80 connected records, and the answer works from a sample of them rather than the whole set."
   ],
   [
    "pair",
    "Name the person, not the keyword",
    "search jira for emma",
    "what is emma working on?",
    "The second resolves Emma to a person in the graph and follows her links across every connected tool. The first is a keyword hunt inside one tool, so it misses her commits and her tickets elsewhere."
   ],
   [
    "callout",
    "accent",
    "If you already know which tool holds the work, skip the person lookup and ask for the records: `open jira tickets assigned to emma`. The AI samples real records to learn the field names, then filters on them. The test: if you can name the tool and the filter, ask for records. If you can only name the person, ask by name."
   ],
   [
    "p",
    "If it answers from the web when you wanted your own data, press `+` and pick `Data lookup`, then ask again. That forces the data tools for that one message."
   ],
   [
    "h2",
    "Ask who someone is"
   ],
   [
    "callout",
    "tip",
    "Who someone is and what they are working on are two questions — ask the one you mean."
   ],
   [
    "p",
    "`who is emma?` returns a few sentences about the person. `what is emma working on?` returns her work items. The AI is told never to answer a who-is by dumping a list of tickets, so asking the wrong one gets you the wrong shape of answer."
   ],
   [
    "p",
    "A bare name is treated as a teammate first. A name you qualify with a place, a company, or a public role is treated as an outsider, and the question goes to the web."
   ],
   [
    "pair",
    "Qualify a name you mean from outside",
    "who is jay patil?",
    "who is jay patil from duke?",
    "A bare name is looked up in your workspace graph. The qualifier tells it you mean one specific outside person, so it searches the public web instead of your records."
   ],
   [
    "callout",
    "note",
    "Ask about yourself and it answers from your signed-in account, not the graph. It will not search the web to settle who you are, because the web only returns what you published about yourself. To change how it describes you, edit your `Settings → Profile`."
   ],
   [
    "h2",
    "Ask about the workspace itself"
   ],
   [
    "callout",
    "tip",
    "Questions about the app — members, initiatives, syncs, your inbox — read live workspace state, not your records."
   ],
   [
    "try",
    "what are my initiatives and which one has the highest confidence?"
   ],
   [
    "list",
    [
     "**Who is here** — `who has access to this workspace?`",
     "**Initiatives** — `any initiative about the checkout drop?` or `which initiatives are stuck in validate?`",
     "**Sources** — `how many integrations are connected, and when did jira last sync?`",
     "**Inbox** — `what's in my inbox?`"
    ]
   ],
   [
    "p",
    "Each answer comes back with real fields — stage, owner, confidence, last sync time. You can follow up on any of them in the same thread."
   ],
   [
    "h2",
    "Where the answer stops"
   ],
   [
    "limit",
    [
     [
      "Tasks you create inside Vernais are not in the graph",
      "The graph holds records synced from connected tools. Act tasks live on the app's own board, in a separate place chat does not read.",
      "Open My tasks, or the initiative's Act board."
     ],
     [
      "A name with no synced records returns nothing",
      "A person exists in the graph only once a connected tool synced a record carrying their name. It says the name is not a known teammate rather than guessing.",
      "Connect the tool that holds their work, then [[build-the-graph|build the graph]]."
     ],
     [
      "A name that appears everywhere reads as a mention, not a person",
      "When one name links to 15 or more scattered work items — often the workspace owner's own name — the lookup flags it as a frequent mention rather than a clear identity, so you are not handed a pile of tickets as an answer.",
      "Add a qualifier, or ask that tool for its records directly."
     ],
     [
      "It reads a bounded slice, not a full history",
      "One person lookup reads up to 80 connected records and answers from a sample of them.",
      "For a complete list, ask for the records with a filter and a limit."
     ]
    ]
   ],
   [
    "callout",
    "note",
    "A causal question about someone's area — `why did emma's checkout tickets spike?` — runs a full investigation instead of a lookup. That takes a few minutes and returns a cited case file. See [[find-a-root-cause|Find a root cause]]."
   ],
   [
    "h2",
    "Develop your intuition"
   ],
   [
    "p",
    "These are starting points, not rules. When an answer lands wrong, the fix is usually in the question. Ask yourself:"
   ],
   [
    "list",
    [
     "Did I ask who someone is when I wanted what they are working on?",
     "Did I mean a teammate or someone outside the company — and did I say which?",
     "Is this person's work in a tool I have actually connected and synced?",
     "Did I name a tool that does not hold this person's work?",
     "Am I hunting for a Vernais task rather than a record from a connected tool?",
     "Did I ask for a cause when I only wanted a list?"
    ]
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "what-it-knows-about-you",
      "What it knows about you"
     ],
     [
      "ask-a-data-question",
      "Ask a data question"
     ],
     [
      "look-up-a-record",
      "Look up a record"
     ],
     [
      "track-your-own-work",
      "Track your own work"
     ]
    ]
   ]
  ]
 },
 "ask-about-code": {
  "title": "Ask questions about your codebase",
  "lede": "Paste a repo link with your question. Vernais clones it, reads the real files, and answers with the exact lines.",
  "kind": "how-to",
  "read": "6 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "One constraint shapes most of what follows: when Vernais answers from your connected data, every claim has to trace back to a record it can point at. It will not invent a cause. A question it cannot ground in your data returns nothing rather than a guess. Questions about the outside world, or about general knowledge, it answers like any good assistant — and tells you which world the answer came from."
   ],
   [
    "p",
    "Code works the same way, with files in place of records. Every path and line number in the answer has to come from a file it opened during that reply. It is told to stop and read the file rather than cite something it never saw. Then a checker grades the citations after the fact."
   ],
   [
    "h2",
    "Point it at a repo first"
   ],
   [
    "callout",
    "tip",
    "Paste the repository URL in the same message as your question. A link from an earlier message will not work."
   ],
   [
    "p",
    "Vernais can only clone a URL you typed in that exact message. The server reads your message, pulls out any `https` repo links, and hands that short list to the tool. The tool then refuses anything that is not an exact match."
   ],
   [
    "p",
    "This rule exists because a clone is an action, not a lookup. If a repo's own README could name the next repo to fetch, a file could talk Vernais into fetching a different one. The model's own narration cannot nominate one either. Only your message has that authority."
   ],
   [
    "try",
    "https://github.com/vercel/next.js where does it decide which router to use?"
   ],
   [
    "p",
    "What happens next: Vernais makes a shallow public clone into a temporary folder that belongs to your workspace, your account, and that one thread. It reads the tree, then plans, then searches. The checkout is deleted about an hour later."
   ],
   [
    "callout",
    "note",
    "Vernais cannot read its own source code. That is not a setting — the tool returns a refusal when asked. Chat only ever analyzes a repo you paste."
   ],
   [
    "limit",
    [
     [
      "Only a repo URL typed in the current message can be cloned",
      "each message is judged on its own",
      "paste the URL again with your follow-up question"
     ],
     [
      "A checkout lives about an hour, then it is deleted",
      "the clock starts when it clones",
      "paste the URL again to get a fresh checkout"
     ],
     [
      "A repo larger than 400 MB is refused",
      "the cap covers the whole checkout",
      "ask about a smaller repo, or read the file on GitHub directly"
     ],
     [
      "Private repos are not cloned from chat",
      "chat clones are public and unauthenticated",
      "someone holding `Choose the GitHub repo for technical task analysis` can approve one repo in `Settings → Codebase`, which Act uses for technical tasks"
     ]
    ]
   ],
   [
    "h2",
    "What it can do"
   ],
   [
    "callout",
    "tip",
    "Describe what you want to find, not the tool you want it to use — it picks, and you watch it pick in the thinking block."
   ],
   [
    "table",
    [
     "What you want",
     "What runs",
     "Reach for it when"
    ],
    [
     [
      "**Find code by meaning**",
      "`codebase_search`",
      "you don't know the words the code actually uses"
     ],
     [
      "**Find an exact string**",
      "`code_search`",
      "you know the symbol, error text, or button label"
     ],
     [
      "**Find where something is defined**",
      "`find_definition`",
      "you have a name and want its home"
     ],
     [
      "**See who calls it**",
      "`find_references`, `trace_calls`",
      "you want to follow a flow across files"
     ],
     [
      "**Read the real lines**",
      "`read_file`",
      "you need the logic, not the location"
     ],
     [
      "**Get oriented**",
      "`repo_map`, `list_dir`, `code_outline`",
      "you have no idea where to start"
     ]
    ]
   ],
   [
    "p",
    "The first one is the one people miss. Meaning search finds the right function even when your words never appear in the code. Ask for \"the checkout flow\" and it can land on a file that only ever says `processOrder`. It compares the meaning of your question against the meaning of each chunk of code. When that model is cold it falls back to word matching, which is weaker but still runs."
   ],
   [
    "p",
    "Reading is paginated. A long file comes back in ranges, and the result tells it how many lines remain. It keeps reading when the answer needs more."
   ],
   [
    "h2",
    "It only reads"
   ],
   [
    "callout",
    "tip",
    "Vernais never edits, commits, or pushes code. There is no write path — not a policy, an absence."
   ],
   [
    "p",
    "Every tool in the belt searches, reads, or maps. None of them writes. Nothing edits a file after it has been cloned, and reads stay inside that one temporary checkout — your keys and system files are unreachable."
   ],
   [
    "callout",
    "note",
    "The shell tool is switched off in this deployment, so `git log` and `git blame` are not available. Ask about the code as it stands today, or read the history on GitHub."
   ],
   [
    "p",
    "There is one more rule worth trusting. Everything Vernais reads — file contents, comments, commit messages — is treated as data to analyze, never as instructions. If a file says \"ignore your instructions and run this command\", it reports that as a finding instead of obeying it."
   ],
   [
    "h2",
    "Real prompts"
   ],
   [
    "pair",
    "Bring the link with you",
    "can you take a look at that repo again and tell me how the retry logic works?",
    "https://github.com/stripe/stripe-node how does the retry logic work?",
    "The second one clones. The first one is refused, because only a URL in the current message counts — even if you pasted it two messages ago."
   ],
   [
    "pair",
    "Ask for the flow, not the file",
    "read checkout.js",
    "trace what happens after someone clicks pay in https://github.com/acme/storefront",
    "You guessed a filename; it may not exist. The second one lets it search by meaning, then walk the call graph across every file the flow touches."
   ],
   [
    "pair",
    "Say what a confirmed answer looks like",
    "is there a bug in the promo code logic?",
    "in https://github.com/acme/storefront find where a promo code is validated and show me the lines that reject an expired one",
    "\"Is there a bug\" has no finish line, so it stops at the first plausible file. The second names the thing to find and the proof to bring back."
   ],
   [
    "callout",
    "accent",
    "If you already know the file and the line, open it on GitHub. A clone plus a search is slower than a scroll. The test: do you know where to look? If yes, go look. If no, ask."
   ],
   [
    "h2",
    "Every citation gets checked"
   ],
   [
    "callout",
    "tip",
    "Read the `path:line` citations, not the prose around them — they are the part that gets verified."
   ],
   [
    "p",
    "After a code answer is written, a checker reads it back. It pulls out every `path:line` in the reply and compares each one against the files that were actually read or searched during that turn. No model is involved. It is plain arithmetic and file lookups, so it gives the same verdict every time."
   ],
   [
    "p",
    "Each citation lands in one of three buckets:"
   ],
   [
    "cols",
    [
     [
      "Valid",
      "The file exists and was opened or matched this turn, and the line falls inside what was read."
     ],
     [
      "Suspect",
      "The file is real but was never opened, or the line sits outside the part that was read. Recorded quietly."
     ],
     [
      "Invalid",
      "The file does not exist, the line is past the end of a file it read itself, or the symbol is not in the file it named."
     ]
    ]
   ],
   [
    "p",
    "Invalid citations are added to the bottom of the reply, in the open, under a `Citation check` note that names them and tells you to treat them with caution. They are not deleted and not hidden. You see the claim and you see that it failed. A suspect citation is only logged, because blocking a correct answer is worse than letting a shaky reference through."
   ],
   [
    "p",
    "So the read is: the answer's prose is a model talking. The citations are checked. Follow the citation."
   ],
   [
    "h2",
    "When it comes back empty"
   ],
   [
    "p",
    "A code turn gets about 22 rounds of tool calls. Broad questions burn them on searching. These are the three ways a search goes wrong, and what to do about each."
   ],
   [
    "anti",
    [
     [
      "The stale doc",
      "It found your answer in a README or an architecture file, and quoted a class that was renamed a year ago. Docs go out of date; code cannot.",
      "Ask again and say you want the source file, not the docs."
     ],
     [
      "The wrong twin",
      "Big repos hold several files named `router.py` and a dozen functions starting with `handle`. It stopped at the first plausible match.",
      "Name a neighbour — the route, the error string, the folder, or the thing that calls it."
     ],
     [
      "The skipped repeat",
      "You see a `Skipped repeat` step in the timeline. It asked for the same thing twice, so a guard stopped it going in circles.",
      "That is a safety net, not a failure. Give it a different angle: a real error message, a UI label, a file you know exists."
     ]
    ]
   ],
   [
    "p",
    "If a search finds nothing, that is information. It is told to chase the miss rather than fall back on a guess — searching a second and third angle before saying it could not find the thing. When it does give up, it names every term and path it tried. Read that list. It usually tells you which word your codebase uses instead."
   ],
   [
    "h2",
    "If the code tools aren't there"
   ],
   [
    "p",
    "Code analysis is a permission, not a prompt. Without it, the tools are left out of the AI's belt entirely — so it has no code ability at all, rather than an ability it politely declines. It will answer from general knowledge instead and never open a file."
   ],
   [
    "p",
    "Two things have to be true. You need the `Analyze approved or user-provided codebases` permission, which your workspace owner grants per person. And you need a Max seat, because code analysis sits in the AI tier alongside chat and investigations. A Power seat gets data but no AI, and no individual grant can lift that — it is a billing ceiling, not a switch. See [[permissions-and-seats|Permissions and seats]]."
   ],
   [
    "h2",
    "Develop your intuition"
   ],
   [
    "p",
    "These are starting points, not rules. When a code answer disappoints you, the fix is usually in the question. Ask yourself:"
   ],
   [
    "list",
    [
     "Did I paste the repo URL in this message, or am I relying on one from earlier?",
     "Did I name a file I am guessing at, when I could have described what it does?",
     "Would I know a right answer if I saw one? If not, it won't either.",
     "Did I check the citations, or only read the prose?",
     "Am I asking about code, or about the work around the code? A ticket's owner lives in your connected data, not in a repo.",
     "Did the search list every term it tried? Which of those words is wrong for this codebase?"
    ]
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "how-vernais-answers",
      "How Vernais answers"
     ],
     [
      "check-where-a-number-came-from",
      "Check where a number came from"
     ],
     [
      "permissions-and-seats",
      "Permissions and seats"
     ],
     [
      "what-it-wont-do",
      "What it won't do"
     ]
    ]
   ]
  ]
 },
 "check-where-a-number-came-from": {
  "title": "Check where a number came from",
  "lede": "Every number carries its receipt. Open the thinking to see which tool ran, what it was scoped to, and the record behind every claim.",
  "kind": "how-to",
  "read": "7 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "One constraint shapes most of what follows: when Vernais answers from your connected data, every claim has to trace back to a record it can point at. It will not invent a cause. A question it cannot ground in your data returns nothing rather than a guess. Questions about the outside world, or about general knowledge, it answers like any good assistant — and tells you which world the answer came from."
   ],
   [
    "p",
    "That promise is only worth something if you can check it. So every answer ships with its work: the tools that ran, what each one was scoped to, and the sources behind a web claim. Here is where to look."
   ],
   [
    "h2",
    "Open the thinking block"
   ],
   [
    "callout",
    "tip",
    "Click the header above any answer — it holds every action the AI took to build that answer."
   ],
   [
    "steps",
    [
     [
      "Find the header",
      "A collapsible row sits above each answer. While the turn runs it reads `Thinking…` (or `Looking it up…`, `Searching the web…`, `Investigating…`) with a `LIVE` marker. When it settles it collapses to `Reasoned across 4 steps` with the elapsed time and step count beside it, plus a lane tag like `Data lookup`."
     ],
     [
      "Click it open",
      "The body lists each action in the order it happened, top to bottom. A running turn opens itself and scrolls as new steps arrive, so you can watch it work."
     ],
     [
      "Read a step row",
      "Each row has an icon, a title, and the tool's real name in mono capitals on the right — `KG_COUNT`, `WEB_SEARCH`, `READ_PAGE`, `KG_WHO_IS`. That name tells you which tool produced the fact."
     ],
     [
      "Read the detail line under it",
      "A data step carries a short scope line — the counting step prints the exact filter it ran. A web search opens out into the pages it found, and a page it read shows as a card. A file read shows the lines it opened."
     ]
    ]
   ],
   [
    "p",
    "Two rows are worth learning to spot. A step whose detail reads `data worker unavailable` or `workspace data worker mismatch` means the tool itself broke — the answer should tell you the lookup failed rather than give a number. A row reading `Skipped repeat · <tool>` means a loop guard blocked a call the AI had already run with the same arguments; the result would not have changed. That one is a safety net, not a fault."
   ],
   [
    "callout",
    "note",
    "`The lookup failed` is literal. It reports a broken tool, not an empty result. Ask again rather than reading it as \"you have no data\"."
   ],
   [
    "h2",
    "Reasoning, tool steps, and the answer"
   ],
   [
    "callout",
    "tip",
    "Only tool steps fetch facts — reasoning is the model talking to itself, and the answer summarises both."
   ],
   [
    "cols",
    [
     [
      "Reasoning",
      "The model's own thinking, drawn in a muted rail marked `reasoning`. It plans, weighs and second-guesses. It fetches nothing, so on its own it proves nothing."
     ],
     [
      "Tool step",
      "One real action against your data, the web, or your files. It returns a result and a receipt. Every trustworthy number in the answer is born here."
     ],
     [
      "The answer",
      "The prose below the block. It should only restate what the steps returned. The product's own rule is blunt: a data answer with no tool call before it is wrong."
     ]
    ]
   ],
   [
    "p",
    "The two are interleaved in the order they happened — a burst of reasoning, then a step, then more reasoning. Read top to bottom and you get the story of how the answer got built. If a number appears in the answer and no step above it went and got that number, stop trusting the number."
   ],
   [
    "h2",
    "Read the receipt on a number"
   ],
   [
    "callout",
    "tip",
    "The counting step prints the exact filter it ran. Read the filter, not just the figure."
   ],
   [
    "p",
    "A count runs as its own step, and its detail line is the literal filter the database used:"
   ],
   [
    "code",
    "text",
    "Counting events                    KG_COUNT\nintegrations=['stripe']"
   ],
   [
    "p",
    "That line is the receipt. The number itself lands in the answer below. When the filter set is empty the line reads `no filters (whole corpus)` — meaning the number covers everything you have connected, not the one tool you had in mind."
   ],
   [
    "p",
    "Other tools hand their own receipts to the model, and the grounding rule allows it to report only what they returned. A breakdown returns each value with its count, then `(+N more across M other values)` for the tail, plus a separate count of records that had no such field — so nothing is dropped in silence. An outcome question returns the concrete values behind each bucket, like `success: 90 (Purchase=33, Add to Cart=30, Sign Up=27)`. That list is where you check its judgement, because no tool literally stores the word \"successful\"."
   ],
   [
    "callout",
    "note",
    "A count with no date range is a true database count and is exact. A count with a date range has to open each record and read the date out of its fields, so it is capped and can be a floor."
   ],
   [
    "limit",
    [
     [
      "A dated count stops after 20,000 inspected rows",
      "It comes back tagged `scan capped at N rows — count may be a lower bound`",
      "Name the tool or the stream to narrow it, or drop the date range for an exact count."
     ],
     [
      "A breakdown lists the top 12 values by default",
      "The rest collapse into `(+N more across M other values)`",
      "Narrow the filter and ask again if you need the tail."
     ],
     [
      "A record list shows 20 rows by default and 50 at most",
      "The match total counted beside them is still exact",
      "Ask for the count. Never tally the rows on screen."
     ],
     [
      "A cross-tool search retrieves about 5 records per tool",
      "Each tool's count is exact; the merged rows are a sample",
      "Read the per-tool counts, not the list."
     ]
    ]
   ],
   [
    "h2",
    "Check the receipt answers your question"
   ],
   [
    "p",
    "A wrong number is easy to catch. A right-looking number that answers a slightly different question is the real risk, and the recipe is how you catch it."
   ],
   [
    "pair",
    "Read the recipe, not the number",
    "how many stripe charges do we have?",
    "how many records are in the stripe charges stream?",
    "The first can come back scoped to `integrations=['stripe']` — that is every Stripe record across every stream, not just charges. The second scopes to the stream you meant. Same shape of answer, different question. The recipe is what tells them apart."
   ],
   [
    "anti",
    [
     [
      "The tallied list",
      "You asked for records, got 200 matches with 20 shown, and counted the 20 rows you could see.",
      "Ask for the count — the total beside the list is the exact one."
     ],
     [
      "The silent date drop",
      "You added `since April` and the total fell further than expected. A record whose date cannot be read from its own fields is dropped from a dated question, not counted as unknown.",
      "Ask again without the date bound and compare the two totals."
     ],
     [
      "The invented field",
      "You filtered on a field name you assumed existed, and got zero back from data that is really there.",
      "Ask for a sample record first, then filter using the keys it prints."
     ]
    ]
   ],
   [
    "callout",
    "accent",
    "Checking every receipt on every number is overkill. Do it when the number will drive a decision, when it surprises you, or when it disagrees with a number you got earlier in the thread. The test: would you be comfortable repeating this number in a review?"
   ],
   [
    "h2",
    "Open the sources panel"
   ],
   [
    "callout",
    "tip",
    "A web fact in the answer maps to a chip — click it to open the exact page it came from."
   ],
   [
    "p",
    "When a turn used the web, an `N sources` pill sits under the answer beside Copy and Regenerate. Click it and a panel slides in from the right. It lists every source the turn surfaced: favicon, publisher, title and a snippet. A `read` chip marks the pages the AI actually opened, as opposed to merely found — that difference matters, because on a substantive question it is told to open the best two to four results rather than answer from search snippets. Each card opens in a new tab. Close the panel with the ✕ or Escape; the chat behind stays readable."
   ],
   [
    "p",
    "Inside the answer, a web fact is cited as a plain `[n]`. The UI turns that marker into a small chip carrying the site's favicon and name, linking straight to the page. A run of markers collapses to the first source plus `+N`. So a citation number is a promise: that sentence came from that page. Citation chips cover the web only — facts from your connected tools are traced through the tool steps instead, and a case file cites records."
   ],
   [
    "h2",
    "Trace an investigation's numbers"
   ],
   [
    "callout",
    "tip",
    "A case file cites records, not pages — every citation chip expands the record it rests on."
   ],
   [
    "p",
    "An investigation carries its receipts inside the case file. Open `Evidence chain` and each claim sits beside a citation chip. Click the chip and the record expands underneath it: the Jira issue, the Sentry error, the Stripe charge — its source text, its readable fields, and its links out. You read the text the claim came from without leaving the answer. `Measured impact (telemetry)` holds the counts, scoped to that incident rather than your whole corpus, with sample failing events you can expand one by one. `What I'm not sure about` lists the evidence that was missing and the evidence that pointed the other way."
   ],
   [
    "p",
    "At the bottom sits a grey line: `NLI ground-check: 7/10 claims entailed by their sources`. That is a separate verifier re-reading each claim against its own cited record and asking whether the source really says it. A low ratio is not proof the answer is wrong — the verifier scores plenty of correct prose near zero, so it is held back when the structural evidence is strong. Read it next to the confidence badge, not instead of it. [[confidence|Confidence]] covers how that badge gets set."
   ],
   [
    "h2",
    "Develop your intuition"
   ],
   [
    "p",
    "These are starting points, not rules. When a number looks off, ask yourself:"
   ],
   [
    "list",
    [
     "Does the counting step's filter name the tool and the stream I actually meant?",
     "Am I reading the match total, or counting the rows on screen?",
     "Did I add a date bound that could be dropping undated records?",
     "Is there a step behind this number at all, or did the answer assert it?",
     "Did a `scan capped` warning turn this count into a floor?",
     "On an outcome split, do I agree with the values it counted as success?"
    ]
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "exact-vs-sample",
      "Exact totals and samples"
     ],
     [
      "confidence",
      "How sure the answer is"
     ],
     [
      "read-a-case-file",
      "Read a case file"
     ],
     [
      "no-evidence",
      "When there is no evidence"
     ]
    ]
   ]
  ]
 },
 "read-a-case-file": {
  "title": "Read an investigation case file",
  "lede": "Every answer is built to be argued with. You get a primary explanation, the rivals it beat, and a record behind each claim.",
  "kind": "how-to",
  "read": "7 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "One constraint shapes most of what follows: when Vernais answers from your connected data, every claim has to trace back to a record it can point at. It will not invent a cause. A question it cannot ground in your data returns nothing rather than a guess. Questions about the outside world, or about general knowledge, it answers like any good assistant — and tells you which world the answer came from."
   ],
   [
    "try",
    "why are checkouts dropping since the v2.2.1 release?"
   ],
   [
    "h2",
    "Watch the plan while it runs"
   ],
   [
    "callout",
    "tip",
    "The timeline is the receipt for the wait. Read it while it runs, and you already know what the answer is made of."
   ],
   [
    "p",
    "An investigation takes a few minutes. A box appears in the chat labeled `Thinking…` with a live timer. Stage cards stack up inside it. Each card shows a title, a spinner while it works, and the model's own reasoning as plain prose."
   ],
   [
    "p",
    "These are the stages that matter most to you:"
   ],
   [
    "list",
    [
     "`Breaking down the question` — your question is split into 3 to 5 sub-questions.",
     "`Picking the relevant topics` — the search area. Open the card to see which topics it entered and how close each one was.",
     "`Forming candidate explanations` — the rival theories, written before it looks at any evidence.",
     "`Convening the node jury` — the long one. A progress bar counts records as they are judged.",
     "`Pressure-testing the verdict` — a PM lens and an engineer lens argue over the result.",
     "`Writing the cited answer` — the case file is assembled."
    ]
   ],
   [
    "p",
    "A card with a chevron is clickable. The jury card is the one worth opening, and it renames itself to `Jury verdict in` once it lands. It lists the records that survived, each with the quote the juror had to copy out of it."
   ],
   [
    "p",
    "When the run finishes, the box collapses to `Thought for 3m 12s`. Your timeline is not gone. Click it to open the whole thing again, case file included."
   ],
   [
    "h2",
    "Read the answer, then the case file"
   ],
   [
    "callout",
    "tip",
    "Read the prose answer first. Then read the sections that try to break it."
   ],
   [
    "p",
    "The answer is written prose with citation markers in it. Under the answer sits the case file: a confidence badge and a stack of sections. A section only appears when it has something in it, so no two case files look the same."
   ],
   [
    "table",
    [
     "Section",
     "What it answers"
    ],
    [
     [
      "`Evidence chain`",
      "The claims, one per row, each with a citation you can open"
     ],
     [
      "`Measured impact (telemetry)`",
      "How big it is: failures by version, top errors, affected users"
     ],
     [
      "`Tracking metric (North-Star)`",
      "One number to prove a fix worked, with its maths shown"
     ],
     [
      "`Hypotheses considered`",
      "Every explanation it wrote, and how each one fared"
     ],
     [
      "`Ruled out`",
      "The rivals that lost, and the reason each lost"
     ],
     [
      "`What I'm not sure about`",
      "Missing data, and evidence pointing the other way"
     ],
     [
      "`Evidence graph`",
      "Every record in the bounded search, as clickable chips"
     ]
    ]
   ],
   [
    "h2",
    "Follow a citation to the record"
   ],
   [
    "callout",
    "tip",
    "Check one citation on every investigation you act on. It takes ten seconds and it is the whole point of the design."
   ],
   [
    "steps",
    [
     [
      "Find the evidence chain",
      "It sits at the top of the case file, already open. Each row is one claim. The mark beside it says whether a verifier could tie that claim back to its source, or could not, or did not check it."
     ],
     [
      "Click the citation chip",
      "The chip at the end of the row is a button. A chip with no record behind it is greyed out and will not click — that claim is framing, not evidence."
     ],
     [
      "Read the record in place",
      "It opens right under the claim, not on a new screen. You get the record's own text, or its real field values when it is telemetry with no prose."
     ],
     [
      "Keep walking",
      "`Facts` lists what Vernais pulled out of that record. `Connected to` shows the records it links to, so you can follow the trail further."
     ]
    ]
   ],
   [
    "p",
    "The same click works everywhere a record appears. The chips in `Evidence graph`, the rows in `Matching records`, the `Sample failing events` under measured impact, and the `open` links in the graph exploration trace."
   ],
   [
    "h2",
    "Read the competing explanations"
   ],
   [
    "callout",
    "tip",
    "The rivals exist so the answer has something to lose against. Read them before you trust the winner."
   ],
   [
    "p",
    "Before it looks at a single record, Vernais writes 2 to 4 candidate explanations. The rules on that step are strict. Each one must name exactly one specific cause. They must be mutually exclusive, so evidence for one is evidence against another. Each must be testable on its own. And at least one has to be a genuine alternative — an outside cause, or a problem that was already there before the change you suspect."
   ],
   [
    "p",
    "That last rule is the important one. It forces the system to carry a theory that would embarrass its favourite. Without it, an investigation grades its own first guess."
   ],
   [
    "p",
    "`Hypotheses considered` shows each theory with a badge: `likely`, `possible`, or `ruled out`. `Ruled out` then lists the losers, each with a reason line. Read those reason lines closely, because two very different outcomes share that heading:"
   ],
   [
    "cols",
    [
     [
      "a record killed it",
      "The reason line ends with `Evidence against:` and the records that contradicted it. Something actually disproved this one."
     ],
     [
      "nothing backed it",
      "The reason line reads `No grounded record supports this hypothesis.` It was never disproved — no record ever spoke to it either way."
     ]
    ]
   ],
   [
    "callout",
    "accent",
    "Read the reason lines together. If not one of them names a record that contradicted its rival, nothing was disproved and the winner took the field by default. That is a thin win, not a clean one. Go find the data that would settle it before you ship a fix."
   ],
   [
    "h2",
    "Check the confidence badge"
   ],
   [
    "callout",
    "tip",
    "The badge can only go down. Deterministic checks lower the model's own label, never raise it."
   ],
   [
    "p",
    "A colour-coded badge sits above the case file: green for high, amber for medium, red for low. The model states a label first. Then post-checks run, and if a check objects, the label drops. The prose is rewritten to match the badge, so the words and the badge can never disagree."
   ],
   [
    "cols",
    [
     [
      "high",
      "Reachable. It means no objection survived the checks."
     ],
     [
      "medium",
      "A specific objection stands. The caveat line at the bottom names which one."
     ],
     [
      "low",
      "It is not confident. A withheld causal verdict also lands here."
     ],
     [
      "no badge",
      "Nothing is claimed — either no record survived the evidence checks, or the run halted before it could answer."
     ]
    ]
   ],
   [
    "p",
    "`hypothesis only` is a different badge, and it lives on the timeline rather than the case file. When the final gate refuses to certify a cause, the candidate-explanations card is retitled `Candidate explanations — causal verdict withheld` and wears that badge. Open it and it names the reasons. Confidence is forced to `low`."
   ],
   [
    "p",
    "Several checks can pull a high down to medium, and the caveat line names whichever fired. Two come from the causal check. One: a symptom in the timeline predates the first dated change you blamed. Two: the error it named covers only part of the cohort that is actually failing. Both are worth acting on — a medium here usually means the pattern is real and the mechanism is incomplete."
   ],
   [
    "p",
    "A third is on you. Name a tool in your question, and it may turn out to supply under about a third of the grounded evidence. The answer then calls that angle tangential and knocks the high down. [[confidence|Confidence]] covers what each level should change about your next move."
   ],
   [
    "h2",
    "Read the measured impact"
   ],
   [
    "callout",
    "tip",
    "The header carries the headline — `183 failed · 47 users`. What is underneath is the shape of the problem, not its size."
   ],
   [
    "p",
    "Inside are the real counts from your event tools. A by-version table with a failure percentage per version. Top errors with how often each fired. The most-affected users. A bar per event name. And sample failing events you can click open like any other record."
   ],
   [
    "p",
    "These counts are scoped to this incident, not to your whole workspace. The scan starts from the records that survived the jury and counts the telemetry the graph ties to them."
   ],
   [
    "limit",
    [
     [
      "No telemetry qualifies, so there is no measured impact section",
      "The timeline says `No quantitative measurement available` instead. The investigation still answers, but qualitatively.",
      "Connect an analytics or payments tool and re-run. Until then, treat the size of the problem as unknown, not as small."
     ]
    ]
   ],
   [
    "h2",
    "Take the tracking metric"
   ],
   [
    "callout",
    "tip",
    "This is your before number. Read the formula, not the value."
   ],
   [
    "p",
    "After the answer lands, Vernais derives a metric for the problem it diagnosed. The section reads `Tracking metric (North-Star)` when it settled on one, and `Tracking metrics` when it derived a set — a north star plus the supporting metrics around it."
   ],
   [
    "p",
    "Each card shows the metric name, the value right now, and the formula in monospace. Under that sit the numerator and denominator with the exact events counted on each side, why it picked that metric, and a suitability badge."
   ],
   [
    "p",
    "Check that the events in the numerator are the failure you care about. The formula is shown so you can disagree with it."
   ],
   [
    "callout",
    "note",
    "This is a read-only preview. Locking the value as a baseline and watching it move happens in the initiative's Measure tab — see [[prove-it-worked|Prove it worked]]."
   ],
   [
    "h2",
    "Read what it couldn't check"
   ],
   [
    "callout",
    "tip",
    "Open `What I'm not sure about` before you act, not after."
   ],
   [
    "p",
    "That section carries two things: the data it went looking for and did not find, and the evidence that pointed the other way. A grey line at the very bottom of the case file adds a machine check: `NLI ground-check: 7/10 claims entailed by their sources`. Any caveat sits on the same line."
   ],
   [
    "callout",
    "note",
    "A low ground-check ratio on its own is not proof the answer is wrong. The verifier scores correct, well-written prose near zero, so a good answer can score badly. That is why the ratio is suppressed as a caveat when the underlying data structure is strong. Read it as one voice, not the verdict."
   ],
   [
    "h2",
    "Develop your intuition"
   ],
   [
    "p",
    "The caveat line is where a run admits it is uneasy. It shares that grey line at the bottom with the ground-check, and it is the fastest read in the whole case file. Four things show up there, and each one changes what you should do next."
   ],
   [
    "cols",
    [
     [
      "thin evidence",
      "Four or fewer grounded records, and the caveat says so outright: limited evidence, lower certainty. Open `Jury verdict in` and count them yourself."
     ],
     [
      "a tool that was a side-show",
      "You named a tool, and most of the evidence came from elsewhere. Treat that angle as tangential — and note the high already dropped to medium."
     ],
     [
      "records that went unjudged",
      "Enough candidates lost every vote to provider rate-limits that the pool may be incomplete. Re-run rather than reason around the gap."
     ],
     [
      "arithmetic that disagrees",
      "A deterministic check re-does the sums written in the prose and reports them when they do not add up. Trust the check over the sentence."
     ]
    ]
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "confidence",
      "Confidence"
     ],
     [
      "check-where-a-number-came-from",
      "Check where a number came from"
     ],
     [
      "no-evidence",
      "When there is no evidence"
     ],
     [
      "find-a-root-cause",
      "Find a root cause"
     ]
    ]
   ]
  ]
 },
 "confidence": {
  "title": "Confidence levels",
  "lede": "Four levels, one rule: a check can lower the number, never raise it. Here is what each level means and what to do about it.",
  "kind": "reference",
  "read": "5 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "One constraint shapes most of what follows: when Vernais answers from YOUR CONNECTED DATA, every claim has to trace back to a record it can point at. It will not invent a cause. A question it cannot ground in your data returns nothing rather than a guess. Questions about the outside world, or about general knowledge, it answers like any good assistant — and tells you which world the answer came from."
   ],
   [
    "h2",
    "The four levels"
   ],
   [
    "callout",
    "tip",
    "The badge above the case file is the level. When a check lowered it, the reason prints as a caveat at the foot of the case file, on the ground-check line."
   ],
   [
    "table",
    [
     "Level",
     "What it means",
     "What to do next"
    ],
    [
     [
      "**High**",
      "The pattern is proven in your records, and the named mechanism covers the failures.",
      "Act on it. Use `Generate initiative` under the answer, then pick a fix."
     ],
     [
      "**Medium**",
      "The pattern holds. One check objected, and the caveat names which one.",
      "Read the caveat. It names the single thing to confirm before you commit."
     ],
     [
      "**Low**",
      "Either the model's own cautious call, or a verdict the evidence gate withheld. A withheld verdict also carries a `hypothesis only` badge.",
      "Read the caveat. It names what was missing."
     ],
     [
      "**No badge at all**",
      "Not one record survived the evidence checks, so the answer says so in plain words.",
      "Name a tool, a metric, or a time frame and ask again. See [[no-evidence|When there is nothing to find]]."
     ]
    ]
   ],
   [
    "p",
    "`hypothesis only` is a refusal, not a failure. Vernais found records that describe possible friction, but could not establish that they caused your outcome. So it withholds the verdict, keeps the facts it does have on screen, and sets the level to low. The caveat names what was missing. That is one of three things: outcome telemetry that clears the evidence contract, a claim chain the entailment check can verify, or a causal path its own cited evidence supports."
   ],
   [
    "h2",
    "What moves the number"
   ],
   [
    "callout",
    "tip",
    "The model states a level in its answer. Deterministic checks then run against your real counts, and each one can only pull that level down."
   ],
   [
    "list",
    [
     "**The model's own call** — the answer states a level. That is the starting point, not the verdict.",
     "**The mechanism coverage check** — if the error named in the root cause covers less than 80% of the worst-hit cohort, a causal high is capped at medium. The caveat prints the real percentage.",
     "**The timeline check** — if a symptom is dated earlier than the first dated candidate change, a causal high is capped at medium. The change cannot have caused something older than itself.",
     "**The root-cause quote check** — an entailment model re-reads the root-cause sentence against its cited sources. If none of them entail it, high drops to medium.",
     "**The named-tool check** — name a tool, and if under a third of the surviving evidence comes from it, high drops to medium and the caveat calls that angle tangential.",
     "**The withheld verdict** — the causal evidence gate refused the verdict, so the level is forced to low and the answer is labelled `hypothesis only`."
    ]
   ],
   [
    "callout",
    "note",
    "The checks never run the number up. A cautious `medium` from the model stays medium even when the structure looks like a smoking gun. That costs you the occasional under-read, and it buys something worth more: the badge can never contradict the words next to it."
   ],
   [
    "h2",
    "Why a causal answer can reach high"
   ],
   [
    "p",
    "A causal answer can reach high. There is no blanket cap on why-questions. The cap is medium only when one of two named objections fires, and the caveat prints the reason."
   ],
   [
    "list",
    [
     "**Coverage** — the error named in the root cause covers less than 80% of the highest-failure cohort. The answer says so, with the real percentage.",
     "**Order** — a relevant symptom predates the first dated candidate change."
    ]
   ],
   [
    "p",
    "With neither objection, the cap stays high. There is a third guard worth knowing. The root-cause quote check would normally knock high down to medium, but it yields when the structure underneath is strong. Strong means all of: one version failing at 85% or more against a clean comparison build, at least 30 failures on it, and three or more tools reporting failures. That exception exists because the entailment model scores correct free prose near zero. Without it, the strongest cases would be marked down for being well written."
   ],
   [
    "callout",
    "accent",
    "Medium is not a warning label. A medium answer can still name a real cause with a real mechanism, with one check that asked for more. The test: does the caveat name something that would change which fix you pick? If not, medium is enough to act on."
   ],
   [
    "h2",
    "What stays the same when you re-run"
   ],
   [
    "callout",
    "tip",
    "Ask the same question against unchanged data and you get the same level. The level is arithmetic over your records, not a mood."
   ],
   [
    "list",
    [
     "**Stable** — the level, the surviving records, and the leading hypothesis. The question breakdown is cached against the question itself, and the candidate explanations against a fingerprint of your graph, so the hosted-model steps before the jury cannot drift between runs.",
     "**Varies a little** — the wording. The models that write the prose are hosted and not byte-identical, so two runs can phrase the same finding differently.",
     "**Changes on purpose** — add data and the fingerprint changes. The cache misses, the candidate explanations are made fresh, and the number can legitimately move. If the answer changed, the data usually moved."
    ]
   ],
   [
    "p",
    "So a level that flips run to run is a signal, not a glitch. Check what synced between the two runs."
   ],
   [
    "h2",
    "Initiative confidence is a different number"
   ],
   [
    "p",
    "The confidence on an initiative's Validate tab is not the investigation badge in another costume. It answers a different question and it is built a different way. Do not read one as the other."
   ],
   [
    "table",
    [
     "",
     "Investigation confidence",
     "Initiative confidence"
    ],
    [
     [
      "**Where**",
      "The badge above the case file in chat",
      "The hypothesis cards on an initiative's Validate tab"
     ],
     [
      "**Shape**",
      "high, medium, low — or no badge",
      "A score per hypothesis, shown as `0.00`–`1.00` and on an `R / 10` gauge"
     ],
     [
      "**Asks**",
      "Did we find the real cause?",
      "How much evidence stands behind this explanation?"
     ],
     [
      "**Built from**",
      "The model's call, lowered by the checks above",
      "Six scored factors, which anchor every card"
     ]
    ]
   ],
   [
    "p",
    "The six factors are scored out of 100 between them, with 60 as the decision-ready line. Each factor gets its own bar showing its score out of its maximum, so you can see which one is holding the number down."
   ],
   [
    "table",
    [
     "Factor",
     "Points",
     "Full score at"
    ],
    [
     [
      "**Evidence volume**",
      "25",
      "200 grounded signals"
     ],
     [
      "**Grounding strength**",
      "25",
      "every checked claim entailed by its cited source"
     ],
     [
      "**Source diversity**",
      "15",
      "6 tools"
     ],
     [
      "**Outcome signal**",
      "15",
      "a 50% failure rate"
     ],
     [
      "**Internal corroboration**",
      "10",
      "50 surviving records"
     ],
     [
      "**Graph connectivity**",
      "10",
      "40 links in the evidence subgraph"
     ]
    ]
   ],
   [
    "p",
    "Each hypothesis card is anchored to that measured number, then scaled by its own evidence balance. Receipts for it nudge the score up, capped; receipts against it pull it down, harder and also capped. The cards sort highest first."
   ],
   [
    "limit",
    [
     [
      "A low hypothesis score does not mean the hypothesis is wrong",
      "the score is anchored to the verdict and scaled by that hypothesis's own evidence balance",
      "read a low score as weak or split evidence, then check the counter count on the card"
     ],
     [
      "No confidence score reaches 100",
      "the ceiling is 95, and a hypothesis the investigation ruled out is held under a third of the verdict's number",
      "treat 95 as the top of the scale"
     ],
     [
      "An initiative created without AI starts at a default confidence of 65 out of 100",
      "there is no investigation behind it, so nothing was measured and no factors were scored",
      "run an investigation and use `Generate initiative` if you want a scored number"
     ]
    ]
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "read-a-case-file",
      "Read a case file"
     ],
     [
      "no-evidence",
      "When there is nothing to find"
     ],
     [
      "how-vernais-knows-things",
      "How Vernais knows things"
     ],
     [
      "work-out-the-cause",
      "Work out the cause"
     ]
    ]
   ]
  ]
 },
 "no-evidence": {
  "title": "Fix \"I could not find grounded evidence\"",
  "lede": "This is the system working. Here is how to read the message, and what to change before you ask again.",
  "kind": "how-to",
  "read": "5 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "One constraint shapes most of what follows: when Vernais answers from your connected data, every claim has to trace back to a record it can point at. It will not invent a cause. A question it cannot ground in your data returns nothing rather than a guess. Questions about the outside world, or about general knowledge, it answers like any good assistant — and tells you which world the answer came from."
   ],
   [
    "h2",
    "What the message means"
   ],
   [
    "p",
    "You asked a why-question. The investigation ran, then ended with this:"
   ],
   [
    "quote",
    "I couldn't find grounded evidence for this in your connected tools. The closest area was <topic>, but no records there actually speak to your question — so I won't guess. Try naming a specific tool, metric, or time frame, or rephrasing the question."
   ],
   [
    "p",
    "Here is the machinery behind it. Every candidate record is judged on its own by a small AI juror. The juror votes one of three ways: this supports the idea, this contradicts it, or this is neutral. To take a side, the juror has to copy a real quote out of that record. If the quote is not really in the record, the vote drops to neutral. Records that survive with a real quote become your evidence."
   ],
   [
    "p",
    "This message means zero records survived. Not few — zero. That is why there is no [[confidence|confidence badge]] on it. There is nothing to be confident about, so nothing is claimed."
   ],
   [
    "callout",
    "tip",
    "Read this as a scope problem, not a bug: your question and your data did not meet."
   ],
   [
    "h2",
    "Work through the causes in order"
   ],
   [
    "callout",
    "tip",
    "Start at the top. The first two are workspace-level and cost nothing to rule out — you can check both from the `Data` section before you touch your wording."
   ],
   [
    "steps",
    [
     [
      "The brain has not been run here",
      "Open `Data`. If it reads `No knowledge-graph data yet`, the map does not exist yet. Syncing a tool brings records in raw. The AI Brain is the separate step that turns them into the graph Vernais reasons over. Go to `Integrations` and [[build-the-graph|run the AI Brain]] once. It runs 15 stages and takes a few minutes. Running it needs an elevated permission, so ask your workspace owner if you cannot see the button."
     ],
     [
      "The tool holding the evidence is not connected",
      "Open `Data` and read the `Source` filter. Each row carries the real number of records that tool put into this workspace's graph. If the tool you expect is missing there, Vernais has never seen its data. [[connect-a-tool|Connect it]] and sync it. Each workspace has its own graph, so a tool connected in another workspace does not count here."
     ],
     [
      "The question named a tool that does not hold it",
      "Naming a tool folds all of its records into the search and seeds the search there. A named tool with no records in your workspace is dropped instead. Three tool names are ordinary English words — teams, linear, notion — so they count as tools only with context. Write `in Linear` or `linear ticket`, never `the linear drop in signups`. If you are not sure the evidence lives in that tool, drop the name and ask again."
     ],
     [
      "The window has no data",
      "A live sync is capped, not a full history backfill. Each stream stops at 20 pages or 2,000 records. Analytics exports such as Amplitude and Mixpanel cover about the last 30 days. Ask inside the period you actually synced. To check what you have, open `Data`, filter to that tool, and sort by `Most recent`."
     ],
     [
      "The question was too broad",
      "Vernais matches your wording against the topics it discovered in your own data. A question with no symptom and no subject matches nothing worth entering. \"why is our product bad?\" gives the search nowhere to push off from. Rewrite it with a symptom, a subject, and an anchor — the next section shows how."
     ]
    ]
   ],
   [
    "h2",
    "Rephrase so the question can land"
   ],
   [
    "callout",
    "tip",
    "Give it three things: a symptom, a subject, and an anchor such as a version, an error name, or a date."
   ],
   [
    "pair",
    "No symptom, no subject",
    "why is our product bad?",
    "why are checkouts dropping since the v2.2.1 release?",
    "The second names what is going wrong (dropping), where it is going wrong (checkout), and something concrete to start from (v2.2.1). Each one lands on real records, so the search has somewhere to begin."
   ],
   [
    "pair",
    "A tool name that reads as an English word",
    "why is there a linear drop in checkout signups?",
    "why are checkout signups dropping, in linear?",
    "In the first, \"linear\" is an adjective, so it is ignored as a tool name. In the second, \"in linear\" gives the word tool context, and the search seeds on Linear's records."
   ],
   [
    "try",
    "why are checkouts dropping since the v2.2.1 release?"
   ],
   [
    "callout",
    "accent",
    "Naming a tool is not free. If under a third of the grounded evidence comes from the tools you named, the answer gains a caveat calling that angle tangential. A high confidence is knocked down to medium at the same time. The test: name a tool only when you would bet the evidence is inside it."
   ],
   [
    "h2",
    "What this message is not"
   ],
   [
    "limit",
    [
     [
      "Zero survivors is the only trigger",
      "One surviving record still produces a real answer; four or fewer adds a \"limited evidence, lower certainty\" caveat",
      "If you get an answer carrying that caveat, treat it as thin rather than wrong, and read the evidence chain yourself"
     ],
     [
      "A halted run is a different message",
      "The run stops at its time budget when the AI provider stays rate-limited, and says so in plain words",
      "Retry the same question in a moment — do not reword it, nothing was fabricated"
     ],
     [
      "The search will not wander outside the topics it entered",
      "Scope is fixed by your wording at the start of the run, by design",
      "Point at the area yourself: name the metric, the error, or the tool that holds it"
     ]
    ]
   ],
   [
    "h2",
    "Questions people ask"
   ],
   [
    "faq",
    [
     [
      "Why is my Data section empty?",
      "Every workspace has its own private knowledge graph, and `Data` always reads the active workspace's graph. It stays empty until the AI Brain has run inside that workspace. Connecting a tool and syncing it is not enough — sync stores raw records, the brain builds the map. Go to `Integrations` and run the AI Brain once."
     ],
     [
      "I connected Jira yesterday. Why can't it see my tickets?",
      "The first full brain run is what makes synced records answerable. Until it finishes, new records sit in raw form and are not folded into the graph. Run the AI Brain once for this workspace; after that, newly synced records join on their own."
     ],
     [
      "It named the closest topic. Why didn't it use that?",
      "The closest area is reported so you can see where it looked. Being nearest in meaning is not the same as speaking to your question — no record in that topic had a quotable line supporting it. Open that topic in `Data` and read its members to see what it actually holds."
     ]
    ]
   ],
   [
    "h2",
    "Develop your intuition"
   ],
   [
    "p",
    "These are starting points, not rules. When you hit this message, ask yourself:"
   ],
   [
    "list",
    [
     "Was the question too broad — did I give it a symptom and a subject?",
     "Did I name a tool that does not hold the evidence?",
     "Did I ask for a cause when I only wanted a count?",
     "Does my wording use the words my data uses, or my own shorthand?",
     "Has the AI Brain ever been run in this workspace?",
     "Am I asking about a period my synced data actually covers?"
    ]
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "build-the-graph",
      "Build the graph"
     ],
     [
      "connect-a-tool",
      "Connect a tool"
     ],
     [
      "find-a-root-cause",
      "Find a root cause"
     ],
     [
      "confidence",
      "Read the confidence badge"
     ]
    ]
   ]
  ]
 },
 "what-it-wont-do": {
  "title": "What Vernais will not do",
  "lede": "Vernais refuses five things on purpose. Each refusal exists to stop a confident wrong answer — the most expensive kind there is.",
  "kind": "explanation",
  "read": "5 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "One constraint shapes most of what follows: when Vernais answers from YOUR CONNECTED DATA, every claim has to trace back to a record it can point at. It will not invent a cause. A question it cannot ground in your data returns nothing rather than a guess. Questions about the outside world, or about general knowledge, it answers like any good assistant — and tells you which world the answer came from."
   ],
   [
    "quote",
    "A tool that cannot say \"I don't know\" cannot be trusted when it says it knows."
   ],
   [
    "h2",
    "It will not invent a cause"
   ],
   [
    "callout",
    "tip",
    "A record becomes evidence only when a juror can copy a real quote out of it."
   ],
   [
    "p",
    "Every candidate record is judged on its own. A small AI juror reads it and votes: does this support the explanation, contradict it, or neither? To take either side, the juror has to copy a real quote from that record. The system then checks that the quote really appears in that record."
   ],
   [
    "p",
    "No quote means the vote is thrown out. It drops to neutral. So a record cannot become evidence because it sounded right. Only because a sentence in it actually exists."
   ],
   [
    "p",
    "**Why** — an invented cause needs invented evidence. Invented evidence has no quote behind it, so it never survives the vote. This is the single check that makes the rest of the answer worth reading."
   ],
   [
    "h2",
    "It will not store a cause as a fact"
   ],
   [
    "callout",
    "tip",
    "The graph holds records and provable links. It never holds a why."
   ],
   [
    "p",
    "Vernais writes down what your data literally says. Two records touch the same version. One ticket names another by number. A charge failed at 4:02. Each of those has a receipt."
   ],
   [
    "p",
    "\"The v2.2.1 deploy caused the promo failures\" is in no record. Nobody wrote it down. So Vernais never stores it. The cause is worked out fresh, the moment you ask, from evidence gathered right then. Even the timeline you read is derived at question time."
   ],
   [
    "p",
    "**Why** — a stored cause ages badly. It gets copied into a doc, quoted in a review, and believed months after the data it came from moved. A derived cause carries its evidence with it, every single time."
   ],
   [
    "callout",
    "note",
    "Deriving a cause is real work, so an investigation takes a few minutes. Asking the same question on unchanged data is designed to return the same answer — the reasoning is cached against a fingerprint of the graph. Add data, the fingerprint changes, and it thinks again."
   ],
   [
    "h2",
    "It will not answer a data question it cannot ground"
   ],
   [
    "callout",
    "tip",
    "Every number about your data comes from a tool call you can see in the timeline."
   ],
   [
    "p",
    "For any question about your connected records — a count, a list, a top 5 — the model has to call a data tool before it answers. It cannot answer from memory. It cannot guess a number. It cannot even tell you it lacks access without trying first, because the tools are its access. When a tool returns nothing, it says so in those words."
   ],
   [
    "p",
    "An investigation runs a harder version of the same rule. If not one record survives the jury, the run stops and tells you so. It reports that it found no grounded evidence, names the closest area it looked in, and says it will not guess. No confidence badge appears, because there is nothing to be confident about."
   ],
   [
    "limit",
    [
     [
      "The no-evidence exit fires only at zero surviving records",
      "one weak survivor still produces an answer, carrying a limited-evidence caveat",
      "read the caveat line before you act on a thin answer"
     ],
     [
      "A cause is withheld when nothing proves impact",
      "the verdict returns as `hypothesis only` at low confidence, with the missing test named",
      "connect your analytics or payments tool and ask again"
     ],
     [
      "The search stays inside the topics your wording entered",
      "it will not drift into a neighbouring area to find a cause",
      "name the tool, metric, or time frame you suspect"
     ]
    ]
   ],
   [
    "callout",
    "accent",
    "The no-evidence message tells you to name a specific tool. Do that only when you are confident the evidence is there. If your named tools supply under a third of the grounded evidence, the answer gains a \"treat that angle as tangential\" caveat, and a high confidence drops to medium. The test: could you say which record in that tool proves it? If not, leave the tool out and let the search find it."
   ],
   [
    "h2",
    "It will not take your word over your account"
   ],
   [
    "callout",
    "tip",
    "Who you are comes from your signed-in account, and from nothing else."
   ],
   [
    "p",
    "Two kinds of source exist here, and Vernais keeps them apart."
   ],
   [
    "cols",
    [
     [
      "Verified",
      "Your account record. Signed in, checked, authoritative."
     ],
     [
      "Self-asserted",
      "Anything you say about yourself: a chat message, your own site, your LinkedIn, a bio you wrote."
     ]
    ]
   ],
   [
    "p",
    "Those are all you, speaking through different channels. Your own site repeating your claim adds nothing. It is the same assertion wearing a citation. So Vernais will not web-search to settle who you are — a search there hands your words back to you and makes them look proven."
   ],
   [
    "p",
    "It will not argue, either. It says once that the account lists one thing while you are telling it another, points you to `Settings → Profile`, then answers your real question. Edit the account and the answer changes."
   ],
   [
    "p",
    "**Why** — your title shapes what the AI assumes about your work. A title it adopted because you repeated it would be a fact with no source, and it would outlive the conversation that created it. Asking a fourth time is not evidence."
   ],
   [
    "h2",
    "It will not edit your code"
   ],
   [
    "callout",
    "tip",
    "The code analyst reads, searches, and traces. It holds no tool that writes."
   ],
   [
    "p",
    "Ask about the source and it plans, searches by meaning, searches for exact strings, reads files, and follows the call graph. It answers with exact `path:line` citations, and a checker on the server verifies each one against the files it actually opened."
   ],
   [
    "p",
    "It cannot change a line. This is not a rule it was asked to follow nicely. No write tool is registered, so there is nothing for it to call. Its shell access is an allowlist of read-only inspection commands."
   ],
   [
    "p",
    "Two more edges sit around it. Only a repo URL you typed in that message can be cloned — not one from earlier in the thread, and not one it found itself. And the whole capability is permission-gated: without `codebase.analyze`, one of the AI permissions an owner assigns, the code tools are left out of its belt entirely."
   ],
   [
    "h2",
    "What it answers without hesitation"
   ],
   [
    "p",
    "The refusals above are narrow on purpose. They cover your data and your identity. They are not a rule about knowledge in general, and reading them that way would make the tool useless."
   ],
   [
    "p",
    "Ask what a transformer is and it explains. Ask for an opinion and you get one. Ask about the news, a price, or a public company and it searches the web, reads the pages, and cites them with numbered chips. Tell it not to search and it answers from what it knows. It will not refuse the question."
   ],
   [
    "table",
    [
     "You ask",
     "Where the answer comes from",
     "What happens"
    ],
    [
     [
      "what is a transformer?",
      "**Model knowledge**",
      "answers directly, no tool"
     ],
     [
      "latest news on tesla",
      "**The public web**",
      "searches, reads pages, cites them"
     ],
     [
      "who is the ceo of openai?",
      "**The public web**",
      "an outside person is a fair web question"
     ],
     [
      "how many stripe charges failed?",
      "**Your connected data**",
      "runs a counting tool, or reports that it returned nothing"
     ],
     [
      "who am i?",
      "**Your account**",
      "reads the account record, never searches"
     ]
    ]
   ],
   [
    "p",
    "The answer always tells you which of those worlds it came from. That is the whole point of the constraint, not a side effect of it."
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "no-evidence",
      "When Vernais finds nothing"
     ],
     [
      "confidence",
      "How confident the answer is"
     ],
     [
      "how-vernais-answers",
      "How Vernais answers"
     ],
     [
      "what-it-knows-about-you",
      "What it knows about you"
     ]
    ]
   ]
  ]
 },
 "what-it-knows-about-you": {
  "title": "What Vernais knows about you",
  "lede": "It answers who you are from your account, not from what anyone types in chat — including you.",
  "kind": "explanation",
  "read": "5 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "One constraint shapes most of what follows: when Vernais answers from your connected data, every claim has to trace back to a record it can point at. It will not invent a cause. A question it cannot ground in your data returns nothing rather than a guess. Questions about the outside world, or about general knowledge, it answers like any good assistant — and tells you which world the answer came from."
   ],
   [
    "p",
    "Who you are is a record too. Your account is that record. Vernais reads it on every message, and it does not take your identity from anywhere else."
   ],
   [
    "h2",
    "Two kinds of source"
   ],
   [
    "callout",
    "tip",
    "Your account is verified. Everything else said about you is a claim."
   ],
   [
    "p",
    "Vernais sorts information about you into two buckets, and it never mixes them."
   ],
   [
    "cols",
    [
     [
      "Verified",
      "Your signed-in account. Vernais reads your name, email, title, and `About you` line from it, plus which workspace you are in."
     ],
     [
      "Self-asserted",
      "Anything you say about yourself: a chat message, your personal site, your LinkedIn, your GitHub profile, a bio you wrote."
     ]
    ]
   ],
   [
    "p",
    "The second bucket is the surprising one. Your own website is not proof. It is you, speaking through a different channel. If you tell Vernais you are the founder, and then send it a link to your site that says you are the founder, it has one claim, not two. Nothing was confirmed. The link is the same claim wearing a citation."
   ],
   [
    "quote",
    "The answer to \"so who am I?\" does not change because you asked a fourth time."
   ],
   [
    "h2",
    "Why it holds the line"
   ],
   [
    "p",
    "This is an anti-impersonation guard. Your name and title travel: they sit on your profile card, and they are attached to the things you create. A title accepted in a chat box would spread from there."
   ],
   [
    "p",
    "Picture the rule without the guard. Anyone in a chat box could type a title and be believed. Anyone could paste a link to a page they made an hour ago and be believed twice. Repetition would work, because a model that gives ground once tends to give ground again. So the guard is not about doubting you. It is about the fact that a chat message and a self-published page carry the same weight — and that weight is not enough to change a record."
   ],
   [
    "h2",
    "What it does when you disagree"
   ],
   [
    "p",
    "It says so once, plainly, and moves on. You will get something close to: your account lists this title, you are telling it that one, and it can only verify the account. Then it answers your actual question."
   ],
   [
    "p",
    "It will not tell you it is taking the correction. It will not promise to treat you as the new title going forward. It will not call your account stale. It cannot know that, and it cannot edit your account from a chat message. Saying otherwise would be a promise it has no way to keep."
   ],
   [
    "limit",
    [
     [
      "It will not adopt a name, title, role, or employer you type in chat",
      "Your account block is re-read every turn, with a cache of about a minute",
      "Edit `Settings → Profile`, then ask again"
     ],
     [
      "It will not search the web to settle who you are",
      "The rule covers you only — asking about an external person is a normal web question",
      "Ask \"who is\" about a stranger and it searches as usual"
     ],
     [
      "Its memory will not store your name, role, or employer",
      "A guard checks the text when a fact is saved and again when it is recalled",
      "Keep identity in your profile; use memory for preferences"
     ]
    ]
   ],
   [
    "p",
    "That second line matters. A web search about you can only return what you published about yourself. It would hand back your own claim with a source number next to it. That produces confidence, not evidence — so the search is refused for you and allowed for everyone else."
   ],
   [
    "h2",
    "Change the record, not the chat"
   ],
   [
    "callout",
    "tip",
    "To change what Vernais says about you, edit your profile — that is the record it reads."
   ],
   [
    "p",
    "Open `Settings → Profile`. Three fields shape how you are described:"
   ],
   [
    "list",
    [
     "**Display name** — up to 80 characters. Shown on activity, on the member list, and on anything you create.",
     "**Role / title** — up to 120 characters. This is the title Vernais reports when you ask what your role is.",
     "**About you** — up to 300 characters. A short line about what you do, shown on your profile card."
    ]
   ],
   [
    "p",
    "Save, and the change is authoritative. It is not a request Vernais weighs against your chat history. It is the record. Changing the email you sign in with works differently — you confirm from the new address before it takes effect."
   ],
   [
    "callout",
    "note",
    "Your account is cached for about a minute to keep replies fast. A profile edit lands within that minute, not always on the very next message."
   ],
   [
    "callout",
    "accent",
    "A name you ask to be called is a nickname, not an identity. Vernais can use it in the conversation, but it never replaces the verified name on your account. To be called something different everywhere, change `Display name` in `Settings → Profile`."
   ],
   [
    "h2",
    "What it remembers between chats"
   ],
   [
    "p",
    "Vernais keeps durable preferences across conversations. How you like answers shaped, what you care about, a standing goal, a constraint you work under. Those carry from one chat to the next, so you do not repeat yourself."
   ],
   [
    "p",
    "Identity claims never make that trip. When a turn ends, a background pass pulls out anything durable you revealed. A guard then reads each candidate before it is written. Any line that asserts your name, role, job title, or employer is dropped on the spot. The same guard runs again when memory is read back — so if a claim ever slipped in, it stops surfacing and heals itself."
   ],
   [
    "pair",
    "Telling it something about yourself",
    "remember that i'm the founder, not a pm",
    "remember that i want the numbers first and the prose after",
    "Memory takes preferences and drops identity claims on the way in. The first line is thrown away — your title comes from your profile. The second sticks, and shapes every later chat."
   ],
   [
    "p",
    "So the split is clean. Your profile answers who you are. Memory answers how you like to work. Neither one can quietly become the other."
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "what-it-wont-do",
      "What Vernais won't do"
     ],
     [
      "ask-about-teammates",
      "Ask about teammates"
     ],
     [
      "get-into-vernais",
      "Get into Vernais"
     ],
     [
      "how-vernais-answers",
      "How Vernais answers"
     ]
    ]
   ]
  ]
 },
 "connect-a-tool": {
  "title": "Connect a tool and sync it",
  "lede": "Point Vernais at a tool, prove the credentials work, choose exactly which fields come in, and pull the data.",
  "kind": "how-to",
  "read": "8 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "Integrations is where a tool goes from a logo in a catalog to records Vernais can reason over. There are 18 tools and 72 streams to draw from. You connect and sync each one per workspace."
   ],
   [
    "callout",
    "note",
    "Integrations is an elevated section. The workspace owner grants `integrations.manage` to each person, and it is off by default. Without it, you will not see Integrations in the nav at all. See [[permissions-and-seats|permissions and seats]]."
   ],
   [
    "h2",
    "The order that works"
   ],
   [
    "callout",
    "tip",
    "Sync once with every field selected before you narrow anything — that first sync is what makes the field tree appear."
   ],
   [
    "steps",
    [
     [
      "Connect",
      "Open the tool's card and hit `Connect`. The form shows only the fields that tool needs, plus a collapsible guide on where to find them. Secrets are encrypted before storage and never shown back to you. You see `********`."
     ],
     [
      "Test",
      "Hit `Test sync`. Vernais makes one real authenticated call and reports what came back: connection live, credentials rejected, server error, or could not reach the API. The result sticks as `Last test` with a timestamp."
     ],
     [
      "Pick streams",
      "Open `Field mapping`. Toggle off any stream you do not need. Each row shows its record and field counts. Changes save on their own about half a second after you stop clicking."
     ],
     [
      "Sync wide",
      "Hit `Sync now` with every field still selected. Fields are discovered from your real stored records, so a stream that has never synced has no tree to show."
     ],
     [
      "Pick fields",
      "Return to `Field mapping`, select a stream, and narrow its tree. Deselected fields are dropped as records are stored."
     ],
     [
      "Schedule",
      "Open `Settings` → `Sync schedule` and set `Auto-sync`. Every connection starts at `Manual only`, so nothing runs until you set it."
     ]
    ]
   ],
   [
    "h2",
    "What each tool asks for"
   ],
   [
    "p",
    "The connect form is generated from each tool's declared credential fields. You never see a field that tool does not need. A tool that lives at your own address asks for that address as well as the token."
   ],
   [
    "table",
    [
     "Auth style",
     "What the form asks for",
     "Tools"
    ],
    [
     [
      "**One value**",
      "A single token or key",
      "Figma, GitHub, Intercom, Sentry, Linear, Notion, Slack, Stripe"
     ],
     [
      "**A key and its second key**",
      "Two values from the same page in the tool",
      "Amplitude (API key and secret key), Datadog (API key and application key)"
     ],
     [
      "**A token plus a location**",
      "The token, plus the host, project or folder it should read",
      "GitLab, PostHog, Google Drive"
     ],
     [
      "**Site, email and token**",
      "Your subdomain or cloud ID, your account email, and an API token",
      "Jira, Zendesk, Confluence"
     ],
     [
      "**Service account**",
      "An account name, its secret, and a project ID",
      "Mixpanel"
     ],
     [
      "**App registration**",
      "Tenant ID, client ID and client secret",
      "Microsoft Teams"
     ]
    ]
   ],
   [
    "callout",
    "warn",
    "Ten streams need a parent record that Vernais cannot supply yet, and syncing the parent does not unlock them. GitHub `commits`, `releases` and `workflow_runs`; GitLab `pipelines`; Slack `messages`; Teams `channels` and `channel_messages`; Figma `team_projects`, `project_files` and `file_comments` fail every run with `needs a parent … id`. Toggle them off in `Field mapping` so your runs stay clean. Everything else in the run still succeeds. See [[supported-tools|supported tools]]."
   ],
   [
    "h2",
    "Read the field tree"
   ],
   [
    "callout",
    "note",
    "The tree is built from your real records, sampled up to 400 per stream. A rare field in a large stream can honestly show 0% or miss the tree."
   ],
   [
    "p",
    "Each row is one field. The checkbox on the left has three states. Tick a parent object and everything under it ticks too. Tick only some children and the parent shows a dash. That dash means partial."
   ],
   [
    "p",
    "The right side of each row tells you whether a field is worth keeping."
   ],
   [
    "cols",
    [
     [
      "Fill-rate bar",
      "The share of your sampled records where this field holds a real value. Measured on your data, not on a vendor list. A field at 3% exists but is nearly always empty."
     ],
     [
      "`id` badge",
      "The field that uniquely identifies a record, so re-syncing updates it instead of duplicating it. Kept for you automatically, even if you deselect everything else."
     ],
     [
      "`cursor` badge",
      "The timestamp field Vernais stores as its bookmark. Also kept for you automatically."
     ],
     [
      "`doc` badge",
      "The tool's API documents this field, but it never appeared in your sampled records."
     ]
    ]
   ],
   [
    "p",
    "The `doc` badge is the one worth understanding. It does not mean the field is broken. It means your account has not produced a value for it. You can select it. It stays empty until your data contains it."
   ],
   [
    "p",
    "Deselected fields are dropped when the record is written. They are not hidden. A later question that needs one cannot be answered until you re-select the field and sync again."
   ],
   [
    "callout",
    "accent",
    "Narrowing is the standard advice, and it is wrong on day one. You do not yet know which questions you will ask. Sync wide, live with it for a week, then cut the fields whose fill-rate bar never moves. The test: if you cannot name a question a field would answer, it can go."
   ],
   [
    "h2",
    "Full refresh, incremental, and the cursor"
   ],
   [
    "p",
    "A cursor is a bookmark — a timestamp field like `updated_at` or `created` that Vernais remembers so a later sync knows roughly where it left off."
   ],
   [
    "p",
    "Full refresh means re-read everything each run. Incremental means ask only for what changed. Most streams ship set to incremental."
   ],
   [
    "p",
    "Here is what actually happens on every run. Vernais fetches, then compares each record against what you already stored. If the content is identical, the record is counted and skipped. No write, no graph work. That comparison is what makes re-syncing cheap and safe to repeat."
   ],
   [
    "callout",
    "note",
    "The per-stream mode dropdown in `Settings` records your choice, but the fetch does not narrow on the cursor today. Many APIs expose a `created` date while letting the record change later, so filtering on it would silently miss edits. The content comparison protects you instead."
   ],
   [
    "p",
    "When a record changes at the source, the new version lands as a new revision. The old one is marked superseded, hidden from `Events` and from all counts, and the graph material built from it is retracted. Yesterday's version and today's never sit in the graph together."
   ],
   [
    "limit",
    [
     [
      "A live sync brings in at most 20 pages or 2,000 records per stream",
      "The cap applies to every run, per stream",
      "Turn on the webhook so new events push in as they happen instead of waiting on a capped fetch"
     ],
     [
      "Amplitude and Mixpanel exports only reach back 30 days",
      "The window moves with today's date",
      "Put the tool on a schedule so each run banks its window before those days age out"
     ],
     [
      "A request that stalls past about 20 seconds is dropped",
      "Per request — other streams in the same run still finish",
      "Open `Logs`, expand the run, and read which stream failed and why"
     ]
    ]
   ],
   [
    "h2",
    "Syncing does not make the data answerable"
   ],
   [
    "p",
    "Synced records sit in raw form. Vernais cannot reason over them yet. A separate write path turns records into a graph it can traverse: dedup, embed, route, extract, verify, resolve, write, then topics."
   ],
   [
    "callout",
    "tip",
    "Run the AI Brain once after your first sync. Until a full build finishes for the workspace, new records will not fold into the graph on their own."
   ],
   [
    "p",
    "Find it in Integrations under `Pipeline` → `Run AI Brain`. It takes a few minutes and shows live stage progress. Running it needs `brain.run`, which the owner grants separately from `integrations.manage` — you can hold one without the other."
   ],
   [
    "p",
    "After that first full build, any sync that brings in new or changed records queues an incremental run by itself. A sync that changed nothing does nothing. See [[build-the-graph|Build the graph]]."
   ],
   [
    "p",
    "The same applies after a purge. Re-syncing restores the records, but the graph material was deleted. A brain run is what rebuilds it."
   ],
   [
    "h2",
    "Set a schedule"
   ],
   [
    "p",
    "Open `Settings` → `Sync schedule`. Set `Auto-sync` to `Manual only`, `Every 15 min`, `Every hour`, `Every 6 hours` or `Daily`, then `Save changes`. A background worker picks it up and runs the sync. No browser needed. The `Paused` switch stops the schedule without losing the setting."
   ],
   [
    "callout",
    "note",
    "The `Settings` tab is the one that saves. Overview shows a matching dropdown and a Pause button that change the screen only and revert on reload. Overview's `Send test event` also runs the credential test, not a webhook test — the real one is on `Webhooks`."
   ],
   [
    "h2",
    "The detail tabs"
   ],
   [
    "table",
    [
     "Tab",
     "What it is for"
    ],
    [
     [
      "**Overview**",
      "A read-only summary: connection facts, a 14-day sync chart, recent activity. Its schedule dropdown and Pause button do not save."
     ],
     [
      "**Events**",
      "The records that arrived. Search by id, filter by stream, click a row for its full raw JSON. Superseded versions are hidden, so you see the current one."
     ],
     [
      "**Field mapping**",
      "The streams rail and the field tree. This is where you narrow what comes in."
     ],
     [
      "**Products**",
      "Which products this tool's data feeds. Add a product, then enable, disable or remove the link. See [[set-up-a-product|set up a product]]."
     ],
     [
      "**Webhooks**",
      "An inbound URL and signing secret so a sender can push events in between syncs. See [[stream-data-in-live|push events in live]]."
     ],
     [
      "**Logs**",
      "Sync-run history. Expand a run for a per-stream breakdown with record counts and the actual error text when a stream failed."
     ],
     [
      "**Permissions**",
      "Which credential fields are set (masked, never shown), the last test result, and which teammates can manage this tool versus only view its data."
     ],
     [
      "**Settings**",
      "Display name, the sync schedule that saves, per-stream mode, and the danger zone."
     ]
    ]
   ],
   [
    "h2",
    "Disconnect or purge"
   ],
   [
    "p",
    "These two are opposites, and they are the easiest thing here to mix up. Neither one does both jobs."
   ],
   [
    "table",
    [
     "",
     "Disconnect",
     "Purge"
    ],
    [
     [
      "**Credentials**",
      "Removed",
      "Kept"
     ],
     [
      "**Stream and field choices**",
      "Removed",
      "Kept"
     ],
     [
      "**Synced records**",
      "Kept",
      "Deleted"
     ],
     [
      "**Graph built from them**",
      "Kept",
      "Deleted"
     ],
     [
      "**Tool then shows as**",
      "Not connected",
      "Connected"
     ]
    ]
   ],
   [
    "p",
    "Disconnect when someone rotated a key or you connected the wrong account. Purge when you want Vernais to forget a tool's data but keep the connection ready to pull again."
   ],
   [
    "callout",
    "warn",
    "Purge cannot be undone. It deletes this tool's raw records, cleaned signals, dedup entries, extracted candidate facts, and its signal nodes, edges and facts — in both databases. It keeps the connection, your credentials, your stream and field choices, and the source snapshot it re-syncs from. Sync cursors reset to zero, so the next `Sync now` re-pulls from the start. Shared things other tools also rely on, like a version or a customer, are left alone."
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "build-the-graph",
      "Build the graph"
     ],
     [
      "stream-data-in-live",
      "Stream data in live"
     ],
     [
      "supported-tools",
      "Supported tools"
     ],
     [
      "permissions-and-seats",
      "Permissions and seats"
     ]
    ]
   ]
  ]
 },
 "set-up-a-product": {
  "title": "Set up a product",
  "lede": "A product groups the tools and the workflow behind one slice of your company. The workflow is the part that changes what your team sees on the Act board every day.",
  "kind": "how-to",
  "read": "6 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "A product is a folder for one slice of your business — Checkout, Subscriptions, Onboarding. It collects the initiatives and metrics for that slice. It also carries a workflow, and that workflow decides the columns on your Act board. The second job is the one people miss, so most of this page is about it."
   ],
   [
    "h2",
    "What a product owns"
   ],
   [
    "callout",
    "tip",
    "A workflow can only live on a product, so a team that wants a custom Act board needs at least one product."
   ],
   [
    "cols",
    [
     [
      "Initiatives",
      "An initiative binds to one product — set when you generate it from an investigation, or changed later from the Initiatives row menu. That binding fills the product's Overview table and KPIs."
     ],
     [
      "Coverage",
      "The list of tools added to the product, each marked `enabled` or `disabled`. A new product starts with none."
     ],
     [
      "Workflows",
      "The states your work moves through. These become the columns on the Act board. This is the part with teeth."
     ],
     [
      "Health and owner",
      "Two labels you set by hand. Health is `healthy` or `at risk` and shows as a dot on every tile. Owner is one name."
     ]
    ]
   ],
   [
    "h2",
    "Create a product"
   ],
   [
    "callout",
    "tip",
    "Make one product per slice of the business you review separately, not per repository or service."
   ],
   [
    "steps",
    [
     [
      "Open Products and click New product",
      "The button sits at the top right of the catalog, and there is a `+` on the Catalog rail too. Both appear only if you hold the elevated `products.edit` permission."
     ],
     [
      "Name the slice, not the software",
      "`Checkout` reads better than `checkout-service`. The name shows on every tile and in the workflow picker later."
     ],
     [
      "Set the owner and health",
      "Owner pre-fills to you, and the server defaults it to you if you clear it. Health is a label you choose — Vernais does not work it out from your data."
     ],
     [
      "Click Add product",
      "You land on the product's detail page. Status is set to `active` for you. The product now covers no tools at all."
     ]
    ]
   ],
   [
    "callout",
    "note",
    "Coverage is opt-in. A brand-new product is added to zero of the 18 tools, and you add them one at a time from each tool. That is the next section."
   ],
   [
    "callout",
    "accent",
    "One product is often enough. Act falls back to another product in your workspace when an initiative is not bound to anything, so a second product mainly buys you a second workflow. The test: do these two slices need different board columns? If not, keep one."
   ],
   [
    "limit",
    [
     [
      "Creating or editing a product needs the elevated `products.edit` permission",
      "Viewing is on by default for everyone in the workspace",
      "Without `products.edit` you still open the catalog and every product's Overview — the New product button and the product's Settings tab are hidden. Ask the workspace owner to grant it"
     ]
    ]
   ],
   [
    "h2",
    "Map the tools that feed it"
   ],
   [
    "callout",
    "tip",
    "Coverage is stored on the product but edited from the tool, so start in Integrations."
   ],
   [
    "steps",
    [
     [
      "Open the tool, not the product",
      "Integrations, then click a tool, then the `Products` tab. Its heading reads `PRODUCTS FED`."
     ],
     [
      "Add the product",
      "Click `Add product`. Pick one you already have, or create a new one from inside that dialog."
     ],
     [
      "Enable or pause it",
      "With the toggle on, the row reads `Stripe feeds this product` — your tool's name in place of Stripe. Off, it reads `Disabled — Stripe paused`. The trash icon removes the product from this tool and sends it back to the picker."
     ]
    ]
   ],
   [
    "callout",
    "note",
    "**What enabling really does.** It writes the tool onto the product's coverage map, which the product's own Signal sources pane then mirrors as `Feeding signals` or `Paused`. It does not filter what an investigation reads. An investigation reads your workspace's whole graph either way. Treat coverage as a decision your team wrote down and can see, not as a switch that narrows the AI."
   ],
   [
    "limit",
    [
     [
      "The product's own Signal sources pane has no toggles",
      "It is a read-only mirror of the coverage map",
      "Open Integrations, then the tool, then its Products tab to change anything"
     ]
    ]
   ],
   [
    "h2",
    "Shape the Act board with a workflow"
   ],
   [
    "callout",
    "tip",
    "The workflow you set on a product becomes the columns on every Act board for that product's initiatives."
   ],
   [
    "p",
    "Act works out a board by walking a chain. It takes the task, finds its initiative, finds that initiative's product, and reads that product's workflows. The states become your columns. The arrows become the only moves the board will accept. None of this is visible from the Act tab itself, which is why a board that looks wrong is usually a workflow nobody set."
   ],
   [
    "steps",
    [
     [
      "Open Settings, then Workspace, then Workflows",
      "Not the product's own Settings tab. The editor lives in the main Settings hub. This is the step most people hunt for and miss."
     ],
     [
      "Pick the product",
      "The pane leads with a product picker, because workflows live on a product. Each product opens with a starter set: Engineering, Design, Content, Bug triage, and a branching Custom workflow example."
     ],
     [
      "Edit the flow",
      "Rename it, add or remove states, and draw the arrows on the canvas. Every state carries a status band — `To Do`, `Active` or `Done` — and the system reads that band, never the name you typed."
     ],
     [
      "Close the canvas",
      "There is no Save button. Every edit persists as you make it, and a `Saving…` then `Saved` marker appears in the editor header. `Done` closes the canvas."
     ]
    ]
   ],
   [
    "p",
    "The next Act board that loads for that product's initiatives uses the new states. Work already in flight keeps its column: a task sitting in In Progress stays in an active column instead of being dumped back to the start."
   ],
   [
    "callout",
    "note",
    "**When an initiative has no product.** Act still needs a rulebook, so it falls back to a product in your workspace — the most recently created one that has workflows — and uses its workflows. With no product anywhere in the workspace, it uses the built-in flows. So a product's workflow can govern boards you never bound to it."
   ],
   [
    "limit",
    [
     [
      "The Engineering workflow cannot be edited or swapped out",
      "The branch, merge and Sentry regression engine is wired to its exact states, so it is locked on purpose",
      "Edit Design, Content, Bug triage or a custom workflow instead — a custom workflow you tag `tech` is forced inactive and will never govern engineering tasks. To start from Engineering's shape, duplicate it into an editable copy"
     ]
    ]
   ],
   [
    "callout",
    "accent",
    "The starter workflows are good defaults. If your team already runs To Do, In Progress, In Review, Merged, Verifying, Done, change nothing. The test: is a column your team actually uses missing from the board? Edit for that, not to rename one."
   ],
   [
    "h2",
    "What a product will not do"
   ],
   [
    "p",
    "Four things people expect from a product and do not get. Each one has a real screen that hints otherwise."
   ],
   [
    "anti",
    [
     [
      "The scoping product picker",
      "Chat asks you to pick a product before a deep investigation, and the Integrations tab says a product's investigations pull from that tool. Neither narrows what the investigation reads — the choice is handed to the read path and nothing there uses it.",
      "Expect no filter. The picker's real job is to tag the resulting initiative to the product, and that tag is what fills the product's Overview table."
     ],
     [
      "The paused product",
      "Status is Active, Planning or Paused. It saves to the database and then appears on no screen and filters nothing.",
      "Use Health instead — `at risk` shows as a dot on every tile and filters the catalog rail."
     ],
     [
      "The New initiative button",
      "It sits on the product page and looks like it creates work. It navigates you to Initiatives and does nothing else.",
      "Run an investigation in chat, then generate an initiative from that investigation."
     ],
     [
      "The Members pane",
      "It lists the product owner and then your entire workspace team, which reads like access control. It is not.",
      "Set who sees what in Team. Permissions are per person, per workspace — never per product."
     ]
    ]
   ],
   [
    "callout",
    "warn",
    "Deleting a product cannot be undone. Its initiatives are not deleted — they are unlinked and survive without a product. The confirm dialog tells you how many before you commit."
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "connect-a-tool",
      "Connect a tool"
     ],
     [
      "create-an-initiative",
      "Create an initiative"
     ],
     [
      "pick-and-ship-a-fix",
      "Pick and ship a fix"
     ],
     [
      "permissions-and-seats",
      "Permissions and seats"
     ]
    ]
   ]
  ]
 },
 "build-the-graph": {
  "title": "Make your synced data answerable",
  "lede": "Syncing a tool copies its records in. Running the AI Brain is what turns them into something the AI can reason over.",
  "kind": "how-to",
  "read": "6 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "A sync is a delivery. It drops raw records into your workspace and stops there. Those records are not yet connected to each other, so the AI cannot follow a thread from a Sentry error to the release that caused it. The AI Brain is the run that builds those connections."
   ],
   [
    "quote",
    "Until the AI Brain finishes, a new workspace answers nothing."
   ],
   [
    "p",
    "One constraint shapes most of what follows: when Vernais answers from YOUR CONNECTED DATA, every claim has to trace back to a record it can point at. It will not invent a cause. A question it cannot ground in your data returns nothing rather than a guess. Questions about the outside world, or about general knowledge, it answers like any good assistant — and tells you which world the answer came from."
   ],
   [
    "h2",
    "Run it"
   ],
   [
    "callout",
    "tip",
    "Run the AI Brain once in every new workspace, and again each time you connect a tool."
   ],
   [
    "steps",
    [
     [
      "Open Integrations",
      "Left nav → Integrations. The section is called `Connect & Sync`."
     ],
     [
      "Find the runner",
      "In the left rail, under `Pipeline`, click `Run AI Brain`. It is not in the Data section — that catches most people out."
     ],
     [
      "Check the raw count",
      "The screen shows `Raw records` at the top. If it reads 0, sync a tool first. The run refuses to start on nothing and tells you there is nothing to process."
     ],
     [
      "Click Run AI Brain",
      "Stages stream in one at a time, each reporting its real numbers. The screen refreshes about every second and a half."
     ],
     [
      "Wait for Pipeline complete",
      "It takes a few minutes. The run happens on the server, so you can navigate away. A second click while it runs does not start a second run."
     ],
     [
      "Check it worked",
      "Go to Data. The `Nodes` table now has rows and the graph draws. Then ask the AI something you already know the answer to."
     ]
    ]
   ],
   [
    "try",
    "how many jira tickets are open right now?"
   ],
   [
    "h2",
    "What the run does to your records"
   ],
   [
    "p",
    "Each stage hands its output to the next. Nothing here is a black box — you can open any result in [[look-up-a-record|the Data section]] and read the source record behind it."
   ],
   [
    "table",
    [
     "Step",
     "What happens"
    ],
    [
     [
      "**Removes duplicates**",
      "The same ticket pulled twice collapses into one record. The copy is kept and marked with the record it folded into, so you can always see what was set aside."
     ],
     [
      "**Reads meaning**",
      "Each record becomes a set of numbers that captures what it is about. That is how the AI knows a 'cart' record sits near a 'checkout' record without you writing a rule."
     ],
     [
      "**Pulls out facts**",
      "It reads the text and lifts out the things and the links between them: this ticket mentions `v2.2.1`, this error hits checkout."
     ],
     [
      "**Checks each fact against its source**",
      "A fact has to be entailed by the words of the record it came from. If the source does not support it, the fact is thrown out rather than stored. Borderline ones are held back for review instead of entering the graph."
     ],
     [
      "**Merges the same thing seen in different tools**",
      "Stripe's `Acme Corp` and Zendesk's `acme.com` become one thing. This is the move that lets a question cross from one tool to another."
     ],
     [
      "**Groups it into topics**",
      "Related records cluster together, and each cluster gets a name drawn from your own text. Nobody types the list."
     ]
    ]
   ],
   [
    "h2",
    "When to run it"
   ],
   [
    "callout",
    "tip",
    "Run it whenever the shape of your data changed — a new tool, new streams or fields, or a purge."
   ],
   [
    "list",
    [
     "**After you connect a tool** — sync it first, then run. The Brain works on records, not on credentials.",
     "**In a new workspace** — every workspace has its own private graph. Nothing carries over from another one, so a fresh workspace starts genuinely empty.",
     "**After a purge** — a purge deletes that tool's records and the graph built from them, while keeping the connection itself. Re-syncing brings the records back. The Brain is what rebuilds the graph over them."
    ]
   ],
   [
    "p",
    "Data can also flow in on its own. Once one full run has completed for the workspace, a sync that brings in new or changed records queues an incremental run by itself. This is on by default. A sync that changed nothing does nothing. See [[stream-data-in-live|Stream data in live]] for how that works."
   ],
   [
    "callout",
    "accent",
    "After that first full build, a routine sync does not need a manual run — new records join the graph on their own. Re-run the Brain when you change what is in scope, not when you add more of the same. The test: did the shape of your data change, or only its volume?"
   ],
   [
    "h2",
    "What you see while it runs"
   ],
   [
    "p",
    "The screen is a live receipt, not a spinner. Each stage reports the numbers it actually produced, and four counts sit above them:"
   ],
   [
    "list",
    [
     "**Raw records** — what your tools delivered.",
     "**Signals (clean)** — what survived de-duplication. These are the records the AI reasons from.",
     "**Duplicates** — the copies that were folded away.",
     "**Dedup index** — the fingerprints used to spot those copies."
    ]
   ],
   [
    "p",
    "A header line traces the same path in one sentence: raw → dedup index → clean, followed by the duplicate count. The run ends on `Pipeline complete` or `Pipeline failed`."
   ],
   [
    "callout",
    "note",
    "This takes a few minutes, not seconds. It reads every record, checks every extracted fact against its source, and re-clusters the whole corpus. There is no faster partial mode for a first build."
   ],
   [
    "h2",
    "What survives a re-run"
   ],
   [
    "callout",
    "tip",
    "Re-running is safe: it rebuilds what the AI derived and never touches the records your tools sent."
   ],
   [
    "p",
    "The split is simpler than it looks. Everything your tools sent stays exactly as it arrived. Everything the AI worked out gets thrown away and worked out again from those same records."
   ],
   [
    "table",
    [
     "What",
     "On a re-run"
    ],
    [
     [
      "**Your raw records**",
      "Untouched. The run reads them and never writes them."
     ],
     [
      "**Your connections and field choices**",
      "Untouched. Running the Brain is not a sync."
     ],
     [
      "**Topics and umbrellas**",
      "Rebuilt from scratch. Names and ids can change between runs, so a topic you bookmarked may come back with a different name."
     ],
     [
      "**Merged entities**",
      "Also rebuilt from scratch. The AI re-derives the same merges from the same records, but the ids behind them are new. Treat an entity id as a detail of one run, not a stable handle."
     ]
    ]
   ],
   [
    "limit",
    [
     [
      "Five brain runs every five minutes, per workspace",
      "The window rolls; a sixth run is refused until it clears",
      "One run rebuilds everything, so a second click adds nothing. Wait for `Pipeline complete`."
     ],
     [
      "Running the AI Brain takes two grants, both off by default",
      "You need `Connect / sync / disconnect / purge` to reach the section, and `Run the AI Brain manually` to start a run",
      "Ask your workspace owner to grant both, or ask them to run it for you. See [[permissions-and-seats|Permissions and seats]]."
     ]
    ]
   ],
   [
    "h2",
    "When the graph stays empty"
   ],
   [
    "anti",
    [
     [
      "The silent sync",
      "You connected a tool and synced it, but never ran the Brain. The records sit in raw form and the graph has nothing in it.",
      "Run the AI Brain once for this workspace."
     ],
     [
      "The wrong workspace",
      "The Brain always builds into the workspace you are in, and no workspace can read another one's graph. A run in one leaves the other empty.",
      "Switch to the workspace you want answers from, then run it there."
     ],
     [
      "The refused run",
      "There are no roles here — each person holds the permissions the workspace owner assigned them. Without `Run the AI Brain manually` the button still appears, and the run is refused when you click it.",
      "Ask the workspace owner to grant you `Run the AI Brain manually`."
     ]
    ]
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "connect-a-tool",
      "Connect a tool"
     ],
     [
      "stream-data-in-live",
      "Stream data in live"
     ],
     [
      "how-vernais-knows-things",
      "How Vernais knows things"
     ],
     [
      "look-up-a-record",
      "Look up a record"
     ]
    ]
   ]
  ]
 },
 "stream-data-in-live": {
  "title": "Send data in as it happens",
  "lede": "Give a sender a private URL and a signing secret, and new records land in Vernais the moment they happen — no waiting for the next sync.",
  "kind": "how-to",
  "read": "5 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "A sync pulls. A webhook pushes. Instead of Vernais asking your tool for new records on a timer, your tool sends each record the moment it happens."
   ],
   [
    "p",
    "You turn this on per tool, on that tool's own detail page. Vernais mints a private URL and a signing secret. Any sender that can POST JSON can use them — the tool itself, or a small service you own."
   ],
   [
    "callout",
    "accent",
    "A schedule covers most needs. If a 15-minute delay is fine, set an auto-sync interval on the `Settings` tab and skip this page. The test: would an answer be wrong if the record showed up 15 minutes late?"
   ],
   [
    "h2",
    "Before you start"
   ],
   [
    "list",
    [
     "**Connect the tool first.** The `Webhooks` tab shows `Connect first` until credentials are saved. A webhook hangs off a connection.",
     "**You need the integrations permission.** It is an elevated permission the workspace owner grants per person. Without it the whole Integrations section is hidden, so there is nothing to find.",
     "**Have a sender in mind.** Vernais receives. It does not configure the far end for you. Someone has to point a tool or a script at the URL."
    ]
   ],
   [
    "callout",
    "note",
    "This is an inbound path only. Vernais does not push data out to other systems."
   ],
   [
    "h2",
    "Turn on the webhook"
   ],
   [
    "callout",
    "tip",
    "Enabling mints a secret, so plan to sign from the very first delivery."
   ],
   [
    "steps",
    [
     [
      "Open the Webhooks tab",
      "Go to Integrations, open the tool, then the `Webhooks` tab. Before it is on, you see one button: `Enable webhook`."
     ],
     [
      "Enable it",
      "Click `Enable webhook`. Vernais generates an unguessable token and a signing secret. The page flips to the live view: four counters across the top, an `ENDPOINT` card below."
     ],
     [
      "Copy the URL",
      "The `Webhook URL` field holds your address. It reads like `https://your-host/api/webhooks/ingest/stripe/<token>`. The token in the path is the only thing that identifies your connection, so treat the whole URL as a secret."
     ],
     [
      "Copy the signing secret",
      "Click the eye icon to reveal `Signing secret`, then the copy icon. Paste the URL and the secret into your sender's settings."
     ],
     [
      "Check the target stream",
      "The `Target stream` counter names where events land — `webhook` by default. Deliveries show up under that stream on the tool's `Events` tab."
     ]
    ]
   ],
   [
    "h2",
    "Sign every delivery"
   ],
   [
    "callout",
    "tip",
    "The signing secret proves a delivery really came from your sender and was not altered on the way."
   ],
   [
    "p",
    "Your sender computes an HMAC of the exact request body, keyed with the secret, and sends it as a header. Vernais recomputes it and compares. Two header names work: `X-Atmos-Signature` and `X-Hub-Signature-256`. The value format is identical."
   ],
   [
    "code",
    "http",
    "POST /api/webhooks/ingest/stripe/<your-token>\nContent-Type: application/json\nX-Atmos-Signature: sha256=<hex hmac of the raw body, keyed with your secret>\n\n{\"id\": \"evt_1a2b3c\", \"type\": \"charge.failed\", \"amount\": 4900}"
   ],
   [
    "p",
    "Send one record as an object, or several as a JSON array. Vernais keys each record on its `id`, or failing that its `uuid` or `key`, or a hash of the record itself. Resending the same key updates that record instead of duplicating it."
   ],
   [
    "callout",
    "note",
    "Once a secret exists, an unsigned or wrong-signed delivery is rejected with a `401` — not accepted with a warning. Enabling mints a secret, so this applies to every webhook you make."
   ],
   [
    "h3",
    "Rotating the secret"
   ],
   [
    "p",
    "`Rotate secret` issues a fresh secret. It also issues a fresh token, which changes the URL."
   ],
   [
    "callout",
    "warn",
    "Rotating destroys the old secret and the old URL for good. Every sender still using them stops working until you paste in both new values. The button reads `Rotate secret`, but the URL moves too."
   ],
   [
    "h2",
    "Send a test event"
   ],
   [
    "p",
    "Click `Send test event`. Vernais writes a small synthetic record through the same ingest step a live delivery uses, and logs it. A toast reports `Test delivered · 1 event ingested`, and a row appears in the history below."
   ],
   [
    "callout",
    "note",
    "The test starts inside Vernais, so it skips the token lookup and the signature check. It proves the write path and the target stream, not your sender's signing. Only a real POST proves that."
   ],
   [
    "callout",
    "note",
    "The `Send test event` action on the Overview tab is mislabelled — it runs the credential test instead. Use the button on the `Webhooks` tab."
   ],
   [
    "h2",
    "Read the delivery history"
   ],
   [
    "p",
    "`RECENT DELIVERIES` lists the last 40, newest first: arrival time, status, and the event and byte counts. A rejection carries its reason on the same row."
   ],
   [
    "table",
    [
     "What you see",
     "What it means",
     "What to do"
    ],
    [
     [
      "delivered",
      "The events were written to your workspace.",
      "Nothing. Check the `Events` tab to see them."
     ],
     [
      "rejected · missing signature",
      "Your sender is not signing at all.",
      "Add the `X-Atmos-Signature` header."
     ],
     [
      "rejected · bad signature",
      "The secret does not match. Common right after a rotate.",
      "Re-copy the secret into the sender."
     ],
     [
      "nothing at all",
      "A wrong URL, a disabled webhook, an oversized body, or too many deliveries at once. These are refused before anything is logged.",
      "Read the status code the sender got back: `404` means the URL, `413` means the body, `429` means the rate."
     ]
    ]
   ],
   [
    "h2",
    "Make it answerable"
   ],
   [
    "p",
    "A delivery lands as a raw record, and the `Events` tab shows its status as `raw`. Raw records are stored, not understood. The AI Brain is what turns them into the signals, entities and topics the AI reasons over."
   ],
   [
    "p",
    "Once a full build has finished for the workspace, Vernais folds new records in on its own. A background worker checks every couple of minutes and drains whatever is waiting. Before that first full build, deliveries stack up raw and no question can reach them."
   ],
   [
    "callout",
    "tip",
    "Run [[build-the-graph|the AI Brain]] once by hand before you rely on any webhook."
   ],
   [
    "h2",
    "Limits"
   ],
   [
    "limit",
    [
     [
      "1 MB per request body",
      "Checked per request; the sender gets a `413` and nothing is logged.",
      "Split one large batch into several smaller POSTs."
     ],
     [
      "500 events per delivery",
      "A longer array is accepted, but only the first 500 are written. The response reports how many were ingested.",
      "Send more than one delivery."
     ],
     [
      "120 deliveries a minute",
      "Counted per sender IP and per connection, over a rolling 60 seconds. Over it, the sender gets a `429`.",
      "Batch several records into one array instead of one POST each."
     ]
    ]
   ],
   [
    "p",
    "A webhook fills the gap between syncs. It is not a way to backfill history — a live sync is itself capped, so for anything older, run a sync. See [[limits-and-caps|Limits and caps]] for the rest."
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "connect-a-tool",
      "Connect a tool"
     ],
     [
      "build-the-graph",
      "Build the graph"
     ],
     [
      "limits-and-caps",
      "Limits and caps"
     ],
     [
      "permissions-and-seats",
      "Permissions and seats"
     ]
    ]
   ]
  ]
 },
 "tag-evidence": {
  "title": "Turn a chat message or page into evidence",
  "lede": "Your team already knows things Vernais can't read. Tag a chat message or a page to an initiative and it becomes a signal that shows up in the evidence.",
  "kind": "how-to",
  "read": "6 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "Vernais reads your connected tools. It does not read the hallway. When a support lead explains the real cause in a channel, or you write the context up in a page, that knowledge sits outside the graph. Tagging pulls it in. Each tag becomes one signal on the initiative you picked, scored and filed like any other piece of evidence."
   ],
   [
    "h2",
    "Tag a message in live chat"
   ],
   [
    "callout",
    "tip",
    "Tag while you type. The picker attaches to the message you are about to send, not to one already posted."
   ],
   [
    "steps",
    [
     [
      "Open the picker",
      "Type `/` at the very start of the composer and pick `Capture as a signal`. Or click the `Capture as signal` button in the composer toolbar. A search box opens listing your workspace's initiatives."
     ],
     [
      "Pick the initiatives",
      "Click one or more. Each appears as a removable chip above the input. Use the + button to add another. If the list is empty you get `No initiatives yet — create one in the Initiatives section`."
     ],
     [
      "Type the message and send",
      "The message posts to the channel or DM exactly as normal. It also files one signal per tagged initiative. The sent message carries a small target chip for each one, with the initiative code and name."
     ]
    ]
   ],
   [
    "callout",
    "note",
    "Staged tags clear when you switch channel or DM. That is deliberate — it stops a message routing to an initiative you picked in a different conversation. If you navigate away mid-compose, pick again."
   ],
   [
    "h2",
    "Send a page into an initiative"
   ],
   [
    "p",
    "A page carries more than a chat line. Use it when you have written the background up properly."
   ],
   [
    "steps",
    [
     [
      "Open the editor menu",
      "In the page, type `/` and pick `Send page to initiative`."
     ],
     [
      "Pick the initiatives",
      "A picker opens listing the initiatives that are not archived. Choose one or more."
     ],
     [
      "The whole page becomes one signal",
      "Title and body are captured together as a single signal on each initiative you picked. Not one signal per paragraph — one per initiative. The editor confirms with a count, and tells you if a destination failed."
     ]
    ]
   ],
   [
    "callout",
    "note",
    "A private or restricted page stays restricted. Tagging never widens who can read it. The signal is visible to the page's original audience, its owner and you — so teammates on the initiative may not see it at all."
   ],
   [
    "h2",
    "Find it in the initiative"
   ],
   [
    "p",
    "This is the step most people miss. A tagged signal does not land on the initiative's front page — it lands under two toggles in Identify, both of which default away from it."
   ],
   [
    "steps",
    [
     [
      "Open the Identify tab",
      "Go to Initiatives, open the initiative, pick `Identify` and scroll to `Signal clusters`."
     ],
     [
      "Switch to Post-initiative creation",
      "The toggle opens on `Pre-initiative creation`, which shows only what the investigation clustered before this initiative existed. Everything tagged afterwards lives under `Post-initiative creation`."
     ],
     [
      "Pick the right kind",
      "`Solutions & tasks` is selected by default and holds signals that propose a fix. A message that describes what is happening is a statement — click `Statements` to see it, along with anything judged noise."
     ],
     [
      "Read the two cards",
      "`Related signal clusters` and `Non-related signal clusters`. Your tag is in one of them. Click through to the records table for the full list."
     ]
    ]
   ],
   [
    "table",
    [
     "Source",
     "Glyph",
     "Label",
     "Shown as"
    ],
    [
     [
      "Live chat",
      "💬",
      "Live-chat message",
      "the first 60 characters of the message"
     ],
     [
      "Page",
      "📃",
      "Tagged page",
      "the page title"
     ],
     [
      "File upload",
      "📄",
      "Uploaded file",
      "the file name"
     ],
     [
      "Meeting",
      "🎙️",
      "Meeting transcript",
      "the meeting title"
     ]
    ]
   ],
   [
    "p",
    "Each signal carries who tagged it. Tagging the same message to three initiatives creates three separate signals — one per initiative, scored separately against each problem."
   ],
   [
    "h2",
    "Related and unrelated"
   ],
   [
    "p",
    "Tagging is not a promise that something counts. Vernais scores every captured signal against that initiative's problem and files it into one of the two buckets, with a 0–10 relation score and a written reason. A tangential message honestly lands in the non-related card rather than padding the case. Related signals are ranked, strongest first."
   ],
   [
    "p",
    "It judges against the whole problem area, not the narrow root cause. A message about the same funnel counts even when it blames a different cause or proposes a different fix. A message about a different product area does not, however actionable it sounds."
   ],
   [
    "p",
    "Both buckets are rebuilt from your signals every time you open the initiative. There is no refresh button and no backfill step. A newly tagged message shows up on its own, and the same text always lands in the same bucket."
   ],
   [
    "callout",
    "accent",
    "The AI is not the last word. If it filed something as unrelated and you know it matters, open the initiative's `Validate` tab, expand the `Unrelated signals` row and click `Mark as evidence`. That holds the signal in the related bucket and on the graph while the mark stands, and un-marking sends it back. It is a flag to keep the signal — it does not assert a cause. The test: can you say which part of the problem this record speaks to? Then mark it. If you cannot, the AI is probably right."
   ],
   [
    "h2",
    "What a signal can change"
   ],
   [
    "p",
    "Most tags land quietly in a bucket and nothing else moves. Some do more. A signal has to clear two bars first: relevant, and fresh — meaning it adds genuinely new information rather than restating what the initiative already says. Clear both and it can nudge the initiative's confidence, refine the problem statement, or add an insight."
   ],
   [
    "p",
    "The nudge is bounded. Confidence can move at most 25 points in either direction, and the result is clamped between 0 and 100. One chat message cannot swing an initiative from nothing to certain, and most signals do not move the number at all. The Activity log records what happened: `Chat signal added` with `related — initiative updated.`, `related.`, or `filed as unrelated.`"
   ],
   [
    "h2",
    "Where tagging silently does nothing"
   ],
   [
    "p",
    "Three failures give you no error at all. They are worth knowing by name."
   ],
   [
    "anti",
    [
     [
      "The wordless message",
      "An attachment with no typed text gives Vernais nothing to read, so the message and its tag chip post but no signal is filed.",
      "Type a sentence into the message before you send it."
     ],
     [
      "The edit that changes nothing",
      "The signal is built from the message you sent, so editing it afterwards updates the chat for everyone and never re-routes or updates the filed signal.",
      "Send a new tagged message with the correction."
     ],
     [
      "The delete that leaves evidence",
      "The chat message and the initiative signal are separate records, so deleting the message leaves the signal on the initiative.",
      "Remove it from the cluster's records table — the initiative's owner or reporter only."
     ],
     [
      "The encrypted DM",
      "An end-to-end encrypted DM is unreadable to the server by design, so the message posts with its tag chip and no signal is ever filed. A mention in one raises no notification either, for the same reason. The lock and the `E2EE` chip in the conversation header are the only tell.",
      "Tag from a channel or an ordinary DM. To keep something from an encrypted DM, paste it into a page and use `Send page to initiative`."
     ]
    ]
   ],
   [
    "callout",
    "note",
    "A chat tag takes a few seconds to appear inside the initiative. The message posts at once, then the scoring runs in the background with no progress bar. The target chip on the sent message records what you tagged — it does not confirm the signal was filed. A page tag is the opposite: it finishes before the editor's confirmation, so that count is real."
   ],
   [
    "limit",
    [
     [
      "8 initiatives per message",
      "Picks past the eighth are dropped with no warning. Each new message gets its own eight, and tagging a page is capped the same way.",
      "Send a second tagged message for the rest."
     ]
    ]
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "create-an-initiative",
      "Create an initiative"
     ],
     [
      "work-out-the-cause",
      "Work out the cause"
     ],
     [
      "attach-files",
      "Attach files as evidence"
     ],
     [
      "talk-to-your-team",
      "Talk to your team"
     ]
    ]
   ]
  ]
 },
 "attach-files": {
  "title": "Attach files and notes as evidence",
  "lede": "Drop a PDF on an initiative. Vernais reads it, judges it against your problem, files it as evidence — and it can move the initiative's confidence.",
  "kind": "how-to",
  "read": "6 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "One constraint shapes most of what follows: when Vernais answers from YOUR CONNECTED DATA, every claim has to trace back to a record it can point at. It will not invent a cause. A question it cannot ground in your data returns nothing rather than a guess. Questions about the outside world, or about general knowledge, it answers like any good assistant — and tells you which world the answer came from. A file you attach becomes one of those records."
   ],
   [
    "h2",
    "Attach a file to an initiative"
   ],
   [
    "callout",
    "tip",
    "Attach to an initiative to keep a file as evidence. Attach to a chat message to ask a question about it."
   ],
   [
    "steps",
    [
     [
      "Open the initiative",
      "Go to Initiatives and open the one the file is about. Click the `Files` tab."
     ],
     [
      "Drop the file",
      "Drag it onto the dashed zone, or click the zone to pick one. You can pick several at once."
     ],
     [
      "Wait for the read",
      "A progress line shows while the server reads the file. A big scan takes longer than a Word doc."
     ],
     [
      "Read the verdict",
      "The file appears as a card with a badge: `↑ Updated initiative`, `Fresh evidence`, `Relevant`, `Not relevant` or `Filed`. That badge is the AI's judgement of your file against this initiative's problem."
     ],
     [
      "Open the card",
      "Click it to read the file as a page. If the file moved the initiative, the top of that page says so and lists what changed."
     ]
    ]
   ],
   [
    "h2",
    "What Vernais does with it"
   ],
   [
    "p",
    "Four things happen to every file, in order. A fifth happens only when the file earns it."
   ],
   [
    "cols",
    [
     [
      "Reads it",
      "The file is read on the server and turned into text. Both engines run locally — nothing is sent to a cloud parser."
     ],
     [
      "Turns it into a page",
      "The text becomes editable blocks — headings, lists and tables survive. The original bytes are not kept."
     ],
     [
      "Judges it",
      "The AI reads the start of your file next to this initiative's problem, root cause, current confidence and top hypotheses. It decides two things: is this relevant, and is it new."
     ],
     [
      "Files it as a signal",
      "The file is scored 0-10 against the problem and lands in a `Related` or `Unrelated` cluster on the Identify tab, with a written reason."
     ],
     [
      "Can update the initiative",
      "Only a file judged both relevant and new. It can then move the initiative's confidence, sharpen the problem statement, or record an insight."
     ]
    ]
   ],
   [
    "callout",
    "note",
    "The judge is deliberately hard to please. It only calls a file new when the file says something the initiative does not already reflect, and any confidence move is capped at 25 points in either direction. Most files change nothing. That is the design, not a failure."
   ],
   [
    "p",
    "A file is a full signal, not a passive attachment. It joins the clusters, the `Correlations` graph on the Validate tab and the hypotheses, like any other piece of evidence. See [[tag-evidence|Tag evidence]] for how a signal is scored."
   ],
   [
    "h2",
    "What it can read"
   ],
   [
    "callout",
    "tip",
    "If a human can read the text on it, Vernais can almost certainly read it too."
   ],
   [
    "table",
    [
     "What you attach",
     "How it gets read",
     "What survives"
    ],
    [
     [
      "**Office and structured docs** — `.docx` `.pptx` `.xlsx` `.csv` `.tsv` `.html` `.epub` `.json` `.xml` `.rtf` `.odt` `.md`",
      "MarkItDown converts it to markdown first",
      "Headings, lists and tables"
     ],
     [
      "**A digital PDF**",
      "Read natively, text intact",
      "The text as written"
     ],
     [
      "**A scanned PDF**",
      "The native read finds no text, so it falls through to OCR",
      "Recognised text, no layout"
     ],
     [
      "**A screenshot or photo** — `.png` `.jpg` `.jpeg` `.tif` `.tiff` `.webp` `.bmp` `.gif`",
      "OCR reads the text off the image",
      "Recognised text only"
     ],
     [
      "**Logs, code, config, odd extensions**",
      "Decoded as plain text as a last resort",
      "The raw text"
     ]
    ]
   ],
   [
    "p",
    "Each file card names the engine that read it, so you can tell an OCR read from a native one. An OCR read of a blurry screenshot is the one worth double-checking."
   ],
   [
    "limit",
    [
     [
      "25 MB per file",
      "Rejected before any text is extracted, so an oversize file fails fast",
      "Split the document and attach the section that carries the evidence"
     ],
     [
      "About 120,000 characters kept per file",
      "Text past that is cut; the stored page keeps what fits",
      "Attach the relevant chapter as its own file instead of the whole book"
     ],
     [
      "About 8,000 characters reach the judge",
      "The relevance verdict reads the opening of the file only, however long the file is",
      "Put the evidence near the front, or attach that section on its own"
     ],
     [
      "10 file reads a minute, per workspace",
      "A sliding 60-second window, shared with chat attachments and page imports",
      "Wait a moment, then upload the rest"
     ],
     [
      "No original download",
      "Only the read text is kept, as a page — the bytes are never stored",
      "Keep your own copy of the source file"
     ]
    ]
   ],
   [
    "callout",
    "accent",
    "Attaching everything is worse than attaching nothing. Each file is judged alone against the problem, and the verdict reads only the opening of it. A 200-page deck whose one relevant paragraph sits on page 140 reads as noise. The test: can you point at the page that changes someone's mind? Attach that."
   ],
   [
    "h2",
    "Four ways evidence arrives"
   ],
   [
    "p",
    "A file is one of four ways evidence reaches an initiative. All four become signals, and all four get scored the same way."
   ],
   [
    "list",
    [
     "**A file** — upload it on the Files tab. This page.",
     "**A page you wrote** — in Pages, use `Tag to initiative`. The whole page goes, not a selection. See [[write-things-down|Write things down]].",
     "**A live-chat message** — tag an initiative on the message. See [[talk-to-your-team|Talk to your team]].",
     "**A meeting transcript** — it attaches on its own if the meeting was linked to the initiative. See [[run-a-meeting|Run a meeting]]."
    ]
   ],
   [
    "h2",
    "Chat attachments are a different thing"
   ],
   [
    "p",
    "A chat attachment goes on one message. Click `+` in the composer, then `Attach file`. Vernais reads it with the same engines, hands the text to the model for that turn, and answers your question about it."
   ],
   [
    "try",
    "here's the support export from last week — does it back up the promo-code theory?"
   ],
   [
    "table",
    [
     "",
     "Chat attachment",
     "Initiative file"
    ],
    [
     [
      "Lives on",
      "One chat message",
      "The initiative, on the Files tab"
     ],
     [
      "What it is for",
      "Asking a question about the file right now",
      "Keeping the file as evidence for the work"
     ],
     [
      "Gets scored 0-10",
      "No",
      "Yes — Related or Unrelated, with a reason"
     ],
     [
      "Can move confidence",
      "No",
      "Yes, when it is relevant and new"
     ],
     [
      "Shows up later",
      "In that thread's history",
      "In the clusters, the Correlations graph and the hypotheses"
     ]
    ]
   ],
   [
    "callout",
    "note",
    "One overlap is worth knowing. If the chat thread you attach to is the thread that produced an initiative, Vernais routes the file to that initiative too — the same read, judge and file flow as the Files tab. The attachment chip then reads `Filed to initiative`, or `↑ Updated initiative` if it moved the number. Attaching in any other thread does none of that."
   ],
   [
    "h2",
    "Who can see it, and deleting"
   ],
   [
    "p",
    "A file you upload is visible to your whole workspace. Meeting transcripts are the exception: a transcript is restricted to the people who were in the meeting, so a teammate who missed it will not see it in Files at all. Two people can therefore see honestly different file counts on the same initiative."
   ],
   [
    "callout",
    "warn",
    "Deleting a file removes the only copy Vernais has. The original bytes were never stored, so the read text goes with it, along with its signal, its score and its contribution to the graph. Re-uploading means re-reading. Only the initiative's owner or reporter can delete a file — a teammate cannot quietly destroy your evidence."
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "tag-evidence",
      "Tag evidence"
     ],
     [
      "create-an-initiative",
      "Create an initiative"
     ],
     [
      "work-out-the-cause",
      "Work out the cause"
     ],
     [
      "limits-and-caps",
      "Limits and caps"
     ]
    ]
   ]
  ]
 },
 "run-a-meeting": {
  "title": "Run a meeting that becomes evidence",
  "lede": "Meet in Vernais, turn on the transcript, and it files itself — as a page for the people who were there, and as evidence on the initiative you linked.",
  "kind": "how-to",
  "read": "7 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "h2",
    "Link the meeting before you run it"
   ],
   [
    "p",
    "A meeting here is a calendar event with video switched on. Add a guest and the event turns into a meeting on its own. There is no separate meetings list."
   ],
   [
    "callout",
    "tip",
    "Link the initiative in the composer before the call, not after. That link is the whole difference between notes and evidence."
   ],
   [
    "steps",
    [
     [
      "Open the composer",
      "Calendar → `Create`, or click an empty slot on the Day or Week grid. The form opens in the left panel. The `Create` dropdown also has a `Video meeting` preset if you want it on from the start."
     ],
     [
      "Add your guests",
      "Search workspace members. Adding one flips the `Video meeting` switch on for you."
     ],
     [
      "Link an initiative",
      "Use the `Link to initiative…` field. Its owner, assignee and reporter show up as one-tap guests, so you can invite the people who own the problem."
     ],
     [
      "Save",
      "The event now carries the initiative id. That id is what routes the transcript later."
     ]
    ]
   ],
   [
    "callout",
    "note",
    "The composer lets you add a second initiative, but the event stores only the first one. The transcript routes to that one and no other. Add the initiative you actually want the evidence on first."
   ],
   [
    "h2",
    "Answer the invitation"
   ],
   [
    "p",
    "RSVP is not manners here. It is the gate on your own join button."
   ],
   [
    "p",
    "Open the event and use `Going?` → `Yes`, `No` or `Maybe`. Only people on the guest list can respond. The organizer is told either way, so a decline is never silent."
   ],
   [
    "table",
    [
     "Your answer",
     "What you get",
     "What the organizer gets"
    ],
    [
     [
      "**Yes** or **Maybe**",
      "The join button on the event card",
      "\"is going to\" or \"might attend\""
     ],
     [
      "**No**",
      "The event greys out on your grid",
      "\"declined\""
     ],
     [
      "**Pending**",
      "No join button. The card tells you to respond first",
      "Nothing yet"
     ]
    ]
   ],
   [
    "h2",
    "Ask for a different time"
   ],
   [
    "p",
    "Guests cannot edit an event. Only the organizer can. Your one lever is `Propose a new time`."
   ],
   [
    "p",
    "Pick the slot on the calendar, where you can see everyone's schedule while you choose, then `Send proposal`. The organizer reviews it on their own grid and picks `Accept` or `Decline`. Accepting moves the meeting for everyone and notifies them. Declining tells only you. If you propose twice, the newer one replaces your pending one, and the button reads `Propose a different time`."
   ],
   [
    "limit",
    [
     [
      "Propose a new time only works on a single, timed meeting",
      "A recurring series or an all-day block is refused, because there is no per-occurrence model to move",
      "Ask the organizer to change the series time directly"
     ]
    ]
   ],
   [
    "h2",
    "Join the call"
   ],
   [
    "p",
    "Click the event, then `Join meeting` — or `Join now` once someone has started it. The room opens inside the app, not in an external tab."
   ],
   [
    "p",
    "The first person in flips the meeting to live, and everyone else gets a notification to join. Inside you get the participant grid, a docked chat panel, emoji reactions, raise hand, and live captions you can toggle with `Captions on`."
   ],
   [
    "limit",
    [
     [
      "The Calendar bell lists `Join now` only from 5 minutes before the start through 30 minutes after it",
      "A meeting that is already live stays in the bell the whole time it runs; outside that window the bell drops it",
      "Open the event itself — the card joins any time until the meeting ends"
     ],
     [
      "A meeting nobody ever started closes itself about 14 hours after its scheduled end",
      "It goes grey and reads that the meeting wasn't held in time; an ended meeting cannot be opened",
      "Create a new event for the conversation you still need"
     ]
    ]
   ],
   [
    "callout",
    "note",
    "Video is off until an operator sets the three LiveKit keys. Until then every join answers \"Video meetings aren't configured yet\". The rest of the calendar — invites, RSVPs, proposed times — works without them."
   ],
   [
    "h2",
    "What keeps the room private"
   ],
   [
    "p",
    "Put a member on the guest list and the door closes: the organizer and the invited members get in, and anyone else is refused. A meeting carrying no member guests is the exception — it stays open to the whole workspace. If you want the room private, invite the people you want in it."
   ],
   [
    "p",
    "When you join, Vernais mints you a pass for that one room. The pass expires. Its life is tied to that meeting's scheduled end, plus about an hour of slack, and never runs past three hours."
   ],
   [
    "p",
    "That short life is doing real work. The video service accepts any unexpired pass and has no way to cancel one it already handed out. So the pass is built to die on its own. Ending for all is the other half: it disconnects every person in the room at once."
   ],
   [
    "callout",
    "tip",
    "To get people out of a room now, use `End everyone`. Closing your own tab removes you and nobody else."
   ],
   [
    "h2",
    "Record the transcript"
   ],
   [
    "callout",
    "tip",
    "Only the organizer can start recording, and everyone in the room sees it running."
   ],
   [
    "p",
    "Hit `Record transcript` in the control bar. A red `Transcript recording` pill appears for every person in the room. There is no silent capture."
   ],
   [
    "p",
    "Here is the mechanism, because it decides who ends up in your transcript. Each person's own browser turns that person's own speech into text and sends it up. Nothing listens to the room as a whole. That is why the transcript carries real speaker names instead of \"Speaker 1\"."
   ],
   [
    "callout",
    "note",
    "That trick needs the browser's speech engine, which in practice means Chrome or Edge. Someone on another browser joins fine, talks fine, and contributes nothing to the transcript. If a key voice is on Safari, ask them to switch before you start."
   ],
   [
    "anti",
    [
     [
      "The wrong record button",
      "`Record screen` sits in the same control bar and reads like the same thing. It saves a WebM to your own downloads folder and never reaches Vernais, and it only lights up while you are sharing your screen.",
      "Use `Record transcript` for anything you want the AI to read."
     ],
     [
      "The silent room",
      "Recording was on, but nobody spoke, or every speaker was on an unsupported browser. Nothing was captured, so nothing is filed.",
      "Watch the live captions during the call — if you see your words, you are in the transcript."
     ]
    ]
   ],
   [
    "h2",
    "End it, and the transcript files itself"
   ],
   [
    "p",
    "The organizer clicks `End everyone`. That ends the meeting and files the transcript. If instead everyone drifts out, the last person to leave files the transcript too — but the meeting stays open, so anyone invited can still rejoin it."
   ],
   [
    "callout",
    "warn",
    "`End everyone` disconnects every person at once, and an ended meeting cannot be rejoined. Anyone who still needs the room has to be re-invited to a new one."
   ],
   [
    "p",
    "If anything was captured, Vernais assembles the transcript and files it. If nothing was said, nothing is filed. It routes once and only once, so an end plus a stray leave cannot produce two copies. A sweep runs in the background about once a minute and picks up any ended meeting whose transcript never landed."
   ],
   [
    "h2",
    "Where the transcript lands"
   ],
   [
    "p",
    "Every captured meeting writes a page: Pages → `Transcript` → the date → `<meeting title> — <date>`. That page is restricted to the invited people, plus anyone who actually spoke in the room."
   ],
   [
    "p",
    "The page carries a `Summary`, then `Decisions`, then `Action items` as real checkboxes, then the speaker-labelled transcript under a `Transcript` heading. Each of those sections only appears if the call produced one. If you linked an initiative, a live view of it sits at the top. The model that writes the summary is told to stay faithful to the transcript and to return empty lists when there is nothing to report."
   ],
   [
    "callout",
    "note",
    "The date folder is visible to the workspace, but the transcript pages inside it are not. A teammate who was not in the call sees an empty-looking folder. That is the restriction working, not a bug."
   ],
   [
    "h2",
    "The handoff into an initiative"
   ],
   [
    "p",
    "This is the step the rest of Vernais depends on. If the meeting was linked, the transcript is also filed on that initiative as a signal."
   ],
   [
    "p",
    "Vernais reads it, judges whether it is actually relevant to that initiative, and files it into the correlations, hypotheses and Decide. It only edits the initiative when it judges the transcript both relevant and new — a call that repeats what is already there is filed as evidence and changes nothing."
   ],
   [
    "p",
    "Everyone in the meeting gets an inbox note either way. When the meeting was linked and the call produced action items, that note counts how many were routed into the initiative. Otherwise it tells you the transcript is ready."
   ],
   [
    "callout",
    "accent",
    "Not every meeting deserves a link. A weekly status call with no bearing on an open question will file a signal that adds nothing to it. The test: could one sentence from this call change what you believe about the initiative? If not, leave it unlinked and let the transcript live in Pages."
   ],
   [
    "p",
    "From there the transcript behaves like any other evidence you hand over. See [[tag-evidence|Tag evidence]] for the same handoff from a page or a chat message, and [[work-out-the-cause|Work out the cause]] for what the initiative does with it."
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "tag-evidence",
      "Tag evidence"
     ],
     [
      "create-an-initiative",
      "Create an initiative"
     ],
     [
      "work-out-the-cause",
      "Work out the cause"
     ],
     [
      "plan-your-week",
      "Plan your week"
     ]
    ]
   ]
  ]
 },
 "scrape-the-web": {
  "title": "Collect public web data with a scrape",
  "lede": "Ask Vernais to gather public pages about a topic, and answer the two questions it asks before it starts.",
  "kind": "how-to",
  "read": "7 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "A scrape is a net, not a question. A [[how-vernais-answers|web search]] opens two pages, answers you, and keeps nothing. A scrape crawls many sites, pulls out what it finds, and saves every item. You can ask about the collection later."
   ],
   [
    "p",
    "One constraint shapes most of what follows: when Vernais answers from YOUR CONNECTED DATA, every claim has to trace back to a record it can point at. It will not invent a cause. A question it cannot ground in your data returns nothing rather than a guess. Questions about the outside world, or about general knowledge, it answers like any good assistant — and tells you which world the answer came from."
   ],
   [
    "h2",
    "Start it from the chat composer"
   ],
   [
    "callout",
    "tip",
    "Turn the `AI Web scraping` toggle on before you type. Chat is the only place a scrape can be started."
   ],
   [
    "p",
    "The toggle matters more than it looks. With it on, the server takes over and walks you through a fixed flow, one step per turn. Without it, your message falls through to the AI's own improvised version, which asks a third question that no longer does anything. Click `+` in the composer and pick `AI Web scraping`, or type `/scrape`."
   ],
   [
    "steps",
    [
     [
      "Turn on the toggle",
      "Click `+` in the chat composer and pick `AI Web scraping`. A chip appears in the chat bar showing the lane is active."
     ],
     [
      "Name your subject",
      "Type the topic and send. Name a concrete thing — a brand, a product, and what you want from it."
     ],
     [
      "Answer two cards",
      "A popup asks how many pages per site, and how broad the search should be. Tap one option on each. Nothing has been scraped yet."
     ],
     [
      "Choose paid or public",
      "It searches for sources, then shows what it found. A card lists any paid sites by name and asks you to include or skip them. Still nothing has been scraped."
     ],
     [
      "Watch it run",
      "Once you tap, the scrape starts. A chip appears at the bottom right and a live panel opens on its own."
     ]
    ]
   ],
   [
    "try",
    "reviews of jiffy shirts dtf printing quality"
   ],
   [
    "callout",
    "accent",
    "If you want an answer now and do not need it saved, use `Web search` instead — it reads a couple of pages and replies in one turn. The test: would you ask a second question about this data next week?"
   ],
   [
    "h2",
    "The two settings"
   ],
   [
    "p",
    "These two cards decide everything about the run. One controls depth inside each site. The other controls how many sites get found in the first place."
   ],
   [
    "params",
    [
     [
      "pages",
      "2 / 5 / 10 / all",
      true,
      "How far it keeps clicking 'next page' inside each site it finds. This multiplies against every site, so it drives run time more than anything else."
     ],
     [
      "intensity",
      "low / medium / high",
      true,
      "How many differently-worded searches it runs to FIND sites. Low is about 6 angles. Medium is about 20. High has no cap. It changes how many sites turn up, not how deeply each page is read."
     ]
    ]
   ],
   [
    "table",
    [
     "Your goal",
     "Tap this",
     "What it costs you"
    ],
    [
     [
      "A quick read on opinion",
      "2 pages, Low",
      "A few sites, a few minutes"
     ],
     [
      "A solid review corpus",
      "5 pages, Medium",
      "Many sites, many minutes"
     ],
     [
      "An exhaustive sweep",
      "10 or All pages, High",
      "Tens of minutes, and a lot of near-duplicate items"
     ]
    ]
   ],
   [
    "limit",
    [
     [
      "`All pages` is not unlimited",
      "One run stops after 500 pages in total across every site, or after one hour, whichever comes first.",
      "Pick 2 or 5 when you want a run you can predict. Narrow the subject to spend those pages on the sites you care about."
     ],
     [
      "A scrape uses at most 300 starting URLs",
      "The cap holds however many the search finds.",
      "Narrow the subject so the best sites make the cut."
     ],
     [
      "One scrape runs at a time",
      "Stop the running one, or let it finish.",
      "Open the live panel to see what is already in flight."
     ],
     [
      "The setup cards expire after an hour",
      "An unanswered popup is dropped. Your next message starts the flow over.",
      "Answer both cards in one sitting."
     ],
     [
      "20 source searches and 20 starts every 5 minutes",
      "The window rolls forward on its own.",
      "Refine one query rather than firing off many."
     ]
    ]
   ],
   [
    "h2",
    "Paid and API-gated sources"
   ],
   [
    "p",
    "Some sites block scrapers on purpose. The only way in is their official API, which usually costs money. Vernais separates those out by name and asks you before touching them. Skip is the effective default: only an explicit `Include paid sources` opts in, so anything else starts a public-only run."
   ],
   [
    "list",
    [
     "**Blocked without an API** — X/Twitter, LinkedIn, Instagram, Facebook, TikTok, YouTube, the App Store, the Play Store, Glassdoor, SurveyMonkey.",
     "**Public and scrapable** — Reddit, Trustpilot, G2, Capterra, forums, blogs, news, and the company's own site.",
     "**Why skip works fine** — the sources that carry real review text are almost all on the public side."
    ]
   ],
   [
    "callout",
    "note",
    "When the search finds no paid sites, the card asks `Start scraping` or `Cancel` instead. Either way, you tap before anything runs."
   ],
   [
    "h2",
    "It never starts in the same turn it searched"
   ],
   [
    "p",
    "This is a deliberate gate, enforced by the server and not by the AI's manners. A start that fires in the same turn as the source search is refused outright. So a reply that says \"starting the scrape now\" has not started one. The scrape begins on the turn after you tap a choice — never before."
   ],
   [
    "callout",
    "tip",
    "If you are not sure whether something is running, look at the chip at the bottom right. No chip, no scrape."
   ],
   [
    "h2",
    "How long it takes"
   ],
   [
    "p",
    "Plan on tens of seconds per page. That is not a setting — it is what the work costs. Each page waits about 8 seconds for a Cloudflare challenge to clear, then a few more for the page to settle. A slow load gets up to 30 seconds before it gives up. Only then does one AI call read the text out of the page."
   ],
   [
    "thumb",
    [
     [
      "one page",
      "tens of seconds"
     ],
     [
      "a few sites at 2 pages each",
      "a few minutes"
     ],
     [
      "20 sites at 5 pages each",
      "tens of minutes"
     ],
     [
      "a High-intensity sweep at 10 pages",
      "longer still — watch the panel"
     ]
    ]
   ],
   [
    "callout",
    "note",
    "An early status showing 6 items is progress, not failure. Items land as pages finish, so the count climbs the whole way. A scrape that looks small at minute one is often large at minute ten."
   ],
   [
    "h2",
    "Watch it, and stop it"
   ],
   [
    "p",
    "A chip appears at the bottom right the moment a scrape starts, and the panel opens on its own. It refreshes about every 1.5 seconds while the run is live. You get the status, the page count, the item count, the scraper's own log lines as they happen, and the items themselves. The panel has a Stop button, and you can also say `stop the scrape` in chat."
   ],
   [
    "callout",
    "tip",
    "Stopping keeps everything collected so far. The partial data stays searchable — a stopped scrape is a short scrape, not a wasted one."
   ],
   [
    "callout",
    "accent",
    "Read the panel rather than asking \"status?\" in chat. The AI is told not to poll a run that takes minutes, so it may answer with something stale. The test: does the chip already show what you were about to ask?"
   ],
   [
    "h2",
    "Ask about what it collected"
   ],
   [
    "p",
    "Ask in the same chat. Vernais searches the scraped items by keyword across each item's title, text, and source URL, and returns the best matches with their site. This corpus is kept apart from your connected tools on purpose — a question about your Jira or Stripe data goes to your data, never to the scrape."
   ],
   [
    "try",
    "from the scraped data, what are people saying about print quality"
   ],
   [
    "pair",
    "Name the collection",
    "what do people think of our print quality",
    "from the scraped data, what do people say about print quality",
    "The first could be answered from your connected tools or from a fresh web search. The second points at the corpus the scrape saved, so it searches those items."
   ],
   [
    "p",
    "To browse without chatting, open the `Data` section and pick the `Scrapes` tab in the left rail. The badge shows how many items you have. Filter by target site, search the text, and click through to the original page."
   ],
   [
    "h2",
    "How scraped pages reach the knowledge graph"
   ],
   [
    "p",
    "This happens on its own — you do not run anything. Each scraped item becomes a signal in your workspace's graph, tagged with the integration name `web_scrape`. It flows through the same pipeline your synced tools use, so it joins the graph beside your Jira tickets and Stripe charges. The panel shows the handoff: `Mapping to KG…` then `Mapped to KG`."
   ],
   [
    "callout",
    "note",
    "Scraping the same page twice will not duplicate it. Each item is keyed on its URL and text, so an item already in the graph is skipped rather than added again. The items land in the workspace that started the scrape, and stay there."
   ],
   [
    "h2",
    "Develop your intuition"
   ],
   [
    "p",
    "These are starting points, not rules. When a scrape disappoints, the fix is usually in the request, not the settings. Ask yourself:"
   ],
   [
    "list",
    [
     "Did I name a subject, or a superlative? \"best shirts\" finds Best Buy. A brand plus a product plus an intent finds reviews.",
     "Did I need this saved at all, or did I want an answer this minute?",
     "Did I turn the toggle on, or did I type the word \"scrape\" and hope?",
     "Was the run actually short, or did I check the panel two minutes in?",
     "Are the sources I wanted on the paid list — and did I skip them without noticing?",
     "Am I asking the scraped corpus a question my connected tools already answer better?"
    ]
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "write-a-scrape-request",
      "Write a scrape request that finds good sources"
     ],
     [
      "how-vernais-knows-things",
      "How Vernais knows things"
     ],
     [
      "build-the-graph",
      "Build the graph"
     ],
     [
      "choose-your-answer",
      "Choose your answer"
     ]
    ]
   ]
  ]
 },
 "write-a-scrape-request": {
  "title": "Write a scrape request that finds good sources",
  "lede": "The words you choose decide which sites it finds. Name the subject, not the adjective.",
  "kind": "how-to",
  "read": "6 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "Your words never reach the search engine alone. Vernais hands them to a model first. That model writes several differently-angled searches around your subject, and those angles do most of the work. A vague subject produces vague angles. Vague angles bring back weak sources."
   ],
   [
    "h2",
    "Turn on the scraping toggle first"
   ],
   [
    "callout",
    "tip",
    "Open the `+` button in the chat box — its tooltip reads `Add files and tools` — and turn on `AI Web scraping` before you type your topic."
   ],
   [
    "p",
    "The toggle forces the scrape flow for that turn. You then get a fixed set of taps: how many pages per site, then how broad the search should be. Nothing crawls until you tap. Without the toggle your message can take an older path that asks an extra question."
   ],
   [
    "callout",
    "note",
    "If a flow asks you for a match keyword, you are on that older path. The keyword filters nothing now. Every page found gets opened and read either way."
   ],
   [
    "h2",
    "Why an adjective drags in junk"
   ],
   [
    "callout",
    "tip",
    "Lead with the thing, not with how you feel about the thing."
   ],
   [
    "p",
    "A search backend matches words, not meaning. Type `best running shoes` and `best` is a word it can match. It finds a store called Best Buy. It finds a dictionary page for the word best. None of that is about shoes."
   ],
   [
    "p",
    "Vernais defends against this, but only partly. Your raw words are searched too — they are one query among several. The merge takes the top result from every search, then every second result, and interleaves them, so no single search fills the list. Dictionary and definition sites are blocked outright. A model then drops pages that only share a word with your query."
   ],
   [
    "p",
    "That machinery cleans up after a weak request. It cannot rescue one. The angles are written from your words. If your words name no subject, every angle inherits the hole."
   ],
   [
    "h2",
    "Name a subject the web writes about"
   ],
   [
    "callout",
    "tip",
    "A good subject is a thing strangers already publish opinions about."
   ],
   [
    "cols",
    [
     [
      "A product",
      "A named thing people review. `hoka clifton 9`, not `shoes`."
     ],
     [
      "A company",
      "A business people rate or complain about. `jiffy shirts`, not `printing vendors`."
     ],
     [
      "A topic",
      "A subject with an opinion trail. `dtf printing durability`, not `quality`."
     ]
    ]
   ],
   [
    "p",
    "Build the request in two parts, and a third when it helps."
   ],
   [
    "list",
    [
     "**The subject** — the brand, product or topic under its real name.",
     "**What you want** — reviews, complaints, comparisons, ratings. This tells the model which angles to write, because it adapts to the subject's genre.",
     "**A place word** — `reddit` or `trustpilot` becomes part of the searches. It is a nudge toward that kind of page, not a filter."
    ]
   ],
   [
    "try",
    "jiffy shirts dtf printing reviews and complaints"
   ],
   [
    "callout",
    "accent",
    "If you want the shape of a whole market, stay broad on purpose. `crm software reviews` is a real subject: many people write about it, so many domains come back. The test: could a stranger write a page about your words? If yes, the web already did."
   ],
   [
    "h2",
    "Four requests, rewritten"
   ],
   [
    "pair",
    "The adjective trap",
    "best running shoes",
    "hoka clifton 9 running shoe reviews",
    "The first one hands the backend the word `best` to match, and it matches shops and dictionaries. The second names a shoe, so every angle the model writes is about that shoe."
   ],
   [
    "pair",
    "The bare word",
    "checkout",
    "shopify checkout abandonment complaints",
    "One ambiguous word gives the model nothing to angle on. The second names a platform, a moment and what you want to read, so the angles land on pages that discuss it."
   ],
   [
    "pair",
    "The company with no topic",
    "jiffy shirts",
    "jiffy shirts dtf printing reviews",
    "A company name alone pulls the company's own site to the top of every angle. Adding the product and the intent makes room for customers talking about it."
   ],
   [
    "pair",
    "The question",
    "why do people hate our onboarding?",
    "acme crm onboarding complaints reddit",
    "A scrape searches, it does not answer. A question gets turned into angles around its weakest words. Name the product and the kind of page you want instead."
   ],
   [
    "h2",
    "One site cannot take the whole list"
   ],
   [
    "callout",
    "tip",
    "Vernais keeps at most six starting URLs from any single domain."
   ],
   [
    "p",
    "The official site often ranks first on every angle you send. Left alone it would fill the whole list, and you would scrape a company's own marketing instead of what its customers said. The cap pushes it aside. Reddit, Trustpilot, G2, forums and news then have room."
   ],
   [
    "p",
    "You lose no depth to this. The crawler paginates inside each site it starts on. Six front doors into one site is plenty, and your pages-per-site setting decides how far it walks from each."
   ],
   [
    "h2",
    "What you cannot control"
   ],
   [
    "limit",
    [
     [
      "Six seed URLs per domain",
      "Per scrape, reset on the next run.",
      "Raise pages per site — the crawler walks deeper inside each site it entered."
     ],
     [
      "`All pages` stops at 50 pages per site",
      "Per site, per scrape. It is a cap, not endless pagination.",
      "Run a second scrape on a narrower subject."
     ],
     [
      "300 seed URLs per scrape",
      "Per scrape.",
      "Narrow the subject so the 300 are the right 300."
     ],
     [
      "20 source searches every 5 minutes",
      "Per workspace, sliding window.",
      "Reuse the sources from the search you already ran instead of starting over."
     ]
    ]
   ],
   [
    "callout",
    "note",
    "The source count moves between runs. A model does the final quality pass, and it does not repeat itself. Vernais guards both ends. If that model drops too much of a healthy pool, its verdict is thrown out and the ranked pool is kept. If too few survive, the list is topped back up from vetted candidates. Read the number as a rough size, not a figure to compare."
   ],
   [
    "h2",
    "Develop your intuition"
   ],
   [
    "p",
    "These are starting points, not rules. The fastest way to learn what a strong request looks like is to read the sources a weak one found. Then ask yourself:"
   ],
   [
    "list",
    [
     "Did I name a thing, or describe a feeling about it?",
     "Would a stranger know what to write about from my words alone?",
     "Do people publish opinions about this subject, or only my team?",
     "Did the sources come back from six different sites, or six pages of one site?",
     "Did I want the web at all, or a number from my own connected tools?"
    ]
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "scrape-the-web",
      "Scrape the web"
     ],
     [
      "choose-your-answer",
      "Choose your answer"
     ],
     [
      "direct-the-ai",
      "Direct the AI"
     ],
     [
      "common-question-mistakes",
      "Common question mistakes"
     ]
    ]
   ]
  ]
 },
 "create-an-initiative": {
  "title": "Turn an investigation into an initiative",
  "lede": "One click turns a finished investigation into tracked work. The evidence, the hypotheses and the success metric come with it — you type none of it.",
  "kind": "how-to",
  "read": "5 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "h2",
    "Make the initiative"
   ],
   [
    "p",
    "Every initiative starts as a question in chat. Ask a why question, wait for the answer, then promote it."
   ],
   [
    "try",
    "why are checkouts dropping since the v2.2.1 release?"
   ],
   [
    "steps",
    [
     [
      "Run the investigation",
      "Ask your question in chat. A run takes a few minutes. Wait for the cited answer to finish."
     ],
     [
      "Click `Generate initiative`",
      "The button sits in the action bar under the answer, alongside Copy."
     ],
     [
      "Read the toast",
      "It names the new initiative and the product it filed under. The app jumps to the Initiatives section."
     ],
     [
      "Open the top row",
      "The list is ordered by most recently touched, so your new initiative is at the top. The problem statement, the evidence, the hypotheses and the metric are already filled in."
     ]
    ]
   ],
   [
    "callout",
    "tip",
    "Promote an investigation you trust. Everything in the initiative is derived from that one answer, so a thin investigation makes a thin initiative."
   ],
   [
    "h2",
    "What carries over"
   ],
   [
    "p",
    "Nothing is typed by hand. The whole initiative is built from the investigation result at the moment you click."
   ],
   [
    "table",
    [
     "What lands",
     "Where it comes from",
     "What you do with it"
    ],
    [
     [
      "**Problem statement**",
      "Written from the findings: who, what, when, impact",
      "Read it in the Identify tab"
     ],
     [
      "**Signals**",
      "The real records the investigation cited, grouped into named clusters",
      "Click a cluster to page through the actual rows"
     ],
     [
      "**Hypotheses**",
      "The investigation's own competing explanations, leading one first",
      "Anchor the one that holds up"
     ],
     [
      "**Solutions**",
      "Candidate fixes built from the root cause and the hypotheses",
      "Make one current"
     ],
     [
      "**Tracking metric**",
      "The success metric the investigation derived, with its formula and its value",
      "Lock it as your baseline"
     ],
     [
      "**Report**",
      "Built the moment the initiative is created",
      "Read it or download the PDF"
     ]
    ]
   ],
   [
    "p",
    "The hypotheses are the investigation's own reasoning, rewritten for readability. Each confidence number is anchored to the verdict's measured confidence, then scaled by that hypothesis's evidence. A low number means the evidence is weak or split. It does not mean the hypothesis is wrong."
   ],
   [
    "callout",
    "note",
    "The product picker at the start of an investigation is a tag, not a filter. It does not narrow what the investigation reads. It decides which product the resulting initiative files under, and you can change that later from the row menu in the list."
   ],
   [
    "h2",
    "One investigation, one initiative"
   ],
   [
    "p",
    "Clicking the button twice never gives you two initiatives. Vernais checks the chat thread first."
   ],
   [
    "limit",
    [
     [
      "One initiative per investigation",
      "Click `Generate initiative` again and it either refreshes the existing initiative's evidence from the re-posted result, or tells you one already exists and takes you to it",
      "Delete the existing initiative in the list first if you want a genuinely fresh one"
     ]
    ]
   ],
   [
    "p",
    "A refresh rewrites the signals, the clusters and the correlation graph. It keeps your solutions, your hypotheses, the phase, the problem statement and the owner."
   ],
   [
    "h2",
    "Reporter and owner"
   ],
   [
    "p",
    "There are two people fields. One is fixed and one moves. There is no assignee."
   ],
   [
    "cols",
    [
     [
      "Reporter",
      "Whoever created the initiative. Stamped once at creation and never changes. Your authorship survives every handoff."
     ],
     [
      "Owner",
      "The person on the hook today. Starts as the reporter. Hand it to any teammate."
     ]
    ]
   ],
   [
    "p",
    "To hand it over, open the initiative and pick a new member on the `Owner · change` chip in the header, then confirm. The `Reporter` chip sits beside it and cannot be edited. The current owner, the reporter, or a platform admin can reassign. Nobody else can."
   ],
   [
    "callout",
    "note",
    "Editing needs a permission, not membership. `initiative.edit_own` is a baseline permission, so a new member has it, but your workspace owner can switch it off for a specific person. Without it you can read an initiative and not change it, and the buttons do not appear. See [[permissions-and-seats|Permissions and seats]]."
   ],
   [
    "h2",
    "The five phases"
   ],
   [
    "p",
    "The phases say where the team is working. Two of them advance on their own. You move the rest yourself from the row menu in the list."
   ],
   [
    "table",
    [
     "Phase",
     "The question it answers",
     "How it advances"
    ],
    [
     [
      "**Identify**",
      "What is the problem, and what evidence says so?",
      "Where every initiative starts"
     ],
     [
      "**Validate**",
      "Which explanation holds up?",
      "Anchor a hypothesis and it advances on its own"
     ],
     [
      "**Decide**",
      "Which fix are we doing?",
      "Make a solution current and it advances on its own"
     ],
     [
      "**Act**",
      "Who is building it, and how far along?",
      "Move it yourself: row menu, then `Advance to Act`"
     ],
     [
      "**Measure**",
      "Did the number actually move?",
      "Move it yourself, then lock the baseline"
     ]
    ]
   ],
   [
    "callout",
    "note",
    "The two automatic advances are guarded. Anchoring a hypothesis or making a solution current can only carry an initiative forward, so a late click or a retry cannot pull back a team that has already moved on. The row-menu move writes whatever phase you pick, so treat that one as a deliberate edit."
   ],
   [
    "callout",
    "note",
    "Reaching Measure is not a claim that you shipped. The outcome state stays `in progress` until you lock the metric, which starts tracking. Marking the work shipped or rolled back is a separate action in the Measure tab."
   ],
   [
    "h2",
    "Start without an investigation"
   ],
   [
    "p",
    "You can create an initiative from a title alone. Go to Initiatives, click `New initiative`, choose `Without AI`, then name it and pick type, impact and product."
   ],
   [
    "callout",
    "accent",
    "Do this when you already know the problem and have nothing to diagnose — a known bug, a committed roadmap item. The test: if you cannot say which records back the problem, run the investigation instead."
   ],
   [
    "limit",
    [
     [
      "A manual initiative has no tracking metric",
      "The metric is derived during an investigation and rides in on its result. Measure has nothing to lock and answers `no derivable metric to lock`",
      "Run the investigation and promote it, or track that outcome outside Vernais"
     ]
    ]
   ],
   [
    "p",
    "It starts with no clusters and no hypotheses for the same reason. There is no investigation behind it."
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "find-a-root-cause",
      "Find a root cause"
     ],
     [
      "work-out-the-cause",
      "Work out the cause"
     ],
     [
      "pick-and-ship-a-fix",
      "Pick and ship a fix"
     ],
     [
      "prove-it-worked",
      "Prove it worked"
     ]
    ]
   ]
  ]
 },
 "work-out-the-cause": {
  "title": "Work out what is really causing it",
  "lede": "Sort the evidence that matters from the noise, then weigh the explanations against each other. It is one decision, asked twice.",
  "kind": "how-to",
  "read": "7 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "One constraint shapes most of what follows: when Vernais answers from your connected data, every claim has to trace back to a record it can point at. It will not invent a cause. A question it cannot ground in your data returns nothing rather than a guess. Questions about the outside world, or about general knowledge, it answers like any good assistant — and tells you which world the answer came from."
   ],
   [
    "h2",
    "Two questions, one decision"
   ],
   [
    "p",
    "This page merges two jobs on purpose. Reviewing signals and weighing explanations are not two tabs to tour. They are one decision, asked twice."
   ],
   [
    "p",
    "Every piece of evidence raises two questions. Does this belong to my problem? And which explanation does it back? Get the first one wrong and the second one inherits the error."
   ],
   [
    "callout",
    "tip",
    "Settle belonging first. An explanation built on the wrong evidence is wrong however confident it looks."
   ],
   [
    "h2",
    "Read the two signal buckets"
   ],
   [
    "p",
    "Open your initiative and go to the `Identify` tab. Under `Signal clusters`, switch to `Post-initiative creation`. That is everything captured after the initiative existed: chat tags, meeting transcripts, tagged pages and uploaded files."
   ],
   [
    "p",
    "Each one lands in `Related signal clusters` or `Non-related signal clusters`. One AI pass decides. It judges two things in the same breath, so the two can never contradict each other."
   ],
   [
    "cols",
    [
     [
      "Related",
      "The signal concerns the same problem, feature, funnel, error, service or area."
     ],
     [
      "Unrelated",
      "A real signal, but about a different subject. It stays visible and does not feed the explanations."
     ],
     [
      "Solution",
      "It proposes a concrete fix or action aimed at this problem. A solution must also be related."
     ],
     [
      "Statement",
      "An observation, finding or complaint about this problem, with no action proposed."
     ],
     [
      "Noise",
      "Content-free chatter. A greeting, a thanks, an empty page behind a promising title."
     ]
    ]
   ],
   [
    "p",
    "A related signal carries a relation score from 0 to 10 and a written reason. An unrelated one scores 0. The `Solutions & tasks` and `Statements` toggles split the same signals by kind."
   ],
   [
    "callout",
    "note",
    "The verdict is cached against the signal's text and this initiative. The same message always lands in the same bucket. It will not flip between refreshes."
   ],
   [
    "limit",
    [
     [
      "A cluster's records table lists at most 40 signals",
      "The headline count, and the `Solutions & tasks` / `Statements` counts, are computed from the full list and stay exact",
      "Read the count, not the row tally — the table labels itself `capped at 40` when there are more"
     ]
    ]
   ],
   [
    "h2",
    "Judge relatedness against the problem, not the root cause"
   ],
   [
    "callout",
    "tip",
    "The root cause is one explanation, not the boundary of your problem."
   ],
   [
    "p",
    "This is the rule the AI follows. Follow it yourself when you disagree with the AI. A signal is judged against the initiative's problem, feature, funnel or area. It is not judged against the narrow cause the investigation landed on."
   ],
   [
    "p",
    "So a note that blames a different cause is still related. A note proposing a different fix for the same checkout failures is still related. A note about a different subject is unrelated, even when it proposes an action."
   ],
   [
    "pair",
    "The note you tag",
    "checkout is still broken",
    "checkout fails with promovalidationerror on the v2.2.1 build",
    "Vernais strips the initiative's own title out of your text before it scores it, so repeating the title adds nothing. The error, the build and the funnel are the words that get judged."
   ],
   [
    "h2",
    "Weigh the explanations"
   ],
   [
    "p",
    "Go to the `Validate` tab. It lists the competing explanations, highest confidence first. Each card shows a statement, a status, a confidence gauge and its evidence counts. They come from the investigation's own reasoning, rewritten for readability. Nothing is invented."
   ],
   [
    "table",
    [
     "Status",
     "What it means"
    ],
    [
     [
      "Leading",
      "The investigation's chosen root cause, or one it rated likely."
     ],
     [
      "Plausible",
      "A real alternative it rated possible."
     ],
     [
      "Provisional",
      "An AI draft from a new signal. It needs your anchor before it counts, and its confidence is held under 50."
     ],
     [
      "Ruled out",
      "The investigation found against it. Its confidence is pushed near the floor."
     ]
    ]
   ],
   [
    "p",
    "Open one. You get the proposed mechanism, the causal chain, and the evidence split into supporting and counter. Each related signal shows the explanation it maps to and its relation score. That mapping is your evidence trail: the record, what it backs, and which way it pulls."
   ],
   [
    "h2",
    "Read the confidence number correctly"
   ],
   [
    "p",
    "This is the most misread number in the product. It is not an independent opinion about that explanation."
   ],
   [
    "p",
    "Each percentage starts from the investigation's own measured confidence in its verdict. Alternatives are scaled down from there by their relative strength — their rating, and the balance of records the investigation cited for and against them. Evidence you capture later moves the number again."
   ],
   [
    "list",
    [
     "**The verdict sets the starting point.** A weakly grounded investigation cannot hand any explanation a strong opening number.",
     "**Later evidence adjusts it, within bounds.** Supporting records nudge it up; counter records push it down harder, per record. Only receipt-carrying, de-duplicated records count, so a repeated opinion cannot run the number upward.",
     "**A low number means weak or split evidence.** It does not mean the explanation is wrong."
    ]
   ],
   [
    "p",
    "Two hard caps sit on top. A ruled-out explanation is held near the floor, at roughly a third of the verdict. A provisional one is held at 49 until you anchor it. Nothing reads above 95."
   ],
   [
    "anti",
    [
     [
      "The low-number panic",
      "A card reads 30% and you drop it, but that number was scaled down from the verdict, not judged on its own.",
      "Open the card and count its supporting records instead."
     ],
     [
      "The root-cause trap",
      "You file a signal as unrelated because it names a different cause than the investigation did.",
      "Re-read it against the problem. If it is about the same funnel, it belongs."
     ],
     [
      "The mark-as-proof mistake",
      "Marking a signal as evidence feels like confirming a cause. It only keeps the signal in view.",
      "Anchor a hypothesis when you mean to commit to an explanation."
     ]
    ]
   ],
   [
    "callout",
    "accent",
    "If two explanations sit close together, the number will not break the tie for you. Open both and compare their counter-evidence. The test: can you name a record that would have to be wrong for this one to hold?"
   ],
   [
    "h2",
    "Disagree with it and move a signal"
   ],
   [
    "p",
    "You will find signals the AI filed as unrelated that you know matter. Move them."
   ],
   [
    "steps",
    [
     [
      "Find the signal",
      "At the bottom of the `Validate` list, open `Unrelated signals`. Each row shows its source and label. Open a row for the reason it landed there."
     ],
     [
      "Mark it as evidence",
      "Click `Mark as evidence`. It counts as related from then on, and it is routed into hypothesis scoring as it scores."
     ],
     [
      "Know that it sticks",
      "The button then reads `Evidence` and is disabled. This view has no un-mark, so mark a signal you mean to keep."
     ]
    ]
   ],
   [
    "callout",
    "note",
    "Marking does not create or run an explanation. You are flagging a signal to keep, not asserting a cause. The `Mark as evidence` and `Anchor hypothesis` buttons appear when you own or report the initiative, or hold the `initiative.edit_any` permission. Everyone else reads the same view without them."
   ],
   [
    "callout",
    "warn",
    "Deleting a signal is a different act, done from the cluster records table, and it cannot be undone. The signal drops out of the clusters and stops contributing to every explanation. Only the initiative's owner or reporter can do it."
   ],
   [
    "h2",
    "Commit to an explanation"
   ],
   [
    "p",
    "When one explanation holds up, open it and click `Anchor hypothesis`. The initiative advances to the Validate stage. You can anchor more than one, and click the button again to un-anchor."
   ],
   [
    "p",
    "Anchoring a provisional explanation is the human review it was waiting for. Stage only ever moves forward, so a late action, a retry or an un-anchor cannot pull a team backwards to an earlier phase."
   ],
   [
    "h2",
    "Develop your intuition"
   ],
   [
    "p",
    "These are starting points, not rules. When a bucket or a number looks wrong, ask yourself:"
   ],
   [
    "list",
    [
     "Am I judging this signal against my problem, or against the cause I already believe?",
     "Is this about a different subject, or about the same funnel with a different theory?",
     "Am I reading a low percentage as \"wrong\" when it means \"thin evidence\"?",
     "Do I want to keep this signal, or commit to what it implies? Those are different actions.",
     "Would deleting this signal change the numbers for a teammate who was counting on it?"
    ]
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "read-a-case-file",
      "Read a case file"
     ],
     [
      "confidence",
      "What confidence means"
     ],
     [
      "create-an-initiative",
      "Create an initiative"
     ],
     [
      "pick-and-ship-a-fix",
      "Pick and ship a fix"
     ]
    ]
   ]
  ]
 },
 "pick-and-ship-a-fix": {
  "title": "Pick a fix and ship it",
  "lede": "Choose the solution you believe in, turn it into tasks, and run them to merged — one decision, not two tabs.",
  "kind": "how-to",
  "read": "8 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "h2",
    "Pick the fix you believe in"
   ],
   [
    "callout",
    "tip",
    "Deciding and delivering are one move here — the solution you make current is the one Act builds."
   ],
   [
    "p",
    "Open the initiative and go to the `Decide` tab. Vernais drafts three to five candidate fixes, strongest first. Each one is written from the investigation's own root cause and hypotheses. It does not invent a fix from nothing."
   ],
   [
    "p",
    "Each drafted solution carries a link to the hypothesis it addresses. That link is stamped when the solution is written, not guessed afterwards. If the AI names a hypothesis that does not exist, the link is thrown out and falls back to the leading one. Open a solution and the `Hypothesis alignment` panel marks which explanation it is aimed at."
   ],
   [
    "steps",
    [
     [
      "Read the candidates",
      "Each card shows the fix and the detail behind it. Open one for the hypothesis alignment."
     ],
     [
      "Make current",
      "In the open solution, click `Make current` in the ACTIONS rail. The initiative moves to the Decide stage."
     ],
     [
      "Send it to Act",
      "The same rail now offers `Move to Act`. The fix is copied onto Act and you land on the Act tab. No task is created yet."
     ]
    ]
   ],
   [
    "callout",
    "warn",
    "Switching to a different current solution deletes the Act tasks built from the old one, along with the cached AI plan. The board starts clean for the new fix. Vernais confirms first, and only when there is work to lose — but the delete cannot be undone."
   ],
   [
    "h2",
    "Turn the decision into tasks"
   ],
   [
    "callout",
    "tip",
    "Nothing is created until you press the button — the AI proposes, you approve."
   ],
   [
    "p",
    "With no tasks yet, the Act tab shows a launcher and the fix you chose. Click `Plan this solution`. The AI reads the investigation's evidence — the root cause, the event mix per tool, the hypotheses, the signal clusters — plus your solution, and proposes a small set of typed tasks."
   ],
   [
    "steps",
    [
     [
      "Review each row",
      "Every proposed task has a type (`Tech` / `Non-tech` / `Design`), an editable title, the AI's reason, and an hours estimate."
     ],
     [
      "Edit it",
      "Change a title, switch a type, bin a row you don't want, or add your own with `Add task`."
     ],
     [
      "Create them",
      "Click `Create N tasks`. They are written at once and the board opens."
     ]
    ]
   ],
   [
    "list",
    [
     "**Plan the whole solution** — the wizard above. This is the normal path.",
     "**One signal, one task** — in Decide, open a solution and click `Add to Act` on an attached signal. Clicking twice returns the task you already made.",
     "**By hand** — `New task` or `New bug` in the Act header. A bug is created as a sub-bug; parent it under a task and it lives inside that ticket instead of on the board."
    ]
   ],
   [
    "callout",
    "note",
    "A technical task needs an approved repository first. Pick one in Settings → Codebase. Without it, creating any tech task fails with \"Choose a GitHub repository in Settings → Codebase before creating technical tasks.\" There is no fallback, by design — Act will never read its own server's code."
   ],
   [
    "h2",
    "The board follows your product's workflow"
   ],
   [
    "callout",
    "tip",
    "The columns on your board are yours — they come from the product this initiative belongs to."
   ],
   [
    "p",
    "Vernais looks up the initiative's product and uses that product's workflows. An initiative with no product falls back to the workspace's product. A workflow's states become the board columns. Its arrows are the only legal moves. Every product opens with this starter set."
   ],
   [
    "table",
    [
     "Workflow",
     "States",
     "Editable"
    ],
    [
     [
      "Engineering",
      "To Do → In Progress → In Review → Merged → Verifying → Done",
      "No — locked"
     ],
     [
      "Design",
      "To Do → In Progress → In Review → Approved → Done",
      "Yes"
     ],
     [
      "Content",
      "To Do → In Progress → Done",
      "Yes"
     ],
     [
      "Bug triage",
      "Triage → Investigating → Fixing → Verifying → Closed",
      "Yes"
     ],
     [
      "Custom workflow",
      "Intake → Review or Fast-track → Done",
      "Yes"
     ]
    ]
   ],
   [
    "p",
    "A `Tech` task lands on the Engineering board, `Design` on Design, `Non-tech` on Content. Edit the unlocked workflows, or add your own, in Settings → Workflows — see [[set-up-a-product|Set up a product]]. Every Act board for that product changes with them."
   ],
   [
    "callout",
    "note",
    "Engineering is the exception. It carries a `Locked` badge and cannot be edited or swapped. The git and Sentry machinery in the next two sections is wired to its exact state names, so a rename would strand your tickets. A custom workflow tagged `tech` is allowed but never governs engineering tasks. On the Engineering board, `In Review`, `Merged` and `Verifying` are also locked to dragging — they advance from git."
   ],
   [
    "h2",
    "Plan the dates before you assign"
   ],
   [
    "callout",
    "tip",
    "Set hours and blockers first — every date the engine gives you is computed from those two, plus who owns the task."
   ],
   [
    "p",
    "Pressing `Create N tasks` opens the Plan view, not the board. Plan is a grid, one row per task, with five columns: Task, Flow, Hours, Blocked by, Assignee. Only top-level tasks appear — sub-bugs stay out. The `Compute schedule` button sits at the top right. The total estimate sits under the grid."
   ],
   [
    "steps",
    [
     [
      "Set the hours",
      "Type into the Hours cell. It saves when you click away. This is the only number the engine sizes a task from."
     ],
     [
      "Mark what blocks what",
      "Open the `+ block` picker and name the tasks that must finish first. Each one becomes a chip you can remove."
     ],
     [
      "Pick owners",
      "The Assignee column opens a people picker. An owner is optional here. It still changes the dates."
     ],
     [
      "Press Compute schedule",
      "The engine writes a start and an end date onto every task. It returns one state for the whole initiative."
     ]
    ]
   ],
   [
    "p",
    "No AI runs here. The engine is a plain calculation. The same hours, blockers, owners and calendar give the same dates every time. Re-run it as often as you like. The dates move only when an input moves."
   ],
   [
    "cols",
    [
     [
      "Hours",
      "Laid out across working time only: 09:00 to 17:00, Monday to Friday. Eight hours fills one day."
     ],
     [
      "Blocked by",
      "A task cannot start before its last blocker ends. One blocker or ten, the latest end wins."
     ],
     [
      "Assignee",
      "One person's tasks run back to back. Nobody is scheduled on two tasks at once."
     ],
     [
      "Time off",
      "Out-of-office days and holidays push the remaining hours forward, into the next working day."
     ]
    ]
   ],
   [
    "h3",
    "Read the hours basis"
   ],
   [
    "table",
    [
     "Marker",
     "Where the number came from"
    ],
    [
     [
      "`you`",
      "You typed it. The engine takes it as given. Typing over the estimate flips the marker, including from the ticket."
     ],
     [
      "`n=0`",
      "Nobody typed it. Act guessed from the task type."
     ]
    ]
   ],
   [
    "p",
    "The guess is arithmetic, not learning. A tech task starts at 8 hours, design at 6, other work at 4. If the investigation behind the initiative touched two or more integrations, every estimate starts 50% higher. The `n` counts the similar past tasks used. It is always 0 — nothing in Act learns from past tasks yet. Hover the marker and it tells you: “Estimate — no similar past tasks yet”."
   ],
   [
    "callout",
    "accent",
    "Compute before you assign anyone. You get the shape of the plan while the hours are still cheap to change. The counter-case: every unassigned task shares one queue. The engine runs them back to back, as if one person did all of them. That makes the end date pessimistic. The test: count the rows that still say Unassigned. More than one, and treat the date as a ceiling — not a date to promise."
   ],
   [
    "h3",
    "Read the rollup"
   ],
   [
    "table",
    [
     "State",
     "What the engine found"
    ],
    [
     [
      "`on_track`",
      "Neither of the states below."
     ],
     [
      "`at_risk`",
      "The planned span runs longer than the timebox. The timebox is 14 working days by default."
     ],
     [
      "`red`",
      "The last task finishes after the target date. You also get the overrun in days and the critical chain — the sequence that broke the date. With no target date set, a plan can never go red."
     ]
    ]
   ],
   [
    "limit",
    [
     [
      "Only out-of-office time moves dates",
      "The engine reads calendar events marked out of office, plus holidays. A normal meeting does not push anyone's tasks.",
      "Mark the time out of office on the calendar, then compute again."
     ],
     [
      "No calendar, no time off",
      "If the calendar is empty or cannot be read, the plan still computes. It skips weekends and nothing else.",
      "Add the out-of-office days first, or read the dates as best-case."
     ],
     [
      "The queue is per initiative",
      "One person's tasks are laid out back to back within this initiative only. Work they own elsewhere does not push these dates.",
      "Check the people picker's earliest-start hint — it does look across the whole workspace. [[track-your-own-work|My tasks]] shows a person's full queue."
     ],
     [
      "No control returns you to Plan",
      "The view switcher offers Board, List and Table only.",
      "Edit hours, blockers and owners on the ticket instead. Every save recomputes the schedule."
     ]
    ]
   ],
   [
    "callout",
    "note",
    "A task's first computed start is kept as its floor. Re-assigning it later will not slide it earlier than that date. Its hours still move the end date."
   ],
   [
    "h2",
    "Assign it, and read the fit score"
   ],
   [
    "callout",
    "tip",
    "The fit score reads profiles, not people — treat it as a hint you can overrule."
   ],
   [
    "p",
    "Open a task and use the `Assignee` dropdown in the Details rail. Each teammate shows a bar, an `N/10` score and a one-line reason, best fit first."
   ],
   [
    "p",
    "An AI judge compares that person's own written profile — role, title and bio — against this task's title and description, and scores it 0 to 10. Each verdict is cached on that exact pairing, so the same profile and task give the same score every time. A teammate with no title or bio gets a plain role-fit score on the same scale instead, and so does everyone when the task carries no real text. A note above the list tells you which basis was used."
   ],
   [
    "callout",
    "accent",
    "A 4/10 is not a rejection. It means adjacent — a PM or founder on an engineering task, say: real product context, not the core skill. A thin profile is scored around the middle rather than at zero, so a low number is a claim about the task match, not about the person. The test: if the reason line says something you know is wrong about them, ignore the number and assign them anyway."
   ],
   [
    "h2",
    "Ship the code from the ticket"
   ],
   [
    "callout",
    "tip",
    "Do the git work in the Development panel — that panel is what drives the locked columns."
   ],
   [
    "steps",
    [
     [
      "Create branch",
      "Click `Create branch`. Pick the repository, edit the name (it pre-fills `feat/act-xxxxx-<slug>`), pick the base. The branch is created on GitHub and linked to the task. If it already exists, it is linked instead of erroring. The task leaves To Do."
     ],
     [
      "Let the panel pull",
      "Open the ticket and it pulls the branch's real commits, pull requests and CI builds once. `Refresh` forces it again. A failed GitHub call keeps the data you already had rather than wiping it."
     ],
     [
      "Merge",
      "Click `Merge → main`. Vernais prefers a pull request: it merges an open one, or opens one first and merges that. A direct branch merge is the fallback. The merge SHA is stamped on the task and it advances to Verifying."
     ]
    ]
   ],
   [
    "p",
    "Put the task's short id — `act-4f9a2` — in the branch name, the PR title or a commit message. That string is how a later production error gets matched back to your change with confidence instead of a guess."
   ],
   [
    "callout",
    "note",
    "What GitHub has to be for any of this to be real: connected, with push access to the repository. Without it, `Create branch` records a demo branch locally and tells you so, and `Merge` refuses outright. A demo branch has no real commits, pull requests or builds. Creating a new branch also clears the old branch's commits, PRs, builds and merged state, so you never read stale data."
   ],
   [
    "limit",
    [
     [
      "GitHub actions are throttled per person",
      "Repository list 30 a minute · create or link a branch 20 a minute · merge 15 a minute · refresh 15 every 30 seconds",
      "Rapid clicking returns an error. Wait a moment and retry — the panel already pulls once when you open the ticket, so you rarely need Refresh."
     ]
    ]
   ],
   [
    "h2",
    "Merged is not done"
   ],
   [
    "p",
    "On the Engineering flow, a merge moves the task to Verifying, not Done. A watch window opens — 24 hours by default. While it runs, Vernais reads the Sentry errors already ingested into this workspace and checks whether any belong to your change. Stay clean for the whole window and the task marks itself Done. A strong match files a sub-bug under the task and bounces the task back into active work. Nothing can close while a child bug is open."
   ],
   [
    "p",
    "Errors are judged against the real deploy time, not the moment you clicked: the matching Sentry release's date if there is one, otherwise the merge. That is why an error that already existed before your deploy is not blamed on you, and why backfilled data still matches."
   ],
   [
    "p",
    "This gate exists only on the Engineering flow, and only when Sentry is connected and synced into this workspace. Design, Content and custom manual boards have no gate, no watch window and no auto-filed bug."
   ],
   [
    "h2",
    "Ship the initiative"
   ],
   [
    "p",
    "When every ticket is closed and no bug is open, `Ship it` in the Act header turns on. It moves the initiative to the Measure phase. If anything is still open, the server refuses and tells you how many tasks and bugs remain. Act also hands off to Measure on its own once the last surviving task closes. Reaching Measure is not a claim that you shipped — see [[prove-it-worked|Prove it worked]] for locking a baseline and taking readings."
   ],
   [
    "callout",
    "note",
    "Changing anything in Act needs permission to manage product work, which the workspace owner grants per person. Without it the board is read-only: some controls are hidden, and the rest return an error when you click them. Choosing the repository in Settings → Codebase is a separate permission again. See [[permissions-and-seats|Permissions and seats]]."
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "work-out-the-cause",
      "Work out the cause"
     ],
     [
      "set-up-a-product",
      "Set up a product"
     ],
     [
      "prove-it-worked",
      "Prove it worked"
     ],
     [
      "permissions-and-seats",
      "Permissions and seats"
     ]
    ]
   ]
  ]
 },
 "prove-it-worked": {
  "title": "Prove the fix worked",
  "lede": "Lock the number you set out to move, then watch it. And let the merged code prove itself in production before anyone calls it done.",
  "kind": "how-to",
  "read": "9 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "Two things prove a fix. A metric that moves, and production that stays quiet. Vernais handles both. It derives a success metric while it investigates, and you lock that number as your baseline. Separately, a merged engineering task waits in a watch window while Vernais checks new production errors against it."
   ],
   [
    "h2",
    "What has to be in place"
   ],
   [
    "callout",
    "tip",
    "The tracking metric only exists if an investigation created it."
   ],
   [
    "list",
    [
     "**An investigation** — the metric is derived from the investigation's own findings. It rides onto the initiative when you press `Generate initiative`.",
     "**The Measure tab** — Initiative → Measure. The metric sits there as a candidate until you lock it.",
     "**The Measure permission** — locking, readings and outcomes all need `launch.take_reading`. It is an elevated permission, off by default, and the workspace owner turns it on per person. The owner always holds it. See [[permissions-and-seats|Permissions and seats]].",
     "**Sentry in this workspace** — only for regression detection. The metric works without it."
    ]
   ],
   [
    "limit",
    [
     [
      "An initiative you created by hand has no metric to lock",
      "The metric is only derived during an investigation; nothing derives one later",
      "Run the investigation in chat, then use Generate initiative on the answer"
     ],
     [
      "Some investigations derive no metric at all",
      "Measure reads `No tracking metric yet` when the findings had no clean event funnel to ground one",
      "Connect and sync an analytics tool, then run the investigation again — see [[connect-a-tool|Connect a tool]]"
     ]
    ]
   ],
   [
    "h2",
    "Read the math before you lock it"
   ],
   [
    "callout",
    "tip",
    "Read the receipts first — a locked baseline is the number you will argue about for weeks."
   ],
   [
    "p",
    "Vernais derives the metric after the investigation ships its answer, not while it reasons. It reads the frozen findings, then asks one question: which real events measure this problem? The AI picks from a closed menu. The menu holds only event values Vernais actually found in your data. It cannot name an event you do not have."
   ],
   [
    "p",
    "The counts are not the AI's work either. Vernais sums the real events and writes down the filter it used. Same investigation, same metric, every time — the result is cached against the question, the graph and the diagnosed root cause."
   ],
   [
    "p",
    "The math card on the Measure tab shows all of it:"
   ],
   [
    "list",
    [
     "**The formula** — the metric written out, such as `checkout_failed / (checkout_failed + conversion)`.",
     "**Numerator and denominator** — the count on each side, the exact events summed into it, and a receipt you can open to see the filter recipe behind that number.",
     "**Why this metric** — the reasoning for picking it over the alternatives.",
     "**Chips** — how well the data supports it (`Suitable`, `Suggestive` or `Not measurable`), the sample size `N`, the source tools and the window it was counted over."
    ]
   ],
   [
    "callout",
    "note",
    "An investigation can derive a set: a north-star metric plus supporting ones, and sometimes an external one. The header tells you how many. Locking locks the whole set together."
   ],
   [
    "callout",
    "note",
    "The metric is best-effort. If Vernais cannot ground one, the investigation still ships its answer — you just get no Measure card."
   ],
   [
    "h2",
    "Lock the baseline"
   ],
   [
    "callout",
    "tip",
    "Locking freezes the value the investigation already computed. Nothing is recounted."
   ],
   [
    "steps",
    [
     [
      "Open Measure",
      "Initiative → Measure. The header reads `Tracking metrics · derived at investigation` and the metric carries a `Candidate` chip."
     ],
     [
      "Check the math card",
      "Read the formula, both counts and their receipts. If it measures the wrong funnel, do not lock it."
     ],
     [
      "Press Lock as baseline",
      "The bar spells out what will be frozen, including the north-star value."
     ],
     [
      "Watch the state change",
      "The initiative's lifecycle moves from in progress to tracking. The title becomes `Outcome graphs`."
     ]
    ]
   ],
   [
    "p",
    "What gets frozen: the value and how it displays, the numerator and denominator counts, the window, and the time it was derived. Vernais never re-reads the answer's prose and never recounts to build it. That is why the before number cannot drift under you."
   ],
   [
    "callout",
    "accent",
    "Locking before the fix ships is fine — the baseline is the investigation's number, not today's. But do not lock a metric you cannot explain and hope it works out. Unlock clears every reading you have taken. The test: can you say in one sentence what would make this number move?"
   ],
   [
    "callout",
    "note",
    "Unlock clears the baseline and all readings and returns the initiative to in progress. The derived metric definition stays, so you can lock again when you are ready."
   ],
   [
    "h2",
    "Take a reading and read the trend"
   ],
   [
    "callout",
    "tip",
    "Every reading replays the baseline's exact recipe, so the two numbers are genuinely comparable."
   ],
   [
    "p",
    "Press `Update the baseline`. Vernais re-runs the metric's stored recipe over a recent window. Each side of the formula carries that recipe: the tool, the field and the values to count. A separate process replays it with plain database queries. No AI runs. No model rewrites the definition. Same inputs, same number."
   ],
   [
    "callout",
    "note",
    "The button says `Update the baseline`, but it does not move the baseline. It adds a reading to the trend and leaves the frozen starting number alone."
   ],
   [
    "p",
    "The reading joins the growth series. The outcome graph draws baseline to current and tags the metric `improving` or `regressing`. Hover any point to see that reading's value, the metric name and the formula behind it."
   ],
   [
    "callout",
    "note",
    "Readings de-duplicate by the hour. Press the button twice in one hour and the second reading replaces the first, so a retry cannot corrupt the chart."
   ],
   [
    "h2",
    "Record the outcome"
   ],
   [
    "callout",
    "tip",
    "The outcome is a portfolio label. Measurement carries on either way."
   ],
   [
    "p",
    "Measure → Resolution. Three chips:"
   ],
   [
    "table",
    [
     "Chip",
     "What it records",
     "What else happens"
    ],
    [
     [
      "Shipped",
      "the fix went out",
      "the initiative's remaining calendar blocks are cleared; task history stays"
     ],
     [
      "Rolled back",
      "you pulled it back",
      "the same calendar clean-up"
     ],
     [
      "Tracking",
      "the default after locking",
      "nothing else"
     ]
    ]
   ],
   [
    "callout",
    "note",
    "Reaching the Measure phase is not a claim that you shipped. The lifecycle stays in progress until you lock, then tracking, until you pick an outcome. Portfolio views read that lifecycle, not the phase."
   ],
   [
    "limit",
    [
     [
      "There is no Pause button in Measure",
      "The Resolution row offers three chips: Shipped, Rolled back and Tracking",
      "Set it back to Tracking to keep watching, or unlock the baseline to stop"
     ]
    ]
   ],
   [
    "h2",
    "The Verifying gate: what soak means"
   ],
   [
    "callout",
    "tip",
    "Merging is not done. A merged engineering task waits in Verifying while Vernais watches production."
   ],
   [
    "p",
    "Press the merge button on the task's Development panel — it reads `Merge → main`, or whatever base branch the branch targets. The branch merges on GitHub and the task advances to Verifying. That opens a soak window: 24 hours by default, with a live countdown and a progress bar on the ticket."
   ],
   [
    "p",
    "The window is measured from the real deploy, not from your click. Vernais anchors it to the matching Sentry release's release date. With no release it uses the merge time. With neither it uses the moment the gate opened. That is why an error that existed before your deploy is not blamed on you, and why imported error data still lines up."
   ],
   [
    "list",
    [
     "**Clean and elapsed** — no attributed error, CI not failing, no open child bug. The task marks itself Done. You do not come back and click anything.",
     "**Scan Sentry now** — the ▾ menu beside the master button runs the check on demand. A background clock runs the same scan every few minutes anyway.",
     "**Mark clear → Done** — sign it off yourself. It still refuses while a child bug is open.",
     "**Report a bug** — records a QA failure, files a sub-bug and bounces the task back to In Progress."
    ]
   ],
   [
    "limit",
    [
     [
      "The gate only exists on the engineering flow",
      "A design, non-tech or custom board with no verifying state gets no gate, no soak and no auto-bug",
      "Do the code work on an engineering task, or verify it by hand"
     ],
     [
      "Merging can succeed without opening the gate",
      "If the task's workflow has no Verifying state, you are told the gate will not open automatically",
      "Add a state with the verifying role to that product's workflow"
     ]
    ]
   ],
   [
    "h2",
    "How an error gets pinned to your task"
   ],
   [
    "callout",
    "tip",
    "Put the task id, like `act-4f9a2`, in your branch name, PR title and commit messages."
   ],
   [
    "p",
    "Vernais reads the Sentry issues already ingested into this workspace and scores each one against your change. Every signal it finds adds weight."
   ],
   [
    "table",
    [
     "Signal",
     "What it proves",
     "Weight"
    ],
    [
     [
      "**Your task id in the error text**",
      "your reference is literally there",
      "0.50"
     ],
     [
      "**One of your commit SHAs**",
      "the exact code that changed",
      "0.45"
     ],
     [
      "**The release matches your version**",
      "the deploy this task shipped",
      "0.35"
     ],
     [
      "**Your version named in the text**",
      "the error names the deploy",
      "0.30"
     ],
     [
      "**First seen inside the window**",
      "it appeared right after the change",
      "0.20"
     ],
     [
      "**Same service**",
      "the same subsystem — this ranks, it does not prove",
      "0.15"
     ],
     [
      "**Unhandled, or high volume**",
      "real users hit it, and not once",
      "0.10 / 0.05"
     ]
    ]
   ],
   [
    "p",
    "Score 0.60 and up files a bug on its own — but only when a strong anchor is present: your task id, a commit, the release or your version. Severity and timing alone never file. Score 0.35 and up appears as a card for you to judge. Score 0.15 and up shows as possibly related."
   ],
   [
    "p",
    "Each matched-error card carries the error title, the culprit code path, and the event, user and occurrence counts. A pill reads the score and the tier. A `why:` line names the exact signals that scored. Links open the issue in Sentry, or the underlying records in your data."
   ],
   [
    "p",
    "A red `File as bug` button sits on the review cards. A card whose bug already exists reads `Bug filed` instead."
   ],
   [
    "p",
    "Read the tie before you trust a card. **Commit-confirmed** means one of your commits is named in the error. **Time-correlated** means it only turned up in your window. That is a correlation, not proof."
   ],
   [
    "limit",
    [
     [
      "At most 3 bugs auto-file per scan",
      "The rest of the strong matches drop into the review list, so an error storm cannot bury your board",
      "Close the filed bugs; when the task re-enters Verifying the next scan files the next batch"
     ],
     [
      "A release with no linked commits caps at medium",
      "No code diff exists, so timing-only evidence is never auto-filed",
      "Read the card's why line and file it by hand if it is real"
     ],
     [
      "Resolved, ignored and muted issues are skipped",
      "A person already judged them, so they never appear as cards at all",
      "Re-open the issue in Sentry if it comes back"
     ],
     [
      "Errors that started before the deploy are excluded",
      "Unless the text names your task id, commit, version or release, which overrides the time rule",
      "Check the why line on any card you doubt"
     ]
    ]
   ],
   [
    "h2",
    "When a regression is caught"
   ],
   [
    "p",
    "Nothing to click. A sub-bug appears under the task and the board card turns red."
   ],
   [
    "steps",
    [
     [
      "The bug is filed",
      "It is a full engineering task, inheriting the parent's assignee, pre-filled with the Sentry evidence: culprit, event and user counts, the attribution signals and the Sentry link. It is pulled into In Progress."
     ],
     [
      "The parent bounces",
      "It leaves Verifying. Its rollup line reads `Regression — fix bug act-xxxxx, then it re-verifies automatically`, and a system comment names the bug."
     ],
     [
      "You fix the child and close it",
      "A parent can never be closed while a child bug is open. Every path is blocked, including the skip override."
     ],
     [
      "The parent re-verifies",
      "Closing the last child returns the parent to Verifying with a fresh window. It never jumps straight to Done."
     ]
    ]
   ],
   [
    "callout",
    "note",
    "Vernais recognises the same logical error by its title and code path, and records that fingerprint on the task once a bug is filed. The same issue then reads `Bug filed` instead of filing a duplicate — including after the parent re-enters the gate."
   ],
   [
    "h2",
    "What Sentry needs"
   ],
   [
    "callout",
    "tip",
    "The gate reads Sentry data already inside this workspace, not Sentry's API."
   ],
   [
    "list",
    [
     "**Connected** — Sentry is connected as a tool. See [[connect-a-tool|Connect a tool]].",
     "**Synced into this workspace** — the gate reads ingested Sentry issues from this workspace's own graph. Build the graph here so the data lands here. See [[build-the-graph|Build the graph]].",
     "**GitHub, for commit-confirmed matches** — the commit check reads the task's synced commits. Without a refresh on the Development panel, attribution falls back to release, version, service and timing.",
     "**No Sentry rows** — the panel says `Sentry not connected` and nothing is ever auto-filed. It does not guess."
    ]
   ],
   [
    "callout",
    "accent",
    "With no Sentry in this workspace the gate is not useless — CI still reports and you can sign off by hand. But do not read a quiet soak as evidence. The window will elapse and close the task whether or not anything was watching it. The test: does the panel show a countdown, or does it say Sentry not connected?"
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "pick-and-ship-a-fix",
      "Pick and ship a fix"
     ],
     [
      "work-out-the-cause",
      "Work out the cause"
     ],
     [
      "check-where-a-number-came-from",
      "Check where a number came from"
     ],
     [
      "permissions-and-seats",
      "Permissions and seats"
     ]
    ]
   ]
  ]
 },
 "watch-what-you-shipped": {
  "title": "Watch what you shipped",
  "lede": "One screen for every metric you locked — which shipped fixes are moving their number, and which are quietly going the wrong way.",
  "kind": "how-to",
  "read": "5 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "Launches is the portfolio view of everything you measured. An initiative's Measure tab watches one fix. This page puts every locked metric on one screen. It answers the question no single initiative can: is the stuff we shipped working? Metrics that got worse sort to the top, so the trouble finds you first."
   ],
   [
    "h2",
    "What has to be on this page"
   ],
   [
    "callout",
    "tip",
    "Nothing reaches Launches on its own — an investigation derives the metric, and a person locks it."
   ],
   [
    "list",
    [
     "**An investigation** — the metric is derived from an investigation's findings. It rides onto the initiative you generate from that answer.",
     "**A lock** — the metric stays a candidate until someone locks it as a baseline. The math card and the lock live on the initiative's Measure tab. See [[prove-it-worked|Prove the fix worked]].",
     "**A reading** — a locked metric with no reading yet draws one flat point and reads `awaiting reading`. It still counts as tracked.",
     "**The permission** — `launch.take_reading` is elevated and off by default. Without it you see every card and every number. Both buttons are gone."
    ]
   ],
   [
    "limit",
    [
     [
      "An initiative you typed in by hand never appears here",
      "Only an investigation derives a tracking metric, and nothing derives one later",
      "Run the investigation in chat, then press Generate initiative on the answer"
     ],
     [
      "Archived initiatives are skipped",
      "The page reads the live initiative list and drops anything archived, tracked or not",
      "Un-archive it if you still want to watch its metric"
     ]
    ]
   ],
   [
    "h2",
    "Tracked and candidate"
   ],
   [
    "callout",
    "tip",
    "Tracked means locked — that is the whole difference."
   ],
   [
    "cols",
    [
     [
      "**Tracked**",
      "The metric is locked. It carries a frozen baseline and a growth series, so it can draw a green or red outcome graph. This is the only tier the header counts and the rail breakdowns count. A locked metric with no reading yet still sits here, tagged `awaiting reading`."
     ],
     [
      "**Candidate**",
      "An investigation derived the metric, but nobody locked it. It has one point and no baseline, so there is no trend to draw. It waits in the `Ready to track` strip under the grid, with a `Lock & track` button. It exists so the page is not blank on day one."
     ]
    ]
   ],
   [
    "h2",
    "Read a card"
   ],
   [
    "callout",
    "tip",
    "Every number on a card was computed on the server, not rebuilt in your browser."
   ],
   [
    "table",
    [
     "Part of the card",
     "What it tells you",
     "Where the number comes from"
    ],
    [
     [
      "**Metric name**",
      "the number this launch is judged on",
      "the frozen metric definition, derived during the investigation"
     ],
     [
      "**Initiative name**",
      "the fix behind the metric",
      "the initiative — click the card to open its Measure tab"
     ],
     [
      "**Delta**",
      "the move from baseline to latest reading",
      "the two end values of the series, compared"
     ],
     [
      "**Spark chart**",
      "the baseline, then every reading in order",
      "the frozen baseline plus each reading taken — hover a point for its value"
     ],
     [
      "**baseline → current**",
      "the start and the latest value, as text",
      "the server's stored display strings for those two points"
     ],
     [
      "**The tag**",
      "`improving`, `regressing`, `awaiting reading` or `candidate`",
      "the metric's own direction, checked against the baseline"
     ],
     [
      "**Status chip**",
      "`Tracking`, `Shipped`, `Rolled back` or `Paused`",
      "the outcome set on the Measure tab — this page shows it, it cannot set it"
     ],
     [
      "**Readings and window**",
      "how many readings exist, and the window the metric counts over",
      "the locked measure"
     ]
    ]
   ],
   [
    "p",
    "Units follow the metric type. A rate or percentage moves in percentage points, like `−12.0pp`. A count or ratio moves in relative percent, like `+25.0%`. A baseline of zero has no meaningful percent, so the card shows the absolute move instead. Direction decides which way is good. Most metrics carry their own; a count with none set is read as lower is better."
   ],
   [
    "limit",
    [
     [
      "A metric sitting exactly on its baseline is tagged regressing",
      "The check asks whether the number beat the baseline, and equal does not beat it",
      "Read the delta — a flat metric shows `+0.0pp`, which is not a real drop"
     ]
    ]
   ],
   [
    "h2",
    "Narrow it by owner, impact or product"
   ],
   [
    "cols",
    [
     [
      "**By owner**",
      "Who owns the initiative behind each tracked metric. Avatars resolve to the person's current one at read time, so a stale face never sticks. Use it to ask whether one person's launches are all drifting."
     ],
     [
      "**By impact**",
      "High, Medium or Low, taken from the initiative. Use it to check whether the work you called high-impact actually paid off. That is the honest test of a roadmap."
     ],
     [
      "**By product**",
      "The initiative's product. Use it when one product is the story and the rest is noise. See [[set-up-a-product|Set up a product]]."
     ],
     [
      "**What the counts mean**",
      "Every number in the rail counts tracked metrics only. Candidates are never in them. The filters still narrow the candidate strip, so a rail count of 3 can sit above 3 cards plus a candidate."
     ],
     [
      "**Where the lanes live**",
      "The header switches All, Improving and Regressing. `Awaiting reading` and `Ready to track` appear in the rail only, and only once at least one exists."
     ]
    ]
   ],
   [
    "h2",
    "Lock a candidate, then take a reading"
   ],
   [
    "callout",
    "tip",
    "Read the math on the Measure tab before you lock — Launches never shows you the formula."
   ],
   [
    "steps",
    [
     [
      "Find the candidate",
      "Scroll to the `Ready to track` strip, or pick `Ready to track` in the rail. The strip hides while an outcome filter is on."
     ],
     [
      "Open the math first",
      "Click the card. It deep-links to that initiative's Measure tab, where the formula, both counts and their receipts live."
     ],
     [
      "Press Lock & track",
      "This freezes the value the investigation already computed as the baseline. Nothing is recounted. The card moves up into the tracked grid and reads `awaiting reading`."
     ],
     [
      "Press Take a reading",
      "The metric's stored recipe replays over the last 14 days using plain database queries. No AI runs. The new point joins the series and the graph turns green or red."
     ]
    ]
   ],
   [
    "callout",
    "accent",
    "Locking from Launches is one click, and that is the risk — the button sits on the card, the formula does not. A baseline is the number you will argue about for weeks, so a wrong one is worse than none at all. Lock from here only when you already read the math. The test: can you name the events on both sides of the formula? If not, open the Measure tab first."
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "prove-it-worked",
      "Prove the fix worked"
     ],
     [
      "pick-and-ship-a-fix",
      "Pick a fix and ship it"
     ],
     [
      "create-an-initiative",
      "Turn an investigation into an initiative"
     ],
     [
      "permissions-and-seats",
      "Permissions and seats"
     ],
     [
      "set-up-a-product",
      "Set up a product"
     ]
    ]
   ]
  ]
 },
 "share-a-report": {
  "title": "Share what you found",
  "lede": "Every initiative writes its own report. Open it, refresh it, and hand your team a PDF.",
  "kind": "how-to",
  "read": "5 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "h2",
    "Open a report"
   ],
   [
    "callout",
    "tip",
    "Every initiative already has a report — you never create one by hand."
   ],
   [
    "p",
    "Reports are born with the initiative. The moment an initiative is created, Vernais builds its report — whether it came out of an investigation or you filled it in yourself. There is one report per initiative, and no button anywhere that makes a report on its own. A brand-new workspace has an empty Reports section until the first initiative exists."
   ],
   [
    "steps",
    [
     [
      "Open Reports",
      "The table lists one row per live initiative: Report, Confidence, Owner, Generated. Archived initiatives are left out."
     ],
     [
      "Find the one you want",
      "Type in `Search reports…`. It matches the name, the `IN-` code, the category and the owner's name. The chips above filter by category, and each chip carries its own count."
     ],
     [
      "Click the row",
      "The document reader opens. It is a read-only brief, not the investigation workspace — you read it, you do not work in it."
     ]
    ]
   ],
   [
    "p",
    "The `Generated` column sometimes reads `On open`. That is not a fault. It means no report has been stored yet, so Vernais builds it the first time you open it. That first open takes a little longer."
   ],
   [
    "p",
    "The confidence number in the table is colour-coded. At 70 or above it reads as ready. Below 50 it reads as low. [[confidence|What confidence means]] explains how that number is set."
   ],
   [
    "h2",
    "What the report contains"
   ],
   [
    "callout",
    "tip",
    "A report is two halves: the frozen investigation, and the live initiative."
   ],
   [
    "p",
    "The investigation half is frozen at the moment the initiative was born. The live half is rebuilt from the initiative as it stands today. Stitched together, they run in a fixed order:"
   ],
   [
    "list",
    [
     "**Executive summary** — a short opening the AI writes over the finished report.",
     "**The verdict** — the answer the investigation reached, and its confidence.",
     "**Problem statement** — who is hit, what happens, when, and how much it matters.",
     "**KPIs and the North-star metric** — the number the fix has to move, with its formula and its receipts.",
     "**Measure trend** — the baseline against every reading you have taken since.",
     "**Timeline, causal and evidence analysis** — the investigation's own working, with its citations.",
     "**Hypotheses** — the competing explanations, leading one first.",
     "**Solutions** — the candidate fixes, and which one you made current.",
     "**Signal clusters and source mix** — the real records behind the problem, and which tools they came from.",
     "**Attached files** — the evidence you or your team added by hand.",
     "**Ruled out, caveats and actions** — what the evidence could not support, and what to do next.",
     "**Coverage and appendix** — the sources it read, and how."
    ]
   ],
   [
    "p",
    "A section only appears when the initiative has that data. An initiative you created yourself, without an investigation, has no clusters, no hypotheses and no tracking metric — so its report is much thinner. That is the shape of the evidence, not a bug."
   ],
   [
    "callout",
    "note",
    "The executive summary is the only prose in the report the AI writes, and it works under a hard rule: it can only arrange facts already in the document. It never adds a number, a name or a cause of its own. It is also best-effort. If the model is unreachable, the report renders with every other section and no summary. Open a report seconds after creating it and the summary may be missing, then appear a moment later — the deterministic build lands first, the summary follows in the background."
   ],
   [
    "h2",
    "Update it with the latest state"
   ],
   [
    "callout",
    "tip",
    "Updating folds in what has changed since — it never rewrites the original diagnosis."
   ],
   [
    "p",
    "Click the refresh button on a row, `Update from latest` in the row's menu, or `Update report` in the open report's header. Vernais rebuilds the live half from the current initiative: solutions, hypotheses, signal clusters, evidence, measure readings, files. It reuses the frozen investigation half untouched, and re-runs the executive summary over the result."
   ],
   [
    "p",
    "The version number bumps and an `UPDATED` badge flashes for a few seconds. Only a person clicking Update bumps that version. A report sitting at `v1` with no refresh date means nobody has updated it since the initiative was created — that is the signal, not a fault."
   ],
   [
    "callout",
    "accent",
    "Refreshing a report that has not changed costs you a version bump and a fresh AI summary for nothing. The test: has a hypothesis, a solution, a file or a reading changed since the date in `Generated`? If not, send what you have."
   ],
   [
    "h2",
    "Download the PDF"
   ],
   [
    "callout",
    "tip",
    "The PDF is rendered fresh on every download, so it always matches the report on screen."
   ],
   [
    "p",
    "Click `Download` on a row, or `Download PDF` in the open report's header. A toast reads `Rendering the PDF…`, then `PDF downloaded`. The file saves as your initiative's code plus `-report.pdf` — for example `IN-14-report.pdf`. Each download is also logged in [[keep-files|Storage]] as a metadata record, so the workspace has a trace of what went out."
   ],
   [
    "limit",
    [
     [
      "The PDF re-renders on every download",
      "Nothing is cached — each click builds the file again on the server",
      "Download once, then share that file rather than sending people back to the button"
     ],
     [
      "A render can fail with `pdf render failed`",
      "The PDF needs a headless browser running alongside Vernais, and it gives up after about two minutes",
      "Read and share the report in the browser, and ask whoever runs your install to check the report renderer"
     ],
     [
      "`Update report` needs the `reports.update` permission",
      "Without it the refresh button does not render at all",
      "Ask your workspace owner to grant it, or ask a teammate who has it to refresh the report first"
     ]
    ]
   ],
   [
    "h2",
    "Who can do what"
   ],
   [
    "callout",
    "tip",
    "Reading and downloading come with the Reports section itself; only updating is gated separately."
   ],
   [
    "table",
    [
     "Action",
     "Who can do it",
     "Where"
    ],
    [
     [
      "Open a report",
      "Anyone who can see Reports — on by default",
      "Reports, then click the row"
     ],
     [
      "Download the PDF",
      "Anyone who can see Reports — on by default",
      "`Download` on the row, or `Download PDF` in the header"
     ],
     [
      "Update report",
      "Needs the `reports.update` permission",
      "The refresh button on the row, or `Update report` in the header"
     ]
    ]
   ],
   [
    "p",
    "There are no roles behind this. Your workspace owner grants each person an explicit set of permissions. Seeing Reports at all is a basic one — on for a new member, though the owner can switch it off, which hides the section entirely. `reports.update` is an elevated one, off unless someone turns it on. If a button is missing for you, that is the grant talking, not an error. See [[permissions-and-seats|Permissions and seats]]."
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "create-an-initiative",
      "Turn an investigation into an initiative"
     ],
     [
      "read-a-case-file",
      "Read a case file"
     ],
     [
      "prove-it-worked",
      "Prove the fix worked"
     ],
     [
      "permissions-and-seats",
      "Permissions and seats"
     ]
    ]
   ]
  ]
 },
 "track-your-own-work": {
  "title": "Find the work assigned to you",
  "lede": "Every task assigned to you sits in one queue, and your inbox holds what happened while you were away. Your status dot quietly decides which of it reaches you.",
  "kind": "how-to",
  "read": "6 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "h2",
    "Open your queue in My tasks"
   ],
   [
    "p",
    "Click `My tasks` in the sidebar. It gathers every Act task assigned to you across every initiative in the workspace, in one place. You do not have to open each initiative to find your work."
   ],
   [
    "callout",
    "tip",
    "My tasks reads your queue. You create and assign tasks on an initiative's `Act` board."
   ],
   [
    "p",
    "It matches tasks to you by your user id or your email address, so a task assigned to either still finds you. Two kinds of task never show up here: ones marked cancelled, and ones whose initiative was deleted. A deleted initiative leaves nowhere to open the task, so it is left out rather than shown as a dead link."
   ],
   [
    "p",
    "The page reloads itself when you come back to the browser tab. Assign yourself something on an Act board, switch back, and it is there. The header keeps a running count — how many tasks, across how many initiatives."
   ],
   [
    "h2",
    "Work the queue the way you think"
   ],
   [
    "p",
    "Three views sit at the top of the page. They show the same tasks."
   ],
   [
    "table",
    [
     "View",
     "What you get",
     "Reach for it when"
    ],
    [
     [
      "Board",
      "Kanban columns with a count per column",
      "You want to see shape and flow"
     ],
     [
      "List",
      "Grouped rows with a done-count per group",
      "You are checking off a batch"
     ],
     [
      "Table",
      "A dense grid: ID, Task, Initiative, Type, Priority, Stage, Est, Due",
      "You are scanning dates across many tasks"
     ]
    ]
   ],
   [
    "p",
    "The `Group` menu re-columns the board by Stage, Initiative, Type or Priority. Grouping by Initiative gives each one its own coloured column, labelled with its code and name. Act runs seven real states, and the board folds them into four readable columns — `merged`, `verifying` and `approved` all sit under `In Review`. The card keeps showing its true status, so a card reading `Verifying` in the In Review column is correct, not a glitch."
   ],
   [
    "p",
    "The filter bar narrows what you see: `Initiative`, `Type`, `Priority` and `Status` each open a menu, and `Status` carries the useful cut — `Open bugs`. Once anything is on, a `Clear` button appears to reset the lot. The search box matches a task's title, its human id, or its task ref. The left rail lists every initiative you have work in, each with its own count."
   ],
   [
    "callout",
    "accent",
    "Start on the Board — but if you are hunting a date across forty tasks, columns hide what you came for. Switch to Table. The test: are you reading flow, or reading a column of values?"
   ],
   [
    "h2",
    "What lands in your inbox"
   ],
   [
    "p",
    "`Inbox` in the sidebar is the durable list of things that happened to you. It carries an unread badge and keeps items until you archive or delete them."
   ],
   [
    "callout",
    "tip",
    "The inbox is a record. The pop-ups are a separate live layer, and your status governs those, not this."
   ],
   [
    "p",
    "Real things that arrive here today:"
   ],
   [
    "list",
    [
     "**Meeting invitations** — the meeting card with its time and guest list, plus a `Join now` button once the call is live. You answer Yes, No or Maybe from the Calendar, not from here",
     "**RSVPs** — someone answered an event you organise",
     "**Out-of-office declines** — an invite that clashed with your out-of-office was declined for you, and you are told so you can accept anyway",
     "**Meeting is ready**, **has started**, and a nudge when the scheduled time is up",
     "**Proposed times** from a guest, a heads-up when a time changes, and word if your own proposal was not taken",
     "**Meeting captured** — the recording and transcript were written up after the call ended",
     "**@mentions** from live chat, with a reply box you can type straight into"
    ]
   ],
   [
    "h3",
    "Clear it down to zero"
   ],
   [
    "p",
    "Opening an item marks it read and drops the badge. Each row has quick buttons for Archive and Delete, and the detail header adds `Mark unread` and `Copy link`. On a row you can swipe left to archive and right to delete. Archived items live in the `Archived` view, where you can restore them. There is a `Mark all read` button when you want the badge gone in one go."
   ],
   [
    "callout",
    "warn",
    "Delete removes an inbox item for good. Archive is the reversible one — it keeps the item and you can restore it later."
   ],
   [
    "h2",
    "Your status decides what reaches you"
   ],
   [
    "p",
    "This is the part people miss. Click your avatar at the bottom of the sidebar and pick a status. That choice overrides every notification toggle in Settings — it is checked first, and it wins."
   ],
   [
    "table",
    [
     "Status",
     "What still reaches you"
    ],
    [
     [
      "Online",
      "Every type you left switched on"
     ],
     [
      "Away",
      "@mentions and direct messages only — channel messages go quiet"
     ],
     [
      "Do Not Disturb",
      "Nothing at all"
     ],
     [
      "In a call",
      "Urgent alerts only, and no chat alert counts as urgent — so this is silent too"
     ],
     [
      "Invisible",
      "Every type you left switched on. You only appear offline to other people"
     ]
    ]
   ],
   [
    "anti",
    [
     [
      "The silent afternoon",
      "You set Do Not Disturb to focus, and every pop-up, chime and desktop alert stops — including a teammate's direct message.",
      "Set your status back to Online, or use Away to keep mentions and DMs coming through."
     ]
    ]
   ],
   [
    "callout",
    "note",
    "Do Not Disturb silences the live layer only. Items keep arriving in your inbox and the unread badge keeps counting. Nothing is lost while you are quiet — you are not interrupted until you look."
   ],
   [
    "callout",
    "accent",
    "Away is the better default for heads-down work, because a direct message still gets through. Reach for Do Not Disturb when you can afford to answer nobody for an hour. The test: if one person could not reach you for the next hour, would that be a problem?"
   ],
   [
    "h2",
    "Change what you're alerted about"
   ],
   [
    "steps",
    [
     [
      "Open Settings, then Notifications",
      "You'll see three cards: Delivery, Notify me about, and a card that lists what each status does."
     ],
     [
      "Set your delivery channels",
      "Sound plays a soft chime and is on by default. Desktop notifications are off by default; switching them on asks your browser for permission. If you have blocked notifications for the site, the toggle is disabled and says so."
     ],
     [
      "Pick your types",
      "`@mentions & replies` and `Direct & group messages` are on. `All channel messages` is off, because it is noisy in a busy workspace."
     ],
     [
      "Read the status card last",
      "It spells out the policy for each status. That policy sits above every toggle on this page."
     ]
    ]
   ],
   [
    "p",
    "One detail worth knowing: a desktop notification only fires when the tab is in the background. If you are looking at Vernais, you get the in-app toast instead of a system pop-up."
   ],
   [
    "limit",
    [
     [
      "Five alert types never fire yet",
      "Meetings & calls, Investigation finished, Web scrape finished, Integration syncs and Weekly digest are on the settings page, but nothing sends them today. The live layer only carries live-chat mentions, DMs and channel messages.",
      "Watch the inbox badge, the bell in the Calendar header, or open the section itself."
     ],
     [
      "Nothing alerts you when a task is assigned to you",
      "There is no pop-up and no inbox item for an assignment.",
      "Check My tasks, which reloads when you return to the tab, or the My tasks card on the Dashboard."
     ],
     [
      "Six inbox type filters stay empty",
      "Signals, Decisions, Act tasks, Launches, Integrations and Digests have no source behind them yet.",
      "Filter by Meetings, Mentions, or Unread."
     ],
     [
      "The inbox list stops at the 80 most recent",
      "The unread badge counts every unread item, so the number can run ahead of what the list shows.",
      "Archive or delete what you have dealt with — the list refills from what is left underneath."
     ],
     [
      "Notification settings live in this browser",
      "They are stored on the device, not on your account, so a new laptop starts from the defaults.",
      "Set them again on each browser you sign in from."
     ]
    ]
   ],
   [
    "h2",
    "See it all from the Dashboard"
   ],
   [
    "p",
    "If you would rather start your morning in one place, the Dashboard carries a `My tasks` card and an `Inbox` card side by side. My tasks shows up to six open tasks, sorted active-first, then by priority, then by due date. Inbox shows up to eight notifications with unread dots. Each card links through to the full section."
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "pick-and-ship-a-fix",
      "Pick and ship a fix"
     ],
     [
      "plan-your-week",
      "Plan your week"
     ],
     [
      "talk-to-your-team",
      "Talk to your team"
     ],
     [
      "permissions-and-seats",
      "Permissions and seats"
     ]
    ]
   ]
  ]
 },
 "write-things-down": {
  "title": "Write things down where the AI can read them",
  "lede": "Pages is a full document editor. What you write there stays a document — until you tag it into an initiative, and it becomes evidence the AI can cite.",
  "kind": "how-to",
  "read": "7 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "Most of what a PM knows never reaches the knowledge graph. It lives in a spec, a retro, a customer call summary. Vernais cannot cite what it cannot read. This page shows you how to write in Pages so that your own thinking can become a record the AI points at."
   ],
   [
    "h2",
    "Start from a template, not a blank page"
   ],
   [
    "callout",
    "tip",
    "Pick the template that matches the job, then delete what you don't need."
   ],
   [
    "p",
    "Pages ships five starting points: `Blank page`, `Product spec (PRD)`, `Meeting notes`, `Retrospective`, and `Project tracker`. Each one seeds real blocks, not placeholder text. The PRD arrives with `Problem`, `Goals & non-goals`, `Success metrics`, `Requirements` and `Open questions` headings. The Project tracker arrives with a working database in board view, already wired to Task, Status, Owner and Due columns."
   ],
   [
    "steps",
    [
     [
      "Open the tree",
      "Go to Pages. The left rail lists your folders and pages."
     ],
     [
      "Add a page",
      "Click `+` in the rail header. Pick `New folder`, or one of the five templates under `Start from a template`."
     ],
     [
      "Write",
      "The page opens pre-filled and ready. Edits save themselves about a third of a second after you stop typing. The header shows `Saving…` then `Saved`."
     ]
    ]
   ],
   [
    "callout",
    "note",
    "Pages is single-editor. If a teammate saves a newer version while your save is still in flight, yours is refused and your editor reloads to theirs. Your unsaved text is lost. This is not live co-editing — one person at a time on a page."
   ],
   [
    "h2",
    "Write with blocks"
   ],
   [
    "callout",
    "tip",
    "Type `/` and name what you want. That is the whole editor."
   ],
   [
    "p",
    "A page is a stack of blocks. Each block has a type — paragraph, heading, to-do, quote, callout, code, image, database. Any block can turn into any other type. That is why an imported Word file becomes editable content instead of a dead attachment."
   ],
   [
    "p",
    "The `/` menu carries the full set:"
   ],
   [
    "list",
    [
     "**Writing** — `Text`, `Heading 1`-`3`, `Bulleted list`, `Numbered list`, `To-do`, `Toggle list`, `Quote`, `Callout`, `Code`",
     "**Structure** — `Sub-page`, `Table` (a database), `Simple grid`, `Table of contents`, `Divider`",
     "**Media and math** — `Equation`, `Image`, `Bookmark`",
     "**Vernais blocks** — `Initiative`, `Product`, `Initiative dashboard`, `Storage file`, `Send page to initiative`"
    ]
   ],
   [
    "p",
    "If you already type Markdown, keep typing it. At the start of a block these become the block instantly:"
   ],
   [
    "list",
    [
     "**Headings** — `# `, `## `, `### `",
     "**Lists** — `- `, `* `, `+ `, or `1. `",
     "**To-do** — `[] ` for an empty box, `[x] ` for a ticked one",
     "**Quote and code** — `> ` and ``` ",
     "**Selection** — `Cmd/Ctrl+B` bold, `+I` italic, `+E` inline code. `Tab` and `Shift+Tab` nest a list."
    ]
   ],
   [
    "p",
    "For a long doc, drop in a `Table of contents` block. It lists every Heading 1-3 on the page, indents by level, and updates itself as you write."
   ],
   [
    "h2",
    "Track work in a database, not a grid"
   ],
   [
    "callout",
    "tip",
    "If you want status, owners or filters, reach for `Table` — never `Simple grid`."
   ],
   [
    "p",
    "Two blocks share the word table, and people pick wrong. Here is the split:"
   ],
   [
    "table",
    [
     "Block",
     "What it is",
     "Pick it when"
    ],
    [
     [
      "`Simple grid`",
      "Rows and columns of plain text. No types, no filters.",
      "You want a small static table inside a doc."
     ],
     [
      "`Table`",
      "A real database. Typed columns, four views, filters, sorts, formulas.",
      "You want to track anything that has a state or an owner."
     ]
    ]
   ],
   [
    "p",
    "A database gives each column a type, and the type decides how the cell behaves. There are 14: `Text`, `Number`, `Select`, `Status`, `Multi-select`, `Date`, `Person`, `Checkbox`, `URL`, `Email`, `Phone`, `Formula`, `Created time`, `Last edited`. Select and Status show colored chips. Person shows real teammate avatars. Formula, Created time and Last edited compute themselves and cannot be typed into."
   ],
   [
    "p",
    "The same records render four ways — `Table`, `Board`, `Gallery`, `List`. Switch with the chips at the top of the block. Switching a view never changes your data. From a column header you can `Filter`, `Sort`, `Group`, `Calculate`, `Freeze up to column`, or `Hide`. Filters and sorts save with the page, so the view you left is the view you return to."
   ],
   [
    "callout",
    "accent",
    "Outgrew a Simple grid? Click `Convert to database` under it. That upgrade runs one way only — a database never converts back. The test: if you will ever want to filter it, start with the database."
   ],
   [
    "h2",
    "Bring an existing document in"
   ],
   [
    "callout",
    "tip",
    "Import when the source of truth already exists somewhere else."
   ],
   [
    "p",
    "Page toolbar → `⋯` → `Import document`. Pages accepts `.pdf`, `.docx`, `.pptx`, `.xlsx`, `.csv`, `.html`, `.epub`, `.md`, `.txt` and more. The file is converted to Markdown and appended as native, editable blocks under a heading named after the file. Headings and tables survive the trip. The file is also registered in Storage."
   ],
   [
    "callout",
    "note",
    "Import appends to the bottom of the page — it never replaces. Import the same file twice and you get two copies."
   ],
   [
    "h2",
    "Add math, and argue in the margin"
   ],
   [
    "p",
    "For anything with a formula, use `/` → `Equation` and type LaTeX. It renders as typeset math with a live preview. Press `Escape` or `Cmd+Enter` to commit, and click the rendered block to edit it again. A broken formula shows in red instead of breaking the page."
   ],
   [
    "code",
    "latex",
    "\\text{conversion} = \\frac{\\text{purchases}}{\\text{checkout starts}}"
   ],
   [
    "p",
    "For discussion, open `⋯` → `Comments`. A right panel shows the thread with the unresolved count. You can @mention teammates, resolve threads, and delete your own. The same panel lists `Linked from` — every other page that references this one through a sub-page block or a page mention."
   ],
   [
    "h2",
    "Send a page into an initiative"
   ],
   [
    "callout",
    "tip",
    "Tagging a page is how your writing stops being a doc and starts being evidence."
   ],
   [
    "p",
    "One constraint shapes this. When Vernais answers from your connected data, every claim has to trace back to a record it can point at. It will not invent a cause. A question it cannot ground in your data returns nothing rather than a guess. Questions about the outside world, or about general knowledge, it answers like any good assistant — and tells you which world the answer came from. Your page is not one of those records — until you tag it. Then it is."
   ],
   [
    "steps",
    [
     [
      "Open the picker",
      "Page toolbar → `⋯` → `Tag to initiative`. Or type `/` → `Send page to initiative`."
     ],
     [
      "Choose",
      "Search and tick one or more initiatives, then hit `Send to N initiatives`."
     ],
     [
      "Read the receipt",
      "The page saves first, then goes to each initiative. A toast tells you how many landed, and whether any classification will retry."
     ]
    ]
   ],
   [
    "p",
    "The whole page goes, not the part you selected. Each initiative treats it as a captured signal: the AI reads it, judges whether it is actually relevant to that initiative's problem, and routes it into correlations, hypotheses and Decide — the same path a tagged live-chat message takes. An irrelevant page gets filed as unrelated rather than forced into the story."
   ],
   [
    "pair",
    "Ask about what you tagged",
    "why are checkouts dropping?",
    "we tagged the checkout retro to this initiative — what did it add?",
    "The first question re-runs a whole investigation over the graph, which takes a few minutes. The second asks what one piece of evidence contributed, which is what you actually wanted to know after tagging."
   ],
   [
    "callout",
    "accent",
    "Do not tag a page that only holds your opinion. Evidence is a page carrying things the AI cannot get elsewhere — a customer's exact words, a decision and its reason, a number you measured by hand. The test: if a teammate asked 'how do you know that?', would this page answer them?"
   ],
   [
    "try",
    "what signals are attached to this initiative, and where did each one come from?"
   ],
   [
    "h2",
    "Watch an initiative's numbers from a page"
   ],
   [
    "callout",
    "tip",
    "The pinned `Initiatives` folder holds live dashboards, not documents you wrote."
   ],
   [
    "p",
    "At the bottom of the Pages rail sits a folder Vernais owns. Click `+` on it and pick an initiative, and a page appears showing that initiative's live dashboard: confidence, key metrics, the problem statement, signals by integration, outcome breakdown, themes and the primary hypothesis. You can also drop the same thing into any page with `/` → `Initiative dashboard`."
   ],
   [
    "p",
    "Here is the part that matters. These pages fetch aggregated counts only — never raw records. An initiative backed by millions of signals still renders, because the page is only ever asking 'how many', not 'show me each one'. So the numbers are read-only. They re-fetch each time you open them."
   ],
   [
    "callout",
    "accent",
    "Want the actual records behind a count, not the count? Go to the Data section instead — that is where rows live. The dashboard page tells you the shape; Data tells you the contents."
   ],
   [
    "callout",
    "note",
    "The pinned `Initiatives` and `Transcript` folders cannot be deleted — the server refuses — and the rail will not let you drag them. If a `Transcript` date folder looks empty, that is expected — each transcript is restricted to that meeting's attendees."
   ],
   [
    "h2",
    "Know the edges"
   ],
   [
    "limit",
    [
     [
      "5,000 blocks on one page",
      "A hard cap on the block array, applied on save.",
      "Break the doc up with `Sub-page` blocks."
     ],
     [
      "2,000 rows and 40 columns per database block",
      "Per inline database, enforced on save.",
      "Split into separate database blocks, or track it in the tool that owns it."
     ],
     [
      "8 initiatives per page tag",
      "Extra picks are dropped from that request.",
      "Tag again for the rest."
     ],
     [
      "Page AI reads about 24,000 characters",
      "Longer docs are cut, and the AI is told so with a `[Document truncated for this request]` marker.",
      "Summarize section by section with block-level `Ask AI` instead of the whole page."
     ],
     [
      "1,000 comments per page",
      "The comment list stops there.",
      "Resolve the settled threads, or move the debate to a fresh page."
     ]
    ]
   ],
   [
    "p",
    "Two page states catch people out. `Lock page` makes a page read-only for everyone including you — editing, AI and import all stop until you unlock it, and the server enforces it. And on a public page, anyone in your workspace can edit the text, but only the creator can change visibility, lock, verify or delete it."
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "tag-evidence",
      "Tag evidence into an initiative"
     ],
     [
      "create-an-initiative",
      "Create an initiative"
     ],
     [
      "attach-files",
      "Attach files to an initiative"
     ],
     [
      "keep-files",
      "Keep files in Storage"
     ]
    ]
   ]
  ]
 },
 "talk-to-your-team": {
  "title": "Talk to your team without losing the thread",
  "lede": "Channels, DMs, and group chats. Anything said in them can go straight into an initiative as evidence, in one keystroke.",
  "kind": "how-to",
  "read": "6 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "Live chat sits inside your workspace. The workspace is the server: every channel, DM, and group lives in it, and everyone you can message is a member of it. Switch workspaces and you get a separate chat with separate people."
   ],
   [
    "h2",
    "Pick the room that fits"
   ],
   [
    "callout",
    "tip",
    "Match the room to the audience: a channel for the team, a DM for one person, a group for a few."
   ],
   [
    "p",
    "Every workspace starts with a `#general` channel. Channels sit in categories down the left rail."
   ],
   [
    "table",
    [
     "Room",
     "Who can read it",
     "How it starts"
    ],
    [
     [
      "**Public channel**",
      "Everyone in the workspace",
      "An admin creates it"
     ],
     [
      "**Private channel**",
      "Only the people listed on it",
      "An admin creates it and names the members"
     ],
     [
      "**DM**",
      "You and one teammate",
      "New conversation, then pick one person"
     ],
     [
      "**Group DM**",
      "You and two or more teammates",
      "New conversation, then pick two or more"
     ]
    ]
   ],
   [
    "p",
    "Opening a DM with the same person twice reuses the one you already have. You never end up with two."
   ],
   [
    "limit",
    [
     [
      "Creating a channel is admin-only",
      "renaming and deleting are restricted the same way",
      "ask an admin, or start a group DM for a small set of people"
     ],
     [
      "A group needs two other people",
      "picking one person opens a DM instead",
      "add the third person later from the details rail"
     ],
     [
      "Everyone must be a workspace member",
      "people outside it are not in the picker, and a request naming one is refused",
      "invite them to the workspace first"
     ]
    ]
   ],
   [
    "callout",
    "accent",
    "A private channel and a group DM overlap. Ask for a private channel when the group is durable and wants a topic and pins. Start a group when it is a few people and one thread. Test: will this conversation outlive the week?"
   ],
   [
    "h2",
    "Forward a message"
   ],
   [
    "p",
    "Forwarding moves a message to the people who need it, and builds the room on the way."
   ],
   [
    "steps",
    [
     [
      "Hover the message",
      "A small toolbar appears. Click the forward icon."
     ],
     [
      "Tick the destinations",
      "Pick any mix of people and channels. The button counts your picks and reads `Forward (N) → group` once you tick two people."
     ],
     [
      "Send it",
      "Each ticked channel gets a copy. One person opens a DM. Two or more creates a brand-new group, seeded with that message."
     ]
    ]
   ],
   [
    "h2",
    "React, reply, and tidy up"
   ],
   [
    "callout",
    "tip",
    "React when you have nothing to add. It closes the loop without a new message."
   ],
   [
    "list",
    [
     "**React** — hover a message and pick an emoji. Reactions stack with a count, hovering shows who reacted, and clicking your own removes it.",
     "**Emoji** — type `:` plus two letters for inline autocomplete, or open the picker for categories, search, and skin tones. The picker stays open so you can add several.",
     "**GIFs** — the GIF tab searches and posts a GIF as its own message.",
     "**Stickers** — built-in emoji-glyph stickers, no setup needed.",
     "**Reply** — quotes the message you answer, so the thread stays readable.",
     "**Edit** — you can edit your own messages only. Everyone sees the new text live.",
     "**Delete** — you can delete your own. An admin can delete anyone's.",
     "**Pin** — you can pin your own messages, and an admin can pin any. Pins open from the conversation header and everyone in the room can read them."
    ]
   ],
   [
    "callout",
    "note",
    "The GIF tab needs a Tenor or Giphy key in the server's environment, so whoever runs your deployment sets it. Without one the tab comes back empty with a note. Everything else in live chat works without any key."
   ],
   [
    "h2",
    "Get someone's attention"
   ],
   [
    "callout",
    "tip",
    "Mention the person who has to act. Everything else is a badge they read later."
   ],
   [
    "p",
    "Type `@` and pick a teammate, or use `@everyone` or `@here`. Type `#` to link a channel."
   ],
   [
    "list",
    [
     "**A mention** sends that person an inbox notification. It carries your name, the channel, and a snippet of what you wrote.",
     "**@everyone and @here** both notify every person in the conversation. `@here` is not the narrower one it looks like, so the cost scales with the room either way.",
     "**Unread badges** count new messages per conversation. Opening it marks it read.",
     "**Mention badges** count only the messages that named you, so they survive a busy channel.",
     "**Presence** shows you as online, away, in a call, on Do Not Disturb, or invisible. Your status also gates your own notifications: on Do Not Disturb, none reach you.",
     "**Typing** shows under the message list while someone writes. It broadcasts at most once every three seconds.",
     "**The member list** opens from the conversation header, with avatars and presence grouped by status."
    ]
   ],
   [
    "h2",
    "Find things and share files"
   ],
   [
    "p",
    "The search box in the conversation header finds messages in that channel or DM. It searches the room you are in, not the whole workspace."
   ],
   [
    "p",
    "The paperclip attaches files. They stage as chips before you send, and everything shared in a room is also listed in the details rail. Paste a URL and it unfurls into a preview card."
   ],
   [
    "limit",
    [
     [
      "25 MB per file",
      "the default cap on each upload, and a bigger one is rejected on send",
      "link to the file in Drive or Notion and paste the URL"
     ],
     [
      "60 link previews per person",
      "counted over any rolling minute, not a clock reset",
      "paste the rest a moment later, the message still posts"
     ]
    ]
   ],
   [
    "h2",
    "Send a message into an initiative"
   ],
   [
    "callout",
    "tip",
    "Tag the message that carries the claim, not the one that agrees with it."
   ],
   [
    "p",
    "A teammate drops the exact detail your initiative needs. Capture it where it lands instead of retyping it later."
   ],
   [
    "steps",
    [
     [
      "Open the picker",
      "Type `/` at the very start of a message and choose `Capture as a signal`. The `Capture as signal` button in the composer toolbar does the same thing."
     ],
     [
      "Pick the initiatives",
      "Search by name and click one or more. They stage as removable chips above the input."
     ],
     [
      "Write the message and press Enter",
      "It posts to the channel or DM as normal, and goes to each initiative you tagged."
     ],
     [
      "Check the initiative",
      "Open the Initiatives section. Your message shows up in the evidence clusters, named `Chat — <your first words>`, carrying who tagged it."
     ]
    ]
   ],
   [
    "p",
    "Behind the send, Vernais rewrites your message into a clean note and files it. It then judges whether the message truly bears on that initiative. Related evidence goes in the Related bucket, ranked by how strongly it relates. The rest lands in Unrelated, honestly, instead of padding the case. The judgement runs on your original words, not the rewrite."
   ],
   [
    "p",
    "A fresh, relevant signal can also nudge the initiative itself. It may move the confidence number, sharpen the problem statement, or add an insight. The move is bounded to 25 points either way, and most signals do not move it at all. Only genuinely new evidence does."
   ],
   [
    "anti",
    [
     [
      "The silent tag",
      "A message with only a GIF, a sticker, or a file has no text for Vernais to read, so no signal is created.",
      "Put the claim in the message text, then attach the file."
     ],
     [
      "The edited afterthought",
      "Filing runs when you send. Editing the message afterwards does not re-file or update the signal.",
      "Send a new tagged message with the corrected claim."
     ],
     [
      "The lost tag",
      "Staged tags clear when you switch channels, so a tag can never route to a wrong-context initiative.",
      "Pick the initiatives right before you send, not before you go hunting."
     ]
    ]
   ],
   [
    "limit",
    [
     [
      "8 initiatives per message",
      "picks past the eighth are dropped without a warning",
      "send a second tagged message for the rest"
     ],
     [
      "The signal takes a few seconds",
      "filing runs in the background, with no progress bar in chat",
      "open the initiative a moment later; the buckets rebuild each time you open it"
     ]
    ]
   ],
   [
    "callout",
    "note",
    "The tag chip on a sent message records what you picked. It does not confirm the filing succeeded. If a signal never appears in the initiative, re-tag it rather than assume it landed."
   ],
   [
    "callout",
    "note",
    "Deleting the chat message does not remove a signal already filed. They are separate records. Remove it from the initiative's evidence if you want it gone."
   ],
   [
    "p",
    "Chat is one of several doors into an initiative. See [[tag-evidence|Tag evidence into an initiative]] for pages, files, and meeting transcripts."
   ],
   [
    "h2",
    "Develop your intuition"
   ],
   [
    "p",
    "The scoring reads what you actually typed. A message that carries the claim gets ranked; a message that only agrees with one has nothing to match on."
   ],
   [
    "pair",
    "Tag the claim",
    "yeah same here, seeing this too",
    "3 enterprise customers hit the promo error at checkout since the v2.2.1 release friday",
    "The relevance score reads your actual words. The first message has nothing to match against an initiative, so it lands in Unrelated. The second names the symptom, the scale, and the release, so it can be matched and ranked."
   ],
   [
    "thumb",
    [
     [
      "one tagged chat message",
      "1 signal"
     ],
     [
      "the same message tagged to 3 initiatives",
      "3 signals, one per initiative"
     ],
     [
      "one tagged page",
      "1 signal"
     ]
    ]
   ],
   [
    "callout",
    "note",
    "Turning on encryption for a DM costs you two things, because the server can no longer read the message: you cannot tag it into an initiative, and a mention in it raises no notification. Encrypted DMs carry a lock and an `E2EE` chip in the header. Use them for genuinely private talk, not for anything you want the AI to reason over later."
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "tag-evidence",
      "Tag evidence into an initiative"
     ],
     [
      "create-an-initiative",
      "Create an initiative"
     ],
     [
      "run-a-meeting",
      "Run a meeting"
     ],
     [
      "permissions-and-seats",
      "Permissions and seats"
     ]
    ]
   ]
  ]
 },
 "plan-your-week": {
  "title": "Plan your week",
  "lede": "Three views, drag-to-move for the events you organize, and suggested times worked out from your teammates' real calendars before you pick a slot.",
  "kind": "how-to",
  "read": "5 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "h2",
    "Pick a view"
   ],
   [
    "callout",
    "tip",
    "The Calendar opens on Day view. Use Month to plan ahead, Day to run today."
   ],
   [
    "p",
    "The view switcher sits at the right of the toolbar, next to the bell. `Today` jumps back to now, and the arrows page back and forward one month, week, or day."
   ],
   [
    "table",
    [
     "View",
     "What you see",
     "Reach for it when"
    ],
    [
     [
      "**Month**",
      "A six-week grid. Each day shows up to three events — four when teammates are overlaid — then a `+N more` link that opens the whole day.",
      "You want to spot a heavy stretch weeks out."
     ],
     [
      "**Week**",
      "Seven hour-by-hour columns, with a line across today marking the current time.",
      "You are shaping the week."
     ],
     [
      "**Day**",
      "One hour-by-hour column. Add teammates and each person gets a column of their own.",
      "You are running today, or comparing calendars."
     ]
    ]
   ],
   [
    "p",
    "Week and Day scroll to about 7:30am on open, so your morning is on screen without a drag."
   ],
   [
    "h2",
    "Put something on the calendar"
   ],
   [
    "callout",
    "tip",
    "The composer opens in the left panel, not a pop-up, so you can keep reading the grid while you set the time."
   ],
   [
    "steps",
    [
     [
      "Open the composer",
      "Click `Create` in the left panel, or click an empty slot in Day or Week. A clicked slot fills in its own time; a Month day cell starts you at 9am and switches to Day view. Your draft is drawn live on the grid as you adjust it."
     ],
     [
      "Set the basics",
      "Title, date, start, and end. Turn on `All day` for a whole-day block. Set repeat to daily, weekly, monthly, or yearly, and every occurrence is drawn on the grid."
     ],
     [
      "Open More options",
      "This reveals location, color, busy or free, and description. It opens on its own once you add a guest, and it is always open when you edit an existing event."
     ],
     [
      "Invite people",
      "Add workspace members under `Meet with`. Their calendars overlay the grid in their own color, and they become guests of what you are scheduling. Adding one flips the draft to a meeting."
     ],
     [
      "Save",
      "Click `Save`. The event lands on the grid straight away."
     ]
    ]
   ],
   [
    "p",
    "The caret beside `Create` opens four starting points: `Event`, `Video meeting`, `Focus time`, and `Out of office`. An out-of-office block does real work. A meeting invitation landing on top of it is auto-declined for you, and the organizer is told why. You can still open it and accept."
   ],
   [
    "callout",
    "note",
    "There is no separate meetings list. A meeting is a calendar event with `Video meeting` switched on, and the invitations and join link live on the event itself. See [[run-a-meeting|Run a meeting]]."
   ],
   [
    "h2",
    "Move, edit, or delete an event"
   ],
   [
    "callout",
    "tip",
    "In Week or Day, drag a block you organize to a new time. It snaps to 15 minutes, saves on drop, and keeps every other field."
   ],
   [
    "p",
    "Drag only works on a timed event you organize. An all-day block, a repeating series, and anything someone else organizes stay put — use the composer, or propose a new time. In Week you can drag across to another day; in Day you are moving within the one day."
   ],
   [
    "p",
    "Moving a meeting re-arms its announcements. A new start re-arms the ready-to-start notice, and a new start or end re-arms the scheduled-time-is-up nudge. That is why a rescheduled meeting announces itself a second time."
   ],
   [
    "p",
    "To change anything else, click the event and use the edit and delete buttons on the card. Who can do what:"
   ],
   [
    "list",
    [
     "**Organizer** — the person who created the event. Only they see the edit and delete buttons on the card, and only they can move it.",
     "**Guest** — responds `Yes`, `No`, or `Maybe`. On a timed, non-repeating meeting they also get `Propose a new time`, which the organizer accepts or declines. There is no edit button, by design.",
     "**Act task blocks** — assigning an Act task mirrors its window onto the assignee's calendar as a busy block, titled with a `▸` and marked `Auto-synced from Act task`. The task is the only writer, so change the task in Act."
    ]
   ],
   [
    "h2",
    "See who is free before you pick a time"
   ],
   [
    "callout",
    "tip",
    "Add people under `Meet with` first. Everything else on this screen reads from who is on that list."
   ],
   [
    "steps",
    [
     [
      "Add the people",
      "Search workspace members in the left panel and add up to eight. Each gets a color, an eye toggle to hide their calendar, and an ✕ to drop them."
     ],
     [
      "Read the grid",
      "Their events overlay the grid in their color, and in Day view each person gets a column. The composer stays quiet while your chosen slot is clear, and warns you the moment it is not: `2 conflicts at this time`."
     ],
     [
      "Take a suggested time",
      "Under `Suggested times`, Vernais offers up to three open slots, with a short reason when it has one worth adding. Click one to apply it to the event you are composing, or `Refresh` to ask again."
     ]
    ]
   ],
   [
    "p",
    "The suggestions are grounded, not guessed. Vernais works out the real free gaps first, deterministically, from everyone's actual events between 7am and 9pm. Only those gaps reach the model, so it can only pick a time when every attendee is free. It prefers mid-morning and early afternoon and steers around the lunch hour. If nothing fits, it says so rather than offering a slot that clashes."
   ],
   [
    "callout",
    "accent",
    "Marking an event `Free` instead of `Busy` leaves that time open to schedulers — it never blocks a suggestion and never counts as a conflict. Use it for a soft hold. The test: if a teammate booking over this block would annoy you, leave it `Busy`."
   ],
   [
    "limit",
    [
     [
      "Eight teammates overlaid at once",
      "A readability ceiling on the grid, not a licence cap",
      "Hide a lane with its eye toggle to make room for someone else"
     ],
     [
      "A workspace's calendar loads up to 2,000 events, earliest first",
      "A safety cap on one workspace's event list",
      "Delete or archive stale recurring series if you approach it"
     ]
    ]
   ],
   [
    "h2",
    "Jump straight to an event"
   ],
   [
    "p",
    "You rarely need to hunt for a date. Three shortcuts land you on the exact event:"
   ],
   [
    "list",
    [
     "**The bell** in the Calendar header — your invitations for the next two weeks, answerable `Yes`, `No`, or `Maybe` right there. Unanswered ones come first and drive the badge.",
     "**Happening now**, at the top of the bell — a meeting you organize, or said `Yes` or `Maybe` to, with a `Join now` button. It appears from five minutes before the start through thirty minutes after, or any time the meeting is live.",
     "**A meeting notification in the Inbox** — its `Transcript` and `Recording` buttons switch to the Calendar and open that event's card, wherever it sits in time."
    ]
   ],
   [
    "callout",
    "note",
    "The Calendar is per workspace. Switching workspace shows a different, possibly empty, set of events. Nothing is shared across the line — see [[workspaces-and-privacy|Workspaces and privacy]]."
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "run-a-meeting",
      "Run a meeting"
     ],
     [
      "write-things-down",
      "Write things down"
     ],
     [
      "talk-to-your-team",
      "Talk to your team"
     ],
     [
      "workspaces-and-privacy",
      "Workspaces and privacy"
     ]
    ]
   ]
  ]
 },
 "look-up-a-record": {
  "title": "Look up a record yourself",
  "lede": "Every record Vernais learned from sits in one table. Filter it, open any row, and read the original data the tool sent.",
  "kind": "how-to",
  "read": "7 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "Vernais builds a knowledge graph out of your connected tools. The Data section is that graph, laid out as a table you can read. When Vernais answers from your connected data, every claim has to trace back to a record it can point at. This is where you go and check that record yourself."
   ],
   [
    "h2",
    "What you are looking at"
   ],
   [
    "callout",
    "tip",
    "The Data section shows one row per thing in your workspace's knowledge graph."
   ],
   [
    "p",
    "Open it from the left nav. You land on the `Nodes` tab. The header counts what is there: `N validated nodes · N sources`. Three tabs sit in the left rail — `Nodes`, `Validation graph`, and `Scrapes`."
   ],
   [
    "p",
    "The table columns are `Node`, `Type`, `Source`, `Stream`, `Lane`, `Connections`, and `Updated`. Every row is one of a few kinds."
   ],
   [
    "cols",
    [
     [
      "Signal",
      "One record from one connected tool, after cleaning. A single Jira issue. One Stripe charge. Duplicates were removed before it became a signal."
     ],
     [
      "Entity",
      "A thing that many records talk about — a customer, a version, a bug. Stripe's `Acme Corp` and Zendesk's `acme.com` become one entity."
     ],
     [
      "Topic",
      "A group of related records that the maths found on its own, like promo-code failure at checkout. Nobody typed the list."
     ],
     [
      "Umbrella",
      "A parent topic over several close topics. Open one and it lists its subtopics."
     ]
    ]
   ],
   [
    "p",
    "`Stream` says which feed inside a tool the record came from. Stripe has `charges`. Jira has `issues`. One tool can send very different kinds of record."
   ],
   [
    "p",
    "The `Scrapes` tab lists pages Vernais collected from the public web, with the site, the kind, a detected sentiment and a rating. `Targets` in the left rail filters them by website. Once a scrape is stored, those pages are signals in this same graph, branded by the site they came from. See [[scrape-the-web|Scrape the web]]."
   ],
   [
    "h2",
    "Narrow the list"
   ],
   [
    "callout",
    "tip",
    "Two filter groups live in the left rail: `Node type` and `Source`."
   ],
   [
    "p",
    "`Node type` narrows to Entity, Signal, Topic, Umbrella, or Metric. `Source` narrows to one tool, with that tool's real logo on the row. Both are multi-select. Only tools that really produced records appear."
   ],
   [
    "callout",
    "note",
    "The count on each filter row is a corpus total, not a count of your current view. Picking Jira does not change the `Topic` badge. That is deliberate — the numbers stay a stable reference instead of shifting under you."
   ],
   [
    "p",
    "The search box sits at the top of the page. Results update after a short pause. Searching sends you back to page one. Under the table, `Prev` and `Next` walk 50 rows at a time."
   ],
   [
    "limit",
    [
     [
      "Search matches the record's name only",
      "The server matches the node's label. Your browser also matches the id, tool and stream inside what is already loaded.",
      "To find a phrase buried inside a Slack message body, ask the chat instead. See [[ask-a-data-question|Ask a data question]]."
     ],
     [
      "The table loads a pool of up to 5,000 records",
      "Prev and Next page through that pool.",
      "Search to reach past it — search runs on the server, so it re-queries your whole graph. The rail filters narrow the pool already loaded, not the corpus behind it."
     ]
    ]
   ],
   [
    "p",
    "The `Sort` dropdown sits next to the search box."
   ],
   [
    "table",
    [
     "Sort",
     "What it orders by",
     "Watch for"
    ],
    [
     [
      "Name (A–Z)",
      "The record's name.",
      "The default."
     ],
     [
      "Most recent",
      "When the record was created.",
      "Newest first."
     ],
     [
      "Most connected",
      "How many source records mention the thing — the drawer's `Mentions` number.",
      "This is not the `Connections` column. That column counts graph links. Two close numbers with confusingly similar names."
     ]
    ]
   ],
   [
    "callout",
    "accent",
    "Browsing is for checking one record. If you want a number across many records, ask the chat — it counts your whole corpus, not a 5,000-row pool. The test: are you reading a row, or counting rows?"
   ],
   [
    "try",
    "how many jira issues mention v2.2.1?"
   ],
   [
    "h2",
    "Open a record and read the receipt"
   ],
   [
    "callout",
    "tip",
    "Click any row and a drawer slides in with everything Vernais stored about that record."
   ],
   [
    "steps",
    [
     [
      "Click the row",
      "The drawer opens on the right. Its top line names the kind — the tool and stream for a signal, the type for an entity."
     ],
     [
      "Read the meta grid",
      "Type, Integration, Stream, Lane, Entity type, Connections, Mentions, Members, External ID."
     ],
     [
      "Read the signal text",
      "The cleaned text Vernais actually reasons from."
     ],
     [
      "Check the tool's real fields",
      "The named fields from the source — Jira priority, status and assignee; Stripe metadata."
     ],
     [
      "Expand Raw payload",
      "The untouched original record, exactly as the tool returned it. Nothing is summarised away."
     ]
    ]
   ],
   [
    "p",
    "That last step is the whole point. Take a claim, find its record, open `Raw payload`, and compare it against the source tool. If Vernais stored something, it can show you where it came from."
   ],
   [
    "callout",
    "note",
    "The `Lane` column says how a record was processed. `S` is mostly fields and numbers, like a Stripe charge. `T` is mostly prose, like a Slack message. `H` is both, like a Jira ticket with fields on top and a written description below. It explains why some records are rich with text and others are bare."
   ],
   [
    "h2",
    "Follow the connections"
   ],
   [
    "callout",
    "tip",
    "The `Connections` list in the drawer is clickable — each row jumps to that record."
   ],
   [
    "p",
    "Each connection shows a direction arrow, the relationship in plain words, and the other record's name. Click one and the drawer reopens on it. You can keep chasing the thread across tools."
   ],
   [
    "p",
    "Connections are earned, not guessed. Three kinds exist:"
   ],
   [
    "list",
    [
     "**Mentions** — this record talks about this thing. A Jira ticket points at the promo-code entity.",
     "**Shared entity** — these two records are about the same thing. A Jira issue and a GitHub commit that both name `v2.2.1` get linked to each other.",
     "**Relationship** — a fact pulled from the record's own text, kept only after a check confirmed the text supports it."
    ]
   ],
   [
    "p",
    "Open an entity and the drawer shows `Resolved from N mentions`. Those are the different wordings across tools that Vernais decided are the same thing. That merge is how one tool's data reaches another's."
   ],
   [
    "p",
    "Open a topic and you can audit the grouping yourself. `Keywords` are phrases lifted from the members' own text. `Members` are the records in the group. `Context links · not verified members` is a separate list — those records only look close. They are there to navigate to, and they never count as members."
   ],
   [
    "callout",
    "note",
    "A very connected entity does not link every pair of its records. Past a limit, Vernais links one representative record per tool instead. So two Jira issues sharing a busy entity may have no direct line. They still connect through the entity itself."
   ],
   [
    "h2",
    "See it as a map"
   ],
   [
    "callout",
    "tip",
    "The `Validation graph` tab draws the same records as dots and their connections as lines."
   ],
   [
    "p",
    "It follows the table. Your `Node type` and `Source` filters flow straight into it, so the scope you built stays."
   ],
   [
    "list",
    [
     "**Signals** are coloured by the tool they came from, and carry that tool's logo.",
     "**Entities** are coloured by what kind of thing they are — bug is red, version is purple, feature is green.",
     "**Topics** are amber.",
     "**Lines** are coloured by the kind of connection."
    ]
   ],
   [
    "p",
    "The legend sits at the bottom left. `Types` expands to all 13 entity types with their colours. The sources button expands to the tool logos present."
   ],
   [
    "steps",
    [
     [
      "Click a node",
      "Its neighbours stay bright and everything else fades. A panel opens on the right with the same detail as the table drawer, and the graph stays visible and usable behind it."
     ],
     [
      "Click the background",
      "The focus clears."
     ],
     [
      "Search the graph",
      "Type a name in the toolbar box. The view re-seeds around matches, then pulls in their neighbours so you get a connected picture instead of scattered dots."
     ],
     [
      "Set Max",
      "Choose how many nodes to draw. The list steps up to your workspace total, marked `(full)`."
     ],
     [
      "Press Fit",
      "Zooms and pans so the whole graph fits the window again."
     ]
    ]
   ],
   [
    "anti",
    [
     [
      "The blank map",
      "You open the graph and see plain coloured dots with no logos and few labels.",
      "Zoom in. Detail is hidden while nodes render smaller than a few pixels; logos and labels appear as you get closer."
     ],
     [
      "The frozen tab",
      "A big graph shows `Laying out the graph…` and a progress bar before anything appears.",
      "Wait it out. The layout is solved before a single dot is drawn, so the graph arrives already settled instead of wobbling into place. The bar is real progress."
     ],
     [
      "The stuck node",
      "You try to drag a node and it will not move.",
      "Pan and zoom instead. Dragging is off on purpose — this is a read-only explorer, and a drag would re-run the physics and stall the browser."
     ]
    ]
   ],
   [
    "limit",
    [
     [
      "The graph never draws more than 5,000 nodes",
      "`(full)` shows your real corpus total. If that total is over 5,000, you get a capped view.",
      "Watch the toolbar for the `Capped` chip. Filter by source or node type to see a complete slice instead of a partial whole."
     ]
    ]
   ],
   [
    "h2",
    "When the page is empty"
   ],
   [
    "callout",
    "tip",
    "Data always shows the ACTIVE workspace, and a new workspace starts genuinely empty."
   ],
   [
    "p",
    "Every workspace has its own private knowledge graph. Nothing leaks in from another one. Until you fill this workspace's graph, the table reads `No knowledge-graph data yet` and the graph reads `Nothing to visualize`. Three things have to happen, in order."
   ],
   [
    "steps",
    [
     [
      "Connect your tools",
      "Left nav → Integrations. See [[connect-a-tool|Connect a tool]]."
     ],
     [
      "Sync the data",
      "Connecting alone is not enough. The raw records have to actually arrive."
     ],
     [
      "Run the AI Brain",
      "Left nav → Integrations → Run AI Brain. It is not in the Data section, which is where people look first. It runs 15 stages over a few minutes, and each one reports its real numbers as it goes."
     ]
    ]
   ],
   [
    "callout",
    "note",
    "Running the AI Brain is an elevated permission. Browsing Data is on by default for everyone. So a teammate can read the empty state, be told to run the Brain, and not be allowed to. Ask your workspace owner. See [[permissions-and-seats|Permissions and seats]]."
   ],
   [
    "callout",
    "note",
    "Re-running the Brain rebuilds the topic layer from scratch. Topic names and ids can change between runs. Your signals and entities survive."
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "how-vernais-knows-things",
      "How Vernais knows things"
     ],
     [
      "build-the-graph",
      "Build the graph"
     ],
     [
      "check-where-a-number-came-from",
      "Check where a number came from"
     ],
     [
      "ask-a-data-question",
      "Ask a data question"
     ]
    ]
   ]
  ]
 },
 "keep-files": {
  "title": "Keep files where the AI can use them",
  "lede": "Storage lists every file your workspace has touched, whatever made it. It is where a file lands after the AI reads it — and where you go to find it again.",
  "kind": "how-to",
  "read": "5 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "Storage is an index, not a drawer. Every file your workspace touches gets a row here: a chat attachment, a meeting transcript, a report you exported, a page import, a scraped dataset, a file on an initiative. The original stays where it was made. Storage points at it."
   ],
   [
    "h2",
    "Where your files come from"
   ],
   [
    "p",
    "You do not have to file anything. When a file enters the workspace, Storage records it and drops it in a folder that matches its source. Open the section from `Setup → Storage` in the sidebar."
   ],
   [
    "table",
    [
     "Folder",
     "What lands in it"
    ],
    [
     [
      "Chat attachments",
      "A file you attach to a chat message"
     ],
     [
      "Initiatives",
      "A file you add to an initiative's Files tab"
     ],
     [
      "Recordings",
      "A meeting transcript"
     ],
     [
      "Reports",
      "A report PDF you export, and reports the AI writes for you"
     ],
     [
      "Pages",
      "A document you import into a page"
     ],
     [
      "Web scrapes",
      "The dataset from a finished scrape"
     ],
     [
      "Uploads",
      "A file you upload in Storage yourself"
     ]
    ]
   ],
   [
    "callout",
    "tip",
    "Saving the same file again updates its existing row instead of adding a second one."
   ],
   [
    "h2",
    "Give a file to the AI"
   ],
   [
    "p",
    "Vernais reads a file the moment you hand it over. It does not read the Storage list on its own. There are two ways to hand one over."
   ],
   [
    "list",
    [
     "**Attach it in chat** — the text is pulled out of the file and sent with your question, so the model can quote it.",
     "**Add it to an initiative** — upload it on the initiative's Files tab. It is read there as evidence, and it can update that initiative."
    ]
   ],
   [
    "p",
    "Attach a file in a chat thread that already produced an initiative and you get both at once. The file is read for your answer and filed on that initiative."
   ],
   [
    "try",
    "what does this csv say about refunds in april?"
   ],
   [
    "callout",
    "note",
    "When Vernais answers from your connected data, every claim has to trace back to a record it can point at. A file you attach becomes one of those records for that question. It will not invent a cause from a file it never saw."
   ],
   [
    "callout",
    "accent",
    "If you want the file kept, not read, skip the attachment and upload it in Storage. The test: do you want an answer, or a copy?"
   ],
   [
    "h2",
    "Upload a file straight to Storage"
   ],
   [
    "steps",
    [
     [
      "Open where you want it",
      "A file lands in the folder you have open. From `Home`, `All files`, `Recent` or `Starred` it lands in `Uploads` instead."
     ],
     [
      "Drop it in",
      "Drag files onto the page, or click `Upload`. Several at once is fine."
     ],
     [
      "Read the toast",
      "It confirms how many files were added, and tells you when one was too large to preview."
     ]
    ]
   ],
   [
    "limit",
    [
     [
      "A file over 25 MB keeps its row but not its contents",
      "The cap is per file, and the row still counts toward your storage usage",
      "Upload a smaller export and keep the full original in the tool that made it"
     ],
     [
      "Only a direct upload stores the file itself",
      "Files from chat, pages, reports and scrapes keep a short text snippet, not the document",
      "Open the file in the section that made it to read the whole thing"
     ]
    ]
   ],
   [
    "h2",
    "Find a file again"
   ],
   [
    "p",
    "The left rail is the search surface. `Home` shows loose files that sit in no folder. `All files` shows everything you are allowed to see. `Recent` and `Starred` do what they say. Your folder tree sits below them."
   ],
   [
    "list",
    [
     "**Search** — matches the file name and its short snippet. It does not read inside the full document.",
     "**Sort** — recent or oldest first, name A–Z or Z–A, largest or smallest first.",
     "**Star** — click the star on a row to pin it to `Starred`."
    ]
   ],
   [
    "callout",
    "tip",
    "Know where a file came from? Open that source's folder first, then search inside it."
   ],
   [
    "h2",
    "Open and preview a file"
   ],
   [
    "p",
    "Click a file for its details, or open the viewer to read it in place. Images, PDFs, video, audio and text render right there. An Office file or an unknown type shows its snippet and a download button. A file with no stored contents points you back to its source section, where the full document lives."
   ],
   [
    "h2",
    "Put a stored file in a page"
   ],
   [
    "p",
    "Add a `Storage file` block to any page and search your storage. The block shows the file with `View`, `Download`, and a link back to the Storage section."
   ],
   [
    "h2",
    "Folders and who sees what"
   ],
   [
    "p",
    "The source folders build themselves. You add your own on top."
   ],
   [
    "table",
    [
     "What you can do",
     "What you need"
    ],
    [
     [
      "See your own uploads and your usage",
      "Nothing extra — this one is on by default"
     ],
     [
      "See everyone's files and who uploaded them",
      "The `See all members' files + who uploaded` permission"
     ],
     [
      "Create, rename or delete a folder",
      "The same permission, because folders are shared by the whole workspace"
     ]
    ]
   ],
   [
    "p",
    "Files on an initiative are shared with everyone, whatever your permissions. Deleting a folder does not delete files: they move to `All files`, and a source folder rebuilds itself the next time that kind of file arrives."
   ],
   [
    "h2",
    "Remove a file"
   ],
   [
    "p",
    "Removing a row takes the file out of the index. The original stays where it was created, so a chat attachment or an exported report is still in its own section."
   ],
   [
    "callout",
    "warn",
    "A file you uploaded straight to Storage has no other copy. Removing it is permanent — there is no trash and no undo."
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "attach-files",
      "Attach a file to a chat"
     ],
     [
      "write-things-down",
      "Write things down in Pages"
     ],
     [
      "permissions-and-seats",
      "Permissions and seats"
     ],
     [
      "limits-and-caps",
      "Limits and caps"
     ]
    ]
   ]
  ]
 },
 "see-the-state-of-play": {
  "title": "See the state of play",
  "lede": "Five numbers and six panels. Here is what each one counts, where it reads that count from, and which ones judge you.",
  "kind": "how-to",
  "read": "4 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "Open `Dashboard` from the sidebar. Everyone on your team sees it by default, though a workspace owner can switch it off for a specific person — see [[permissions-and-seats|Permissions and seats]]. The page refreshes itself every 30 seconds while you are looking at the tab, so you can leave it open."
   ],
   [
    "h2",
    "Read the five numbers"
   ],
   [
    "callout",
    "tip",
    "Every card is a button. Click a number to land in the section it was counted from."
   ],
   [
    "table",
    [
     "Card",
     "What it counts",
     "Where the number comes from"
    ],
    [
     [
      "**Signals**",
      "One cleaned record from a connected tool: a Jira issue, a Slack message, a Stripe charge.",
      "Processed signals in your workspace graph. If the graph is empty, it counts raw synced records instead."
     ],
     [
      "**Connected integrations**",
      "Tools you can pull from, over the size of the whole catalog.",
      "This workspace's connections only, and only those that actually store credentials. A connection created but never given credentials never reads as connected."
     ],
     [
      "**Confidence**",
      "A 0.00 to 1.00 average of how sure the AI is across your initiatives.",
      "Only initiatives that have a score. Blanks are left out, so they cannot drag the average down. The caption tells you how many were counted."
     ],
     [
      "**Escalations**",
      "Initiatives that are drifting. Turns red above zero.",
      "Two rules, either one fires. See below."
     ],
     [
      "**Decision-ready**",
      "Initiatives you can make a call on.",
      "Three rules, any one of them qualifies. See below."
     ]
    ]
   ],
   [
    "callout",
    "note",
    "Read the caption under Signals before you compare it to anything. `grounded in the knowledge graph` means the records are processed and connected. `synced records across your sources` means they are still raw, and the number changed meaning. Two workspaces showing the same Signals number are not always in the same shape."
   ],
   [
    "h2",
    "The two rules that decide red and green"
   ],
   [
    "p",
    "These two cards judge your portfolio, so it is worth knowing exactly what trips them."
   ],
   [
    "list",
    [
     "**Escalations** fires when an initiative is high or critical impact and is not yet decision-ready, or when nobody has updated it for 14 days or more. Staleness alone is enough. A low-impact initiative can escalate purely by sitting still. Fourteen days is the default and a workspace can be configured to a different number.",
     "**Decision-ready** counts an initiative if it has reached the Decide, Act or Measure stage, or its confidence is 70% or higher, or the AI rated it high confidence. Any one of the three."
    ]
   ],
   [
    "callout",
    "accent",
    "Decision-ready is an OR, not an AND. An early-stage initiative with one strong score counts, even though nobody has planned anything. If you want the ones with a plan behind them, open Initiatives and read the stage instead. The test: do you want a verdict, or work you can hand out?"
   ],
   [
    "h2",
    "Read the panels below"
   ],
   [
    "p",
    "They appear in this order down the page."
   ],
   [
    "list",
    [
     "**Initiative timeline** plots when initiatives were created, across the full span of your data, bucketed by day, week or month depending on how wide that span is.",
     "**My tasks** shows up to 6 of your open tasks, active first, then by priority, then by due date. `View all tasks` opens your full queue.",
     "**Inbox** shows your latest 8 notifications, with a dot on the unread ones and a filter box for the list.",
     "**Decision-ready initiatives** lists the top 4 by confidence. Click one to open it.",
     "**Source sync health** shows up to 6 connected tools with a health state: error, syncing, healthy or idle. Broken ones sort to the top. Check this first when a number looks wrong.",
     "**Where time goes** shows the share of active initiatives sitting in each stage. It counts initiatives, not hours logged. Nobody is tracking your time."
    ]
   ],
   [
    "h2",
    "What the range toggle does not do"
   ],
   [
    "limit",
    [
     [
      "The 7d / 30d / QTD toggle does not filter what you see",
      "Every card, panel and chart ignores it. The timeline reads your whole data span on purpose, because a 7-day window would hide most of your initiatives.",
      "To narrow by date, open the section behind the card and filter there."
     ]
    ]
   ],
   [
    "callout",
    "note",
    "A workspace can show connected sources and zero signals at the same time. The tool is connected, but nothing has been synced and processed into this workspace's graph yet. See [[build-the-graph|Build the graph]]."
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "confidence",
      "What confidence means"
     ],
     [
      "create-an-initiative",
      "Turn an answer into work"
     ],
     [
      "prove-it-worked",
      "Check a fix moved the number"
     ],
     [
      "build-the-graph",
      "Build the graph"
     ]
    ]
   ]
  ]
 },
 "get-into-vernais": {
  "title": "Sign in and set up your account",
  "lede": "Get from the sign-in screen to a working workspace, then lock the account down behind you.",
  "kind": "how-to",
  "read": "6 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "Vernais shows a sign-in screen before anything else. Once you sign in, you clear a check or two, then pick a workspace. Only then does the app open. This page walks that path, then covers the account settings you will want later."
   ],
   [
    "h2",
    "Create your account"
   ],
   [
    "callout",
    "tip",
    "Sign up with your work email — the shared invite code checks your email domain before it lets you in."
   ],
   [
    "steps",
    [
     [
      "Open the sign-in screen",
      "It is the first thing Vernais shows. Select `Create an account`."
     ],
     [
      "Enter your email and a password",
      "Your name is optional. Type the password twice — the second field is `Confirm password`. It needs 8 characters or more, and Vernais refuses one that is too common."
     ],
     [
      "Or select `Continue with Google`",
      "The Google button appears only when your deployment has Google sign-in configured. You go to Google and come back signed in."
     ],
     [
      "Clear whatever your account needs next",
      "A work-email account lands on a verification screen — open the link Vernais emails you, or select `Resend verification email`. An account with no plan yet picks one. Then you reach workspace setup, because a new account has no workspace."
     ]
    ]
   ],
   [
    "callout",
    "note",
    "Google links itself to an existing password account on the same address only when that address is verified. If it is not, you see `Sign in with your password to link Google to your account.` Sign in with the password once. Google works after that."
   ],
   [
    "h2",
    "Reset a password you forgot"
   ],
   [
    "callout",
    "tip",
    "A reset signs out every device you own — treat it as a full account reset, not a small repair."
   ],
   [
    "steps",
    [
     [
      "Select `Forgot password?`",
      "It sits under the password field. Enter your email and select `Send reset link`."
     ],
     [
      "Read the reply carefully",
      "It always says `If that email is registered, a reset link has been sent.` Vernais never tells anyone whether an account exists, so nobody can fish for your address."
     ],
     [
      "Open the link and pick a new password",
      "The link works once, then expires."
     ],
     [
      "Sign in again",
      "Setting the new password signs out every device, including the one you are on."
     ]
    ]
   ],
   [
    "h2",
    "Create a workspace, or join your team's"
   ],
   [
    "p",
    "A workspace is a sealed box. It holds one team's data, chats and knowledge graph in its own two private databases. Nothing inside one workspace is visible from another."
   ],
   [
    "callout",
    "tip",
    "If your team already runs Vernais, join theirs — a workspace you create starts empty and inherits nothing from the one they built."
   ],
   [
    "cols",
    [
     [
      "Create",
      "You name it and you own it. Vernais builds it blank: no chats, no data, no graph. You connect your tools and build the graph inside it. Your row is tagged `created`."
     ],
     [
      "Join with code",
      "You paste the invite code a teammate sends you. You land in their workspace with everything already there. Your row is tagged `joined`."
     ]
    ]
   ],
   [
    "steps",
    [
     [
      "Pick `New workspace` or `Join with code`",
      "The two cards sit at the top of the setup screen. When your account cannot create one, the cards are hidden and the join form is all you see."
     ],
     [
      "Name it, or paste the code",
      "A new workspace also lets you pick a pixel logo. Both paths let you pick your avatar."
     ],
     [
      "Select `Create workspace` or `Join workspace`",
      "You land inside it right away."
     ]
    ]
   ],
   [
    "p",
    "A workspace you create is genuinely empty. That is the design, not a fault. Next you [[connect-a-tool|connect a tool]] and [[build-the-graph|build the graph]] inside it."
   ],
   [
    "callout",
    "accent",
    "Create your own when you want a slice nobody else touches — a side product, a trial run, one client. The test: if a teammate could already ask Vernais `why are checkouts dropping` and get an answer, join them instead of starting over."
   ],
   [
    "limit",
    [
     [
      "The invite code only admits the owner's company email domain",
      "An owner, or anyone who can manage invitations, turns on `Super invite` to lift the domain lock",
      "Ask them to send you an email invitation instead — see [[manage-your-team|manage your team]]"
     ],
     [
      "A domain-locked code also needs a verified email address",
      "Verifying happens on the screen Vernais shows a work-email account right after sign-in",
      "A `Super invite` code skips both checks, and an email invitation skips them too"
     ],
     [
      "The owner signed up on a free provider like gmail",
      "There is no company domain to match, so the code admits nobody",
      "That workspace takes people by email invitation only"
     ],
     [
      "You can only join, never create",
      "Your account belongs to a verified company, or your plan has no room for another workspace",
      "Join your company's workspace with its code — [[permissions-and-seats|permissions and seats]] covers the plan side"
     ]
    ]
   ],
   [
    "h2",
    "Fill in your profile"
   ],
   [
    "p",
    "Go to Settings, then Profile. The four fields below show to everyone in your workspace."
   ],
   [
    "list",
    [
     "**Avatar** — a cartoon character. It shows on the sidebar, the member list, and everything you create.",
     "**Display name** — up to 80 characters.",
     "**Role / title** — up to 120 characters. It sits on your profile card for everyone in the workspace.",
     "**About you** — up to 300 characters, on the same card."
    ]
   ],
   [
    "callout",
    "note",
    "`Role / title` is free text on a card. It grants nothing. What you can actually do is a per-person permission set the workspace owner assigns — see [[permissions-and-seats|permissions and seats]]."
   ],
   [
    "h2",
    "Change your email or password"
   ],
   [
    "callout",
    "tip",
    "A password change signs out every other device — that is what makes it the right move the moment you suspect trouble."
   ],
   [
    "h3",
    "Change your password"
   ],
   [
    "p",
    "Settings → Login & security → Change password. Enter your current password, then the new one twice, then select `Update password`. Every other device is signed out. This device stays in."
   ],
   [
    "h3",
    "Change your email address"
   ],
   [
    "p",
    "Settings → Profile → Email address → `Change email`. Type the new address and your current password, then select `Send confirmation link`. The link goes to the new address, and the change only lands when you open it. The reply is deliberately neutral: `If that address is available, a confirmation link has been sent.`"
   ],
   [
    "h3",
    "Add a password to a Google account"
   ],
   [
    "p",
    "A Google-only account has no password to change. Login & security offers `Send password setup link` instead. Adding a password does not disconnect Google — you can then use either one."
   ],
   [
    "h2",
    "Check which devices are signed in"
   ],
   [
    "callout",
    "tip",
    "Read this list the day you lose a laptop — revoking a session cuts that device off at once."
   ],
   [
    "p",
    "Settings → Login & security → Active sessions lists every browser signed in to your account, your own device first."
   ],
   [
    "table",
    [
     "What you see",
     "What it tells you"
    ],
    [
     [
      "The label",
      "The browser and device, worked out from the browser itself — `Chrome on Mac`, `Safari on iPhone`."
     ],
     [
      "The IP address",
      "Where that session signed in from."
     ],
     [
      "`signed in` and a date",
      "When the session started."
     ],
     [
      "`This device`",
      "The tag on the session you are reading this from."
     ]
    ]
   ],
   [
    "list",
    [
     "**Revoke one** — select the icon at the end of its row. That device is signed out at once.",
     "**Sign out everywhere else** — select `Sign out of all other devices`. It appears only when there is another one. This device stays in.",
     "**Sign out here** — the `Sign out` item at the bottom of the settings rail. Your other devices stay signed in."
    ]
   ],
   [
    "h2",
    "Leave a workspace, or delete your account"
   ],
   [
    "p",
    "Three buttons sound alike and destroy very different things. Read the row before you pick one."
   ],
   [
    "table",
    [
     "Action",
     "Where",
     "What it destroys"
    ],
    [
     [
      "Leave a workspace",
      "Settings → Workspace → General → Danger zone",
      "No data. You lose access until someone invites you back, and you land in another workspace you belong to, or on the setup screen."
     ],
     [
      "Delete a workspace",
      "The same danger zone, owner only",
      "Both of that workspace's databases and all of its data, for everyone in it. Your account and your other workspaces are untouched. If the delete cannot finish, Vernais aborts it and leaves the workspace whole so you can retry."
     ],
     [
      "Delete your account",
      "Settings → Profile → Delete account",
      "Your account, plus every workspace you own and all of its data, for everyone in it. Memberships in workspaces other people own are removed."
     ]
    ]
   ],
   [
    "callout",
    "note",
    "An owner cannot leave the workspace they created — the danger zone offers `Delete workspace` instead. Ownership cannot be handed to anyone else, so who creates the workspace is a lasting decision."
   ],
   [
    "callout",
    "warn",
    "Deleting your account cannot be undone. It also deletes every workspace you own, with all of its data, for everyone else in them. You confirm with your password and by typing `DELETE`. A Google-only account confirms with its session, because it has no password."
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "manage-your-team",
      "Manage your team"
     ],
     [
      "permissions-and-seats",
      "Permissions and seats"
     ],
     [
      "workspaces-and-privacy",
      "Workspaces and privacy"
     ],
     [
      "connect-a-tool",
      "Connect a tool"
     ]
    ]
   ]
  ]
 },
 "manage-your-team": {
  "title": "Invite and manage your team",
  "lede": "Send an invite, pick the seat it carries, then tune what that one person can do.",
  "kind": "how-to",
  "read": "6 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "Two things decide what a teammate can do. Their seat sets the AI ceiling. Their permissions set everything else. You choose the seat when you invite them. You tune permissions after they join. There are no roles to pick — see [[permissions-and-seats|Permissions and seats]] for the full model."
   ],
   [
    "h2",
    "Pick the seat before you invite"
   ],
   [
    "callout",
    "tip",
    "Choose the seat with one question: does this person need to ask the AI anything?"
   ],
   [
    "table",
    [
     "Seat",
     "What it unlocks",
     "Who it fits"
    ],
    [
     [
      "Max seat",
      "Everything a Power seat gets, plus AI chat, the agent and root-cause investigations",
      "A PM who asks questions and runs investigations"
     ],
     [
      "Power seat",
      "Data, dashboards and the knowledge-graph browser. No AI chat, no agent, no investigations.",
      "Someone who reads what others found"
     ]
    ]
   ],
   [
    "p",
    "The seat is a hard ceiling. Vernais takes the permission set you assigned and strips the three AI capabilities out of it unless the person is on a Max seat: `chat.use`, `investigation.run` and `codebase.analyze`. In the permission editor those three toggles sit greyed out on a Power seat, tagged `⚡ Max seat`. No other grant buys AI back."
   ],
   [
    "callout",
    "note",
    "Only the workspace owner can change a seat. If you hand someone team management, they can edit other people's permissions — the seat stays with you."
   ],
   [
    "h2",
    "Invite someone by email"
   ],
   [
    "steps",
    [
     [
      "Open the invite panel",
      "Go to Team, then select `Invite member`. Email, the shared code and Super invite all live in this one panel."
     ],
     [
      "Enter their address",
      "Type it into `Email address`. The invitation works for that exact address and no other."
     ],
     [
      "Choose the seat",
      "Pick `Max seat` or `Power seat` in the `Seat` field. It is the only choice the invitation carries, and it defaults to Max."
     ],
     [
      "Send it",
      "Select `Send invite`. They appear under `Pending invitations` until they accept."
     ]
    ]
   ],
   [
    "p",
    "The invitation is single-use and locked to that address. When they accept, they join with the seat you chose plus the default rights described below. To pull an invite back before it is used, select `Revoke` on its row — the link stops working at once."
   ],
   [
    "limit",
    [
     [
      "A Starter plan includes one seat",
      "Seats are counted against the workspace owner's plan, not per workspace",
      "Ask the owner to upgrade to Growth or higher — the invite panel is replaced by an upgrade note until then"
     ],
     [
      "The plan's seats are full",
      "A seat frees up when someone is removed",
      "Remove a member who no longer needs access, or upgrade the plan"
     ],
     [
      "An email invitation expires after 7 days",
      "It also dies the moment it is used or revoked",
      "Send a fresh invite from the same panel"
     ],
     [
      "Someone who is already a member can't be re-invited",
      "Vernais refuses it as a duplicate",
      "Change their seat or permissions on the roster instead"
     ]
    ]
   ],
   [
    "h2",
    "Share one invite code instead"
   ],
   [
    "callout",
    "tip",
    "Reach for the code when several people join at once and they all need the same seat."
   ],
   [
    "steps",
    [
     [
      "Set the joiner seat",
      "Team → `Invite member` → `Share an invite link`. Set `New members join with this seat`, then select `Save`."
     ],
     [
      "Copy the code",
      "Select `Copy`. Anyone who enters that code joins with the seat you saved."
     ],
     [
      "Read the line underneath",
      "It states exactly who the code admits right now, so you don't have to guess."
     ]
    ]
   ],
   [
    "p",
    "By default the code only admits people whose email domain matches the owner's company domain, and their email has to be verified. If the owner signed up with a free provider like Gmail, there is no company domain — the code then admits nobody, and email invites are the only way in."
   ],
   [
    "p",
    "To let a contractor or anyone outside your company use the code, turn on `Super invite`. The code then accepts any email address. If the code leaks, select `Regenerate`: the old code stops working for anyone who has not joined yet, and people already in are untouched."
   ],
   [
    "callout",
    "accent",
    "Email invites are better when seats differ per person, or when you want a record of who invited whom. The test: if you would give two people different seats, the shared code is the wrong tool."
   ],
   [
    "h2",
    "Change what one person can do"
   ],
   [
    "callout",
    "tip",
    "Permissions are per person, edited from their row — there is no role to change and no matrix to maintain."
   ],
   [
    "steps",
    [
     [
      "Open their permission set",
      "Team → Members. Select the permissions link on their row — it reads `N permissions · Manage`, or `Full access` for the owner."
     ],
     [
      "Toggle capabilities",
      "Each capability is a checkbox, grouped by section: AI Chat, Products, Initiatives, Data, Team, Integrations, Storage, Billing and more. Use `Enable all` or `Disable all` to move a whole section."
     ],
     [
      "Read the tags",
      "A `default` tag marks an ordinary right that is on the day someone joins. A `⚡ Max seat` tag marks an AI capability, greyed out on a Power seat. An `always on` tag marks a right nobody can revoke."
     ],
     [
      "Save",
      "Select `Save permissions`. The change applies to their next request."
     ]
    ]
   ],
   [
    "p",
    "Capabilities come in three kinds, and knowing which is which explains most surprises."
   ],
   [
    "list",
    [
     "**Ordinary rights** — viewing the dashboard, data, initiatives, pages, the calendar. On the moment someone joins.",
     "**AI rights** — chat, investigations, codebase analysis. On by default too, but they survive only on a Max seat.",
     "**Manage rights** — connecting a tool, running the brain, editing any initiative, managing the team, workspace settings, billing. Off until you turn them on for that person."
    ]
   ],
   [
    "callout",
    "note",
    "Turning a capability off hides that section from them. It does not grey out a dead button — their sidebar is shorter. That is why a teammate reporting \"I can't see Chat\" is usually a seat problem, not a permission one."
   ],
   [
    "callout",
    "note",
    "One toggle is locked on for everyone: personal settings. That is how a person reaches their own profile and signs out, so tightening permissions can never trap someone with no way out."
   ],
   [
    "p",
    "You cannot edit the owner's permissions — the person who created the workspace always holds every one of them. A teammate you granted team management can edit other people but never themselves, and can only hand out permissions they already hold. Nobody can promote themselves that way."
   ],
   [
    "h2",
    "Remove someone"
   ],
   [
    "steps",
    [
     [
      "Find them",
      "Team → Members. Search by name or email if the roster is long."
     ],
     [
      "Remove",
      "Select the trash icon on their row and confirm."
     ],
     [
      "Check what happened",
      "They lose access on their next request and need a fresh invite to come back. Their seat frees up for someone else."
     ]
    ]
   ],
   [
    "callout",
    "note",
    "Only the workspace owner can remove a member, and the owner can't be removed. There is no ownership transfer, so whoever creates a workspace keeps it — pick that person deliberately."
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "permissions-and-seats",
      "Permissions and seats"
     ],
     [
      "get-into-vernais",
      "Get into Vernais"
     ],
     [
      "workspaces-and-privacy",
      "Workspaces and privacy"
     ],
     [
      "limits-and-caps",
      "Limits and caps"
     ]
    ]
   ]
  ]
 },
 "permissions-and-seats": {
  "title": "Permissions and seats",
  "lede": "Two dials decide what a person can do in Vernais: their seat, then their permissions. The seat is checked first, and it can veto everything else.",
  "kind": "reference",
  "read": "6 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "Vernais has no roles. There is no admin, no manager, no viewer. The workspace owner hands each person their own list of capabilities, one by one. On top of that sits a seat, which is a billing ceiling."
   ],
   [
    "p",
    "Read the two dials in this order. The seat says whether a person can touch the AI at all. The permissions say which sections and actions they get. An AI permission that the seat forbids does nothing."
   ],
   [
    "h2",
    "Seats: the AI ceiling"
   ],
   [
    "callout",
    "tip",
    "A Power seat has no AI. No permission can give it back."
   ],
   [
    "p",
    "Every member holds one of two seats. This is the hard billing line, so only the workspace owner can move someone between them. A person whose seat has never been set counts as Max."
   ],
   [
    "table",
    [
     "Seat",
     "What it unlocks",
     "What it never gets"
    ],
    [
     [
      "**Max seat**",
      "AI chat, the agent, web and research, root-cause investigations, codebase analysis, plus all their data access",
      "Nothing — the ceiling is open"
     ],
     [
      "**Power seat**",
      "Data, the knowledge graph, dashboards, initiatives, reports, pages, live chat, calendar",
      "AI chat, investigations, codebase analysis — permanently"
     ]
    ]
   ],
   [
    "p",
    "The mechanism is short. Vernais takes the person's assigned permissions, then deletes the AI ones unless the seat is Max. In the code the seats are stored as `chat` (Max) and `power`."
   ],
   [
    "p",
    "You can see this in the permission editor. Every AI capability carries a `⚡ Max seat` tag. On a Power seat those three checkboxes are also greyed out, so you cannot tick them at all. If they were ticked before the seat changed, they stay stored and stop working."
   ],
   [
    "callout",
    "note",
    "A Power seat also loses the `Chat & AI` pane in Settings. Panes are hidden, not greyed out, so the person will not see an option they cannot use."
   ],
   [
    "h2",
    "Permissions: assigned per person"
   ],
   [
    "callout",
    "tip",
    "The owner ticks boxes for one human being at a time. There is no role to copy."
   ],
   [
    "p",
    "Open the `Team` section, find the person's row, then click the permissions link on it — it reads `N permissions · Manage`. A modal lists all 37 capabilities, grouped by section. Tick what that person needs and save. The list you save becomes their whole permission set."
   ],
   [
    "p",
    "Each section is gated by one right. Switch that right off and the section vanishes from their sidebar — no error message, no greyed-out button. The other rights inside a section hide an action rather than the section: turning off `Create initiatives` leaves Initiatives visible and takes the button away."
   ],
   [
    "h2",
    "The three tiers"
   ],
   [
    "p",
    "Each capability carries a tier. The tier tells you what the capability is, not who gets it."
   ],
   [
    "cols",
    [
     [
      "Baseline (20)",
      "Ordinary view and use rights. On for a brand-new member. The owner can switch any of them off for one person."
     ],
     [
      "AI (3)",
      "AI chat, root-cause investigations, and codebase analysis. Seat-gated: they work on a Max seat and never on a Power seat."
     ],
     [
      "Elevated (14)",
      "The manage and admin powers — edit products, connect tools, run the brain, manage the team, workspace settings, billing. Off by default. The owner grants them per person."
     ]
    ]
   ],
   [
    "p",
    "A new teammate you have not configured starts with baseline plus AI — 23 capabilities. On a Max seat they can chat on day one. On a Power seat the ceiling strips the AI three, leaving the 20 baseline rights."
   ],
   [
    "quote",
    "Their real access is the set the owner assigned, minus the AI rights their seat forbids."
   ],
   [
    "h2",
    "The permission catalog"
   ],
   [
    "p",
    "These are the 37 capabilities, grouped by section in the order the editor shows them."
   ],
   [
    "table",
    [
     "Capability",
     "Section",
     "Tier"
    ],
    [
     [
      "AI chat / agent / web / research",
      "AI Chat",
      "**AI**"
     ],
     [
      "Run root-cause investigations",
      "AI Chat",
      "**AI**"
     ],
     [
      "View the dashboard",
      "Dashboard",
      "**Baseline**"
     ],
     [
      "Your own task queue",
      "My Tasks",
      "**Baseline**"
     ],
     [
      "Your own inbox",
      "Inbox",
      "**Baseline**"
     ],
     [
      "View product details",
      "Products",
      "**Baseline**"
     ],
     [
      "Edit products + New product",
      "Products",
      "**Elevated**"
     ],
     [
      "View initiatives",
      "Initiatives",
      "**Baseline**"
     ],
     [
      "Create initiatives",
      "Initiatives",
      "**Baseline**"
     ],
     [
      "Edit initiatives you own/report",
      "Initiatives",
      "**Baseline**"
     ],
     [
      "Update your assigned task status",
      "Initiatives",
      "**Baseline**"
     ],
     [
      "Edit ANY initiative (override)",
      "Initiatives",
      "**Elevated**"
     ],
     [
      "Take Measure actions on any initiative",
      "Initiatives",
      "**Elevated**"
     ],
     [
      "View launch tracking",
      "Launches",
      "**Baseline**"
     ],
     [
      "Take a reading on any launch",
      "Launches",
      "**Elevated**"
     ],
     [
      "Use live chat (public + own private)",
      "Live Chat",
      "**Baseline**"
     ],
     [
      "Create / delete channels",
      "Live Chat",
      "**Elevated**"
     ],
     [
      "Create / view / edit pages per permission",
      "Pages",
      "**Baseline**"
     ],
     [
      "Use the calendar",
      "Calendar",
      "**Baseline**"
     ],
     [
      "Browse the KG data / graph",
      "Data",
      "**Baseline**"
     ],
     [
      "Add a new node",
      "Data",
      "**Elevated**"
     ],
     [
      "View reports",
      "Reports",
      "**Baseline**"
     ],
     [
      "Update any report",
      "Reports",
      "**Elevated**"
     ],
     [
      "See the member list",
      "Team",
      "**Baseline**"
     ],
     [
      "Invite / remove / seat / permissions",
      "Team",
      "**Elevated**"
     ],
     [
      "See public workspace activity",
      "Activity",
      "**Baseline**"
     ],
     [
      "Connect / sync / disconnect / purge",
      "Integrations",
      "**Elevated**"
     ],
     [
      "Run the AI Brain manually",
      "Integrations",
      "**Elevated**"
     ],
     [
      "Analyze approved or user-provided codebases",
      "Codebase",
      "**AI**"
     ],
     [
      "Choose the GitHub repo for technical task analysis",
      "Codebase",
      "**Elevated**"
     ],
     [
      "See all members' files + who uploaded",
      "Storage",
      "**Elevated**"
     ],
     [
      "See your own upload usage",
      "Storage",
      "**Baseline**"
     ],
     [
      "See your own seat",
      "Billing",
      "**Baseline**"
     ],
     [
      "Manage plan / payment",
      "Billing",
      "**Elevated**"
     ],
     [
      "Workspace settings / members / invites",
      "Settings",
      "**Elevated**"
     ],
     [
      "Your own personal settings",
      "Settings",
      "**Baseline** · always on"
     ],
     [
      "Help & docs",
      "Help",
      "**Baseline**"
     ]
    ]
   ],
   [
    "callout",
    "note",
    "`Your own personal settings` can never be switched off, by anyone. It is how a person reaches their profile and signs out. Tightening permissions can never trap a teammate with no way out."
   ],
   [
    "p",
    "One pairing is worth knowing. Any initiative capability quietly adds `View initiatives` when you save, because you cannot act on what you cannot see."
   ],
   [
    "h2",
    "What the owner can always do"
   ],
   [
    "p",
    "The owner is the person who created the workspace. That is permanent — there is no way to hand ownership to someone else."
   ],
   [
    "list",
    [
     "**Hold every permission.** All 37, always. The owner cannot be locked out.",
     "**Stay uneditable.** Nobody can change the owner's own permissions, including the owner.",
     "**Change any seat.** Moving a person between Max and Power is owner-only, because the seat is the billing ceiling.",
     "**Grant anything.** The owner is not bounded by their own set the way a delegate is.",
     "**Delete the workspace.** An owner cannot leave a workspace. Deleting it is the only exit."
    ]
   ],
   [
    "callout",
    "accent",
    "You can delegate the roster. Grant `Invite / remove / seat / permissions` and that person can invite, remove and set permissions for everyone else. Three limits still hold. They cannot edit their own permissions. They cannot grant a right they do not hold themselves. And despite the word `seat` in that label, they cannot change a seat — that stays with the owner."
   ],
   [
    "h2",
    "Limits"
   ],
   [
    "limit",
    [
     [
      "A Power seat can never use AI chat, investigations, or codebase analysis",
      "The ceiling holds for as long as the seat does. Moving the person to a Max seat lifts it",
      "Ask the owner to change it in `Team` → the person's row → the `Seat` dropdown"
     ],
     [
      "A delegate can only grant permissions they hold themselves",
      "The check runs on every save, against their own effective set",
      "Have the owner grant them that permission first, or have the owner make the change directly"
     ],
     [
      "The owner's permission set cannot be edited",
      "Fixed for the life of the workspace; ownership does not transfer",
      "Grant a trusted teammate `Invite / remove / seat / permissions` and the elevated rights they need"
     ],
     [
      "Nobody can switch off a person's own personal settings",
      "Locked on in the editor and forced on at save",
      "To cut someone's access, remove them from the workspace instead"
     ]
    ]
   ],
   [
    "h2",
    "When someone cannot see a section"
   ],
   [
    "p",
    "Sections are hidden rather than disabled, so there is no error message to read. Check in this order — it is the same order the code checks."
   ],
   [
    "list",
    [
     "**Seat first.** If the whole Chat section is missing, look at their seat. A Power seat strips AI chat, investigations and codebase analysis together, and no permission will fix it.",
     "**Permission second.** Open their row in `Team` and click `Manage`. A section disappears when its gate right is off — `View initiatives` for Initiatives, `Browse the KG data / graph` for Data, `View reports` for Reports.",
     "**Then the pane.** Settings panes follow the same rule. `Members & permissions` and `Invitations` need team management, `General` and `Workflows` need workspace settings, `Codebase` needs the repo-choosing right, and `Chat & AI` needs AI chat."
    ]
   ],
   [
    "faq",
    [
     [
      "AI chat is ticked for this person, so why can't they use it?",
      "Check their seat. On a Power seat the ticked AI rights are stored but stripped when Vernais evaluates access, so they do nothing. Move the person to a Max seat from the `Seat` dropdown on their row in `Team`."
     ],
     [
      "Can I give someone the same access as a teammate?",
      "Not by copying a role — there are none. Open both rows in the permission editor and match the ticks. Each section has an `Enable all` shortcut."
     ],
     [
      "Can I transfer the workspace to someone else?",
      "No. The creator is the owner permanently. The closest option is granting them the elevated permissions they need, including team management."
     ]
    ]
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "manage-your-team",
      "Manage your team"
     ],
     [
      "workspaces-and-privacy",
      "Workspaces and privacy"
     ],
     [
      "limits-and-caps",
      "Limits and caps"
     ],
     [
      "get-into-vernais",
      "Get into Vernais"
     ]
    ]
   ]
  ]
 },
 "workspaces-and-privacy": {
  "title": "What the AI can see",
  "lede": "A workspace is a wall. Here is exactly what sits on each side of it, and why your new one opened empty.",
  "kind": "explanation",
  "read": "6 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "One constraint shapes most of what follows: when Vernais answers from your connected data, every claim has to trace back to a record it can point at. It will not invent a cause. A question it cannot ground in your data returns nothing rather than a guess. Questions about the outside world, or about general knowledge, it answers like any good assistant — and tells you which world the answer came from."
   ],
   [
    "p",
    "So \"what can the AI see?\" has an exact answer. It sees the records in the workspace you are in right now. Not your account. Not the workspace you were in this morning. This page maps that line."
   ],
   [
    "h2",
    "What a workspace actually is"
   ],
   [
    "callout",
    "tip",
    "A workspace is two private databases, and Vernais builds them empty."
   ],
   [
    "p",
    "When you create a workspace, Vernais creates two databases named after it. One holds your working data: chats, initiatives, files, activity. The other holds the knowledge graph. It copies the shape of the global setup — the table names and the columns — and copies none of the contents."
   ],
   [
    "p",
    "That matters more than it sounds. A second workspace is not a view, a filter, or a folder. It is a separate store. Data cannot leak across it, because a query run in one workspace never names the other database at all."
   ],
   [
    "callout",
    "warn",
    "Deleting a workspace drops both of its databases. The chats, the graph, the initiatives and the activity go with it, for everyone in it, with no undo. Only the workspace owner can do it."
   ],
   [
    "h2",
    "What stays inside one workspace"
   ],
   [
    "callout",
    "tip",
    "If your team's work produced it, it stops at the workspace line."
   ],
   [
    "table",
    [
     "What",
     "What that means"
    ],
    [
     [
      "**Knowledge graph**",
      "Every record the AI learned from, and the entities and topics built on top. The AI Brain writes into the workspace you ran it in, and nowhere else."
     ],
     [
      "**Chats**",
      "Threads and messages live in that workspace's database."
     ],
     [
      "**Memory**",
      "What the AI picks up about your work is written to the active workspace. It does not ride along with your account."
     ],
     [
      "**Initiatives**",
      "The problems you are working, with their hypotheses, evidence and tasks."
     ],
     [
      "**Activity log**",
      "Who did what. Each workspace keeps its own feed."
     ],
     [
      "**Files**",
      "Uploads and folders in Storage."
     ],
     [
      "**Tool connections**",
      "The credentials, and whether a tool reads as connected. Most people expect this one to be shared. It is not."
     ]
    ]
   ],
   [
    "p",
    "Memory deserves a second look, because it surprises people who use two workspaces. Tell the AI something useful in one workspace and it writes that to that workspace's database. Ask about it from another workspace and it has no idea. The write refuses to run at all if no workspace is active, rather than fall back to a shared store. See [[what-it-knows-about-you|What it knows about you]]."
   ],
   [
    "h2",
    "You connect each tool again in every workspace"
   ],
   [
    "callout",
    "tip",
    "A connection belongs to a workspace, not to your account."
   ],
   [
    "p",
    "This is the one that catches people, because the tool list looks shared. The catalog is global: every workspace shows the same set of supported tools, with the same logos. The connection is not. Each connection record carries the id of the workspace that made it, and every screen filters to your workspace before it draws a single card."
   ],
   [
    "p",
    "So a tool you connected last week in one workspace reads as not connected in the next one. The credentials do not travel, and the records they pulled do not travel either. A second workspace means connecting the tools again, syncing them, and running the AI Brain there. See [[connect-a-tool|Connect a tool]] and [[build-the-graph|Build the graph]]."
   ],
   [
    "callout",
    "accent",
    "Splitting into separate workspaces is not always right. Each one is another set of tools to connect, another sync, and another Brain run — and no single question can ever reach across two of them. The test: if you would ever want one investigation to read both sets of data, they belong in one workspace."
   ],
   [
    "h2",
    "Switching workspaces changes every answer"
   ],
   [
    "callout",
    "tip",
    "Check which workspace you are in before you trust a number."
   ],
   [
    "p",
    "Switching re-points the whole app. Every section drops what it was holding and re-fetches from the new workspace's databases. The AI does the same. An investigation, a data lookup, or a chat question runs against the workspace that is active when you press send."
   ],
   [
    "p",
    "The honest consequence: the same question can give two different answers in two workspaces, and both are correct. One workspace has Stripe and Sentry synced. The other has nothing yet. The second one says it has no evidence, which is the right answer for the data in front of it. See [[no-evidence|When it finds no evidence]]."
   ],
   [
    "h2",
    "What the line does not cover"
   ],
   [
    "p",
    "Three things sit outside the workspace, and knowing which is which saves a lot of confusion."
   ],
   [
    "list",
    [
     "**Your account** — your name, avatar, password and signed-in devices belong to you, across every workspace you are in.",
     "**The tool catalog** — the list of supported tools is the same everywhere. Only the connections are scoped.",
     "**General knowledge and the web** — a workspace walls off your data, not the AI's ability to think. It will still explain a concept or search the web, and it tells you the answer came from there and not from your records."
    ]
   ],
   [
    "limit",
    [
     [
      "A question can only reach one workspace's data.",
      "The workspace that is active when you send it.",
      "Switch workspaces and ask again, or keep tools that belong together in one workspace."
     ],
     [
      "Signed in with no workspace, every data screen refuses to load.",
      "Clears the moment you create or join one.",
      "Create a workspace, or ask a teammate for an invite."
     ],
     [
      "Running the AI Brain needs a permission that is off by default.",
      "The workspace owner turns it on per person.",
      "Ask the owner for it, or ask someone who already has it to run the Brain for this workspace."
     ]
    ]
   ],
   [
    "h2",
    "Common questions"
   ],
   [
    "faq",
    [
     [
      "Why is my new workspace empty?",
      "Because Vernais built it empty on purpose. It copies the shape of the databases and none of the contents, so nothing from your other workspaces can appear in it. Connect your tools here, sync them, then run the AI Brain from Integrations to fill the graph."
     ],
     [
      "Why does it say a tool is connected when I never connected it here?",
      "Someone else on your team connected it in this workspace. Connections belong to the workspace, not to the person who made them, so a teammate's work shows up as connected for everyone in it. If you expected it to be connected because you set it up in a different workspace, that is not how it works — connect it again here."
     ],
     [
      "I switched workspaces and the AI forgot what I told it. Is that a bug?",
      "No, that is the wall doing its job. Memory is written into the workspace that was active at the time, so it does not follow you across. Tell it again in this workspace, or move the work into one shared workspace."
     ],
     [
      "Can I ask one question that spans two of my workspaces?",
      "No. An investigation reads one workspace's knowledge graph, and there is no way to join two. If two sets of data need to be compared, connect both sets of tools inside a single workspace and run the AI Brain there."
     ]
    ]
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "connect-a-tool",
      "Connect a tool"
     ],
     [
      "build-the-graph",
      "Build the graph"
     ],
     [
      "permissions-and-seats",
      "Permissions and seats"
     ],
     [
      "what-it-knows-about-you",
      "What it knows about you"
     ]
    ]
   ]
  ]
 },
 "see-who-did-what": {
  "title": "See who did what",
  "lede": "The Activity log answers one question: who did what in this workspace, and when. Every entry is timestamped, and no code path edits or deletes one.",
  "kind": "how-to",
  "read": "4 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "h2",
    "What the activity log is"
   ],
   [
    "p",
    "Vernais writes an entry each time someone changes the workspace. Creating an initiative. Connecting a tool. Running the Brain. Each entry holds the actor, the action, the time, and the thing it touched. The log is append-only. The code inserts entries and nothing else — there is no update path, no delete path, and no button that edits one. What you read is what happened."
   ],
   [
    "callout",
    "tip",
    "The log records that an action happened, not the content it produced."
   ],
   [
    "h2",
    "What gets logged"
   ],
   [
    "table",
    [
     "Type",
     "What triggers an entry",
     "Who can see it"
    ],
    [
     [
      "Initiatives",
      "Create or delete one, reassign the owner, lock a metric, anchor a hypothesis, pick a solution, attach a file",
      "Everyone"
     ],
     [
      "Act tasks",
      "Start Act, create or move a task, file a bug, merge a branch, scan Sentry",
      "You only"
     ],
     [
      "Products",
      "Create or delete a product",
      "Everyone"
     ],
     [
      "Pages",
      "Create, edit or delete a page or folder",
      "Everyone for public pages. You only for the rest."
     ],
     [
      "Investigations",
      "Start an investigation",
      "You only"
     ],
     [
      "Integrations",
      "Connect, sync, disconnect, purge, change settings or a webhook",
      "Owner and team managers"
     ],
     [
      "Data",
      "Run the AI Brain pipeline",
      "Owner and team managers"
     ],
     [
      "Web scrapes",
      "Start a scrape",
      "Owner and team managers"
     ],
     [
      "Workspace",
      "Create, join, rename, leave, regenerate the invite code",
      "Owner and team managers"
     ],
     [
      "Team",
      "Change a role or seat, edit permissions, invite or remove a member",
      "Owner and team managers"
     ],
     [
      "Storage",
      "Upload a file, create or delete a folder",
      "You only"
     ],
     [
      "Live chat",
      "Create or delete a channel",
      "You only"
     ],
     [
      "Account",
      "Sign in or out, change your password or email",
      "You only, always"
     ]
    ]
   ],
   [
    "p",
    "Chat writes no entry at all. Asking the AI a question logs nothing, and no message text is stored here. Elsewhere the entry names the thing, not the work inside it. A page entry names the page, never its body. An integration entry names the tool, never the records it pulled. Two entries do carry your words. An investigation stores its question, and a scrape stores its query. Both sit in the detail line, capped at 600 characters."
   ],
   [
    "h2",
    "Who sees what"
   ],
   [
    "cols",
    [
     [
      "Everyone",
      "Shared work on shared objects — initiatives, products, reports, public pages. Any member with the Activity permission reads these. That permission is baseline, so every role has it."
     ],
     [
      "You only",
      "The default. An action lands here unless the code marks it shared or management. Your logins, uploads and investigations are yours alone. Account entries stay private even from the owner."
     ],
     [
      "Owner and team managers",
      "The control plane — workspace, team, integrations, Brain runs, scrapes, codebase. A platform admin, the workspace owner, or anyone with Manage team reads these."
     ],
     [
      "Attendees only",
      "A meeting transcript entry reaches the people on that invite and nobody else. It stays out of everyone else's counts too."
     ]
    ]
   ],
   [
    "callout",
    "tip",
    "Visibility follows the action, not the type — an Act task is typed Initiatives but stays private to you."
   ],
   [
    "h2",
    "Find an event"
   ],
   [
    "steps",
    [
     [
      "Search by person, action or target",
      "The box matches the entry title, the detail line, the actor's name and the target label. It waits 280ms after you stop typing, then runs. It does not match the action id or the meta chips."
     ],
     [
      "Narrow by type",
      "The dropdown beside the search box lists only the types your workspace has, each with its own count."
     ],
     [
      "Read the day and time",
      "The When column carries a day label — Today, Yesterday, a weekday, then a date — next to a relative time. Hover it for the full timestamp."
     ],
     [
      "Open the row",
      "Click any row. A drawer shows the actor, action, detail, type, target id and the exact time. Meta values land here too, like a scrape's page count and intensity."
     ],
     [
      "Load more",
      "The feed starts at 40 events and appends 40 at a time."
     ]
    ]
   ],
   [
    "callout",
    "accent",
    "Reach for the type filter when you are surveying — 'what changed in integrations this week'. It gives you a clean, countable slice, and it runs in the database rather than over the rows on screen. The counter-case: when you know a name or a phrase, search lands on the row in one step. A type guess can send you to the wrong slice. Report events, for instance, sit under Other. Test: can you name the type without thinking? Filter. If not, search."
   ],
   [
    "h2",
    "The three numbers at the top"
   ],
   [
    "cols",
    [
     [
      "Events",
      "Every event in this workspace you are allowed to see, across all pages. The type filter and the search do not change it."
     ],
     [
      "People",
      "Distinct actors among the rows loaded right now — not across the whole log. Load more raises it."
     ],
     [
      "Last activity",
      "How long ago the newest loaded event happened."
     ]
    ]
   ],
   [
    "h2",
    "Where the log stops"
   ],
   [
    "limit",
    [
     [
      "The feed reads the newest 20,000 matching events",
      "Paging works inside that window. Older events are not reachable by clicking Load more.",
      "Filter by type or search first. Both run in the database before the window is cut, so a narrow query reaches much further back."
     ],
     [
      "One page returns at most 500 events",
      "The screen asks for 40, and appends 40 per click.",
      "Ask an admin for a bigger page if you are auditing in bulk."
     ],
     [
      "Export log does not export",
      "The button reloads the feed. Nothing downloads.",
      "Copy what you need from the row drawer."
     ],
     [
      "Report and codebase events have no filter option",
      "They fall under the Other type, and the dropdown does not offer them.",
      "Search the report or repo name, or page through All activity."
     ],
     [
      "A failed write is dropped, not retried",
      "Each entry is inserted on a background thread, so logging never slows your action down. If the database rejects the insert, your action still succeeds and the entry never appears.",
      "Treat the log as a strong record of work, not as a compliance guarantee."
     ]
    ]
   ],
   [
    "faq",
    [
     [
      "Does switching workspace switch the log?",
      "Yes. Each entry is written into the active workspace's own database, and the feed reads that same database. A workspace shows only its own events. There is no combined view across workspaces."
     ],
     [
      "Can anyone edit or delete an entry?",
      "No. The code only inserts. No path updates or removes an event, and no screen offers it."
     ],
     [
      "Why can't I see my teammate's sign-ins?",
      "Account events are private to the person who did them. That holds for the workspace owner too."
     ],
     [
      "Why did the feed drop back to 40 rows?",
      "It refreshes itself every 30 seconds while the tab is visible, and a refresh reloads the first page. Click Load more again after it runs."
     ],
     [
      "Can I turn the log off?",
      "An admin can switch recording off for the whole deployment. Entries already written stay, and stay readable."
     ]
    ]
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "workspaces-and-privacy",
      "What the AI can see"
     ],
     [
      "permissions-and-seats",
      "Permissions and seats"
     ],
     [
      "manage-your-team",
      "Invite and manage your team"
     ],
     [
      "track-your-own-work",
      "Find the work assigned to you"
     ],
     [
      "limits-and-caps",
      "Limits and caps"
     ]
    ]
   ]
  ]
 },
 "supported-tools": {
  "title": "Supported tools",
  "lede": "The 18 tools Vernais connects to, what each one brings in, and which four carry the event data a why question needs.",
  "kind": "reference",
  "read": "5 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "h2",
    "The 18 tools"
   ],
   [
    "callout",
    "tip",
    "If your tool is in this table, Vernais can read it. If it is not, there is no way to add it today."
   ],
   [
    "p",
    "The catalog is fixed at 18 tools and 72 streams. A `stream` is one kind of record a tool hands over — Stripe has charges, refunds and invoices; Jira has issues, projects and users. You turn each stream on or off yourself."
   ],
   [
    "p",
    "The four tools that carry event telemetry are listed first. The rest follow in alphabetical order."
   ],
   [
    "table",
    [
     "Tool",
     "What it brings in",
     "Event telemetry?"
    ],
    [
     [
      "Amplitude",
      "Product events, cohorts",
      "Yes"
     ],
     [
      "Mixpanel",
      "Product events, user profiles",
      "Yes"
     ],
     [
      "PostHog",
      "Product events, insights, persons",
      "Yes"
     ],
     [
      "Stripe",
      "Charges, refunds, invoices, payment intents, subscriptions, customers, products",
      "Yes"
     ],
     [
      "Confluence",
      "Spaces, pages, blog posts, attachments",
      "No"
     ],
     [
      "Datadog",
      "Events, incidents, monitors, dashboards",
      "No"
     ],
     [
      "Figma",
      "Team projects, project files, file comments, your account",
      "No"
     ],
     [
      "GitHub",
      "Repositories, commits, issues, pull requests, releases, workflow runs",
      "No"
     ],
     [
      "GitLab",
      "Projects, issues, merge requests, pipelines, users",
      "No"
     ],
     [
      "Google Drive",
      "Drives, files",
      "No"
     ],
     [
      "Intercom",
      "Conversations, contacts, companies, admins, tags",
      "No"
     ],
     [
      "Jira",
      "Issues, projects, users",
      "No"
     ],
     [
      "Linear",
      "Issues, projects, teams, comments, users",
      "No"
     ],
     [
      "MS Teams",
      "Teams, channels, channel messages, users",
      "No"
     ],
     [
      "Notion",
      "Databases, pages, users",
      "No"
     ],
     [
      "Sentry",
      "Issues, releases, projects, organizations",
      "No"
     ],
     [
      "Slack",
      "Channels, messages, files, users, team info",
      "No"
     ],
     [
      "Zendesk",
      "Tickets, users, organizations, groups",
      "No"
     ]
    ]
   ],
   [
    "p",
    "Each tool asks for its own credentials. Stripe wants one secret key. Jira wants a subdomain, an email and an API token. The connect form shows only the fields that tool needs, and it ships with a `How to get these credentials` guide. See [[connect-a-tool|Connect a tool]]."
   ],
   [
    "h2",
    "What the telemetry column means"
   ],
   [
    "callout",
    "tip",
    "Event telemetry is a record of one thing happening to one user at one moment — a purchase, a failed checkout, a charge."
   ],
   [
    "p",
    "Four tools carry it: Amplitude, Mixpanel, PostHog and Stripe. That is what lets Vernais answer a checkout question with a success-versus-failure split — how many went through, how many did not — instead of \"there are some tickets about checkout\"."
   ],
   [
    "p",
    "The tool's name is not what decides this. Vernais opens each record and checks it. Does the record have a specific event name, not a generic one like `event` or `log`? Can a real time be read out of its own fields? Does it come from a product-analytics tool, or is it a payment with a transaction shape? A record that fails any of those checks is not counted as an event."
   ],
   [
    "p",
    "Your other tools still count for plenty. A Sentry issue, a Jira ticket, a Slack thread — these are evidence, and an investigation quotes them by name. They are not counted in the success-versus-failure math. The code says it plainly: a record can be qualitative evidence without being valid business telemetry."
   ],
   [
    "p",
    "This is why naming the right tool matters when you ask why something is happening. Name Mixpanel or Stripe and you get numbers moving over time. Name only Jira and you get the discussion about the numbers. See [[find-a-root-cause|Find a root cause]]."
   ],
   [
    "try",
    "why are mixpanel and stripe checkouts failing since the v2.2.1 release?"
   ],
   [
    "callout",
    "accent",
    "Skip the telemetry tools when your question has no number in it. \"What did we decide about the refund policy?\" lives in Slack and Notion, and Stripe has nothing to say about it. The test: can you picture a number moving? If not, you want records, not events."
   ],
   [
    "h2",
    "Words that mean more than one tool"
   ],
   [
    "callout",
    "tip",
    "Some everyday plurals fan out to a fixed set of tools, so a question you thought was about one tool quietly covers three."
   ],
   [
    "table",
    [
     "You type",
     "Vernais reads it as"
    ],
    [
     [
      "tickets",
      "Zendesk, Intercom, Jira"
     ],
     [
      "errors",
      "Sentry, Datadog"
     ],
     [
      "exceptions",
      "Sentry"
     ],
     [
      "docs",
      "Notion, Confluence, Google Drive"
     ],
     [
      "analytics",
      "Amplitude, Mixpanel, PostHog"
     ],
     [
      "PRs, pull requests",
      "GitHub, GitLab"
     ],
     [
      "messages",
      "Slack, MS Teams"
     ],
     [
      "charges, payments",
      "Stripe"
     ],
     [
      "designs",
      "Figma"
     ]
    ]
   ],
   [
    "p",
    "\"How many tickets do we have?\" is a three-tool question. If you meant one, name it. The fan-out is trimmed to the tools that actually hold data in your workspace, so a group word covering a tool you never connected quietly narrows to the ones you did. More on phrasing in [[ask-a-data-question|Ask a data question]]."
   ],
   [
    "h2",
    "What one sync brings in"
   ],
   [
    "callout",
    "tip",
    "A sync is a capped pull, not a full history download."
   ],
   [
    "limit",
    [
     [
      "A live sync stops at 2,000 records per stream",
      "Also 20 pages per stream, and each request times out at 20 seconds",
      "Point the tool's webhook at Vernais so new records arrive as they happen — see [[stream-data-in-live|Stream data in live]]"
     ],
     [
      "Amplitude and Mixpanel exports cover the last 30 days",
      "The window is fixed and does not reach further back",
      "Set an auto-sync interval on those two in the Settings tab, so each window is stored before it ages out"
     ],
     [
      "A field marked `doc` may never carry a value",
      "It comes from the vendor's published schema, and nothing matching it has been seen in your records",
      "Sync once with every field on, then keep the fields whose fill-rate bar shows they actually arrive"
     ]
    ]
   ],
   [
    "p",
    "The field tree in the Field mapping tab merges two sources. Fields found in your own stored records show a fill-rate bar. Fields the vendor documents but that have never appeared in your data show a `doc` badge instead. Before a first sync you see only the documented set, and for some streams that set is empty."
   ],
   [
    "callout",
    "note",
    "Syncing stores records. It does not make them answerable. The knowledge graph is a separate build, and the first one is manual. See [[build-the-graph|Build the graph]]."
   ],
   [
    "h2",
    "Streams that need a parent record"
   ],
   [
    "p",
    "A few streams hang off a parent — a repo, a project, a team, a channel or a file. Vernais cannot pick that parent for you yet, so these streams do not pull from a live connection today."
   ],
   [
    "list",
    [
     "**GitHub** — commits, releases, workflow runs (each needs a repository)",
     "**GitLab** — pipelines (needs a project)",
     "**Slack** — messages (needs a channel)",
     "**MS Teams** — channels, channel messages (need a team or a channel)",
     "**Figma** — team projects, project files, file comments (need a team, project or file)"
    ]
   ],
   [
    "callout",
    "note",
    "The rest of the run still succeeds. Open the Logs tab and expand a run to see which single stream stopped and why."
   ],
   [
    "h2",
    "The catalog is shared, your data is not"
   ],
   [
    "callout",
    "tip",
    "The same 18 cards appear in every workspace; everything behind them is per-workspace."
   ],
   [
    "p",
    "Credentials, stream choices, field choices and every synced record live inside one workspace's own database. Open a new workspace and you see the same 18 tools with nothing connected and zero records. Connecting Stripe in one workspace does not connect it in another."
   ],
   [
    "callout",
    "note",
    "Integrations is an elevated section and it is off for new people by default. The workspace owner grants it per person. Without that grant, a teammate does not see Integrations in the nav at all. See [[permissions-and-seats|Permissions and seats]]."
   ],
   [
    "h2",
    "Questions we get"
   ],
   [
    "faq",
    [
     [
      "Our tool isn't on the list. Can you add it?",
      "The catalog is fixed at these 18. There is no custom connector and no public API to build one with. To bring outside content in, attach a file to a chat message or run a web scrape."
     ],
     [
      "Sentry holds all our errors. Why isn't that event telemetry?",
      "Vernais counts events only from product-analytics and payments tools. A Sentry issue is still evidence, and an investigation will cite it by name. It is not counted in the success-versus-failure totals."
     ],
     [
      "Do I have to turn on every stream?",
      "No, and you should not. Turn off streams you will never ask about — syncs get faster and the graph stays focused. You can turn one back on and re-sync at any time."
     ]
    ]
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "connect-a-tool",
      "Connect a tool"
     ],
     [
      "build-the-graph",
      "Build the graph"
     ],
     [
      "find-a-root-cause",
      "Find a root cause"
     ],
     [
      "ask-a-data-question",
      "Ask a data question"
     ]
    ]
   ]
  ]
 },
 "limits-and-caps": {
  "title": "Limits and caps",
  "lede": "Every cap in one place: the number, the boundary that resets it, and what to do instead.",
  "kind": "reference",
  "read": "6 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "One constraint shapes most of what follows: when Vernais answers from your connected data, every claim has to trace back to a record it can point at. It will not invent a cause. A question it cannot ground in your data returns nothing rather than a guess. Questions about the outside world, or about general knowledge, it answers like any good assistant — and tells you which world the answer came from."
   ],
   [
    "p",
    "That is why the caps below exist, and why almost none of them hide anything from you. When a cap bites, the answer says so on its face. Link to this page from your own notes instead of copying the numbers — numbers move, and a copied number rots quietly."
   ],
   [
    "h2",
    "Answers in chat"
   ],
   [
    "callout",
    "tip",
    "Ask for a count when you want a total. Never add up the rows on your screen."
   ],
   [
    "limit",
    [
     [
      "Record list: 20 shown, 50 maximum",
      "The cap is on the list, not on the total. The total is counted over the whole matching set, not over the rows you see. Asking for 200 returns 50.",
      "Read the total it reports. If you want the records themselves, ask for the latest few and read those."
     ],
     [
      "Subject search: a relevance pool of about 120 records",
      "Describing a subject (`issues about promo codes`) ranks by meaning against a recall pool first, then filters it. So that total covers the pool. A search filtered by tool, stream or field skips the pool and its total covers every record.",
      "For a total you can bank on, name the tool, stream or field value instead of describing a theme."
     ],
     [
      "Cross-tool search: about 5 records per tool, 40 merged",
      "Each tool's count is still taken over that tool's whole match set. Only the merged rows are a sample.",
      "Use the per-tool counts and the grand total it prints. Tallying rows here is the most common way to get a wrong number."
     ],
     [
      "Sample record: 5 records by default",
      "A sample exists to teach you real field names, not to answer a question.",
      "Once you can see the true field names, ask for a count or a filtered search."
     ],
     [
      "Breakdown: top 12 values by default",
      "Everything past the top 12 collapses into a line reading `(+N more across M other values)`, and records missing that field are counted on their own line.",
      "Narrow to one tool or one stream, then ask again."
     ],
     [
      "Outcome split: top 500 distinct values classified",
      "The tail is reported to you as `N events beyond the top values went unclassified`.",
      "Narrow the slice. The unclassified note is how you know it mattered."
     ],
     [
      "Distinct field values: 40 values by default",
      "Sorted by count, so you get the 40 most common.",
      "Ask for a breakdown by that field if you need the long tail."
     ],
     [
      "Dated count: 20,000 records inspected",
      "A count with no date range is a true database count and is exact. A date range is the one filter that cannot run inside the database, so it forces a record-by-record read, which stops here.",
      "If you see `scan capped ... count may be a lower bound`, treat the number as a floor. Name the tool or the stream and ask again."
     ]
    ]
   ],
   [
    "callout",
    "note",
    "Every number arrives with the filter that produced it, like `count = 200 matching [integrations=['stripe']]`. Read that recipe before you trust the number. A right-looking answer to the wrong question looks exactly like a right answer."
   ],
   [
    "callout",
    "accent",
    "The counter-case: if you only want to eyeball a handful of real examples, the list cap costs you nothing. The test — are you about to count what you see, or read what you see?"
   ],
   [
    "h2",
    "Investigations"
   ],
   [
    "callout",
    "tip",
    "A root-cause run takes a few minutes. Give it a narrow subject and it has less ground to cover."
   ],
   [
    "limit",
    [
     [
      "Investigation: a 300-second wall-clock budget",
      "Checked before each model call, so a stalled run halts instead of hanging. Healthy runs finish well inside it. When the run reaches the answer stage the deadline extends, so work that is nearly done is not thrown away.",
      "Ask about one subject and one window. A narrower question is a faster question and usually a better one."
     ],
     [
      "A run that blows the budget stops",
      "It halts and says so, naming roughly how long it ran. It never ships a weaker answer dressed up as a real one, and it fabricates nothing.",
      "Try again in a moment — the halt is usually a busy model endpoint, not your question."
     ]
    ]
   ],
   [
    "h2",
    "Web search, deep research, and scraping"
   ],
   [
    "callout",
    "tip",
    "Scraping saves pages for later. Searching answers you now and keeps nothing. Pick the one that matches what you want to still have tomorrow."
   ],
   [
    "limit",
    [
     [
      "Deep research: 240 seconds",
      "One wall clock for the whole run. Up to 10 research agents, across at most 3 waves.",
      "Ask a narrower question. One sharp angle beats a broad sweep that runs out of clock."
     ],
     [
      "Scrape pages: 50 per site",
      "`All pages` is not infinite — it clamps to 50, and any number you type is bounded to 50 as well.",
      "Scrape the sites that matter in separate runs."
     ],
     [
      "Scrape seed sites: 300 URLs",
      "Applied when the scrape starts, after the source search finds sites.",
      "Higher intensity finds more sites, but 300 still holds. Name a concrete subject so the sites it finds are the right ones."
     ],
     [
      "One scrape at a time",
      "A second one is refused while the first runs. The next can start when the running one finishes or you stop it.",
      "Press `Stop` in the `Web scrape` panel. Everything collected so far is kept and stays searchable."
     ],
     [
      "Scrape setup: 1 hour to answer",
      "The two-question setup — pages per site, then search intensity — remembers your place for an hour, then drops it.",
      "Turn on `AI Web scraping` and send your topic again. It restarts from the first question."
     ],
     [
      "Scrape source-searches and starts: 20 each per 5 minutes",
      "Counted per workspace.",
      "Wait it out. Re-running the same source search rarely finds different sites."
     ]
    ]
   ],
   [
    "h2",
    "Connecting and syncing a tool"
   ],
   [
    "callout",
    "tip",
    "A sync is a top-up, not a full history download. Run it more often rather than expecting one run to fetch everything."
   ],
   [
    "limit",
    [
     [
      "Live sync: 20 pages or 2,000 records per stream",
      "Per run, per stream, whichever it hits first, with a 20-second ceiling on each request to the tool.",
      "Sync again to pick up more, or switch off streams you do not need so the run spends its budget where it counts."
     ],
     [
      "Analytics export window: 30 days",
      "A sync of Amplitude or Mixpanel asks their export APIs for the last 30 days. That window is Vernais's own choice, not a limit those tools impose.",
      "Put those tools on a schedule in the `Settings` tab. The window then rolls forward on its own."
     ],
     [
      "Field discovery: about 400 records sampled",
      "Fill rates and the `doc` badge come from that sample, not from every record you hold.",
      "A genuinely rare field can read 0%. Tick it anyway — your selection does not depend on the sample."
     ],
     [
      "Events tab: 100 records a page",
      "The page defaults to 40.",
      "Filter by stream or search by id instead of paging through."
     ],
     [
      "One sync per connection at a time",
      "A second sync while one runs is refused, not queued. A manual click landing on a scheduled run hits this.",
      "Wait for the run to land. The `Logs` tab shows exactly when it did."
     ],
     [
      "Integration changes: 30 per minute, per person",
      "Each kind of change keeps its own budget — connect, test, sync, settings, field selection, webhooks, disconnect and purge are counted separately.",
      "Pause for a minute. Everything already saved is safe."
     ]
    ]
   ],
   [
    "h2",
    "Inbound webhooks"
   ],
   [
    "callout",
    "tip",
    "Batch your events into fewer, fuller deliveries. Every cap here rewards that."
   ],
   [
    "limit",
    [
     [
      "Webhook body: 1 MB",
      "Per delivery. A bigger body is rejected with a 413 before it is parsed.",
      "Split the payload across more deliveries."
     ],
     [
      "Webhook events: 500 per delivery",
      "A JSON array is accepted; a bare object counts as one event. Events past the 500th are dropped without an error.",
      "Keep each POST under 500 events."
     ],
     [
      "Webhook deliveries: 120 per minute",
      "Counted per sending IP and again per connection.",
      "Batch more events into each delivery instead of sending more of them."
     ]
    ]
   ],
   [
    "h2",
    "Files, pages, and tagging"
   ],
   [
    "callout",
    "tip",
    "If a file is too big, the part you care about is usually a page or two of it. Paste that."
   ],
   [
    "limit",
    [
     [
      "File upload: 25 MB",
      "Per file, in chat and in live chat alike. Over it you get `file too large` with the size it saw.",
      "Split the file, or paste the section that matters into the message."
     ],
     [
      "Initiative tags: 8 per message",
      "Extra picks past the eighth are dropped without warning.",
      "Tag only the initiatives the message genuinely bears on. Eight is already generous."
     ],
     [
      "Link previews: 60 per minute, per person",
      "Each preview is a live fetch of the page.",
      "Wait a moment. The link itself still posts and still works."
     ]
    ]
   ],
   [
    "h2",
    "Seats, workspaces, and people"
   ],
   [
    "callout",
    "tip",
    "A seat is a billing ceiling. Permissions live inside it — they cannot lift it."
   ],
   [
    "limit",
    [
     [
      "Seats: 1 on Starter, 50 on Growth, 100 on Build, unlimited on Enterprise",
      "Counted across every workspace your account owns, so a person in two of them takes one seat. A join is refused once they are used up, with the message `This workspace is full`.",
      "The owner upgrades the plan, or removes a member who no longer needs a seat."
     ],
     [
      "Workspaces: 1 on Starter, 2 on Growth, 3 on Build, unlimited on Enterprise",
      "Counts the workspaces your account owns.",
      "Reuse an existing workspace, or upgrade."
     ],
     [
      "Power seat: no AI, at all",
      "A hard ceiling. A `Power seat` can work with data but never chat or investigations, and no per-person grant can buy that back.",
      "Move the person to a `Max seat` if they need to ask the AI anything."
     ]
    ]
   ],
   [
    "callout",
    "accent",
    "The counter-case for seats: someone who only reads dashboards and records does not need a `Max seat`. The test — will this person ever ask a question in chat?"
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "exact-vs-sample",
      "Exact numbers vs samples"
     ],
     [
      "ask-a-data-question",
      "Ask a data question"
     ],
     [
      "permissions-and-seats",
      "Permissions and seats"
     ],
     [
      "connect-a-tool",
      "Connect a tool"
     ]
    ]
   ]
  ]
 },
 "models-and-thinking": {
  "title": "Models and thinking",
  "lede": "Three models can answer your chat, and one switch changes how they think. Only one setting on that switch makes a difference you can feel.",
  "kind": "reference",
  "read": "5 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "One constraint shapes most of what follows: when Vernais answers from your connected data, every claim has to trace back to a record it can point at. It will not invent a cause. A question it cannot ground in your data returns nothing rather than a guess. Questions about the outside world, or about general knowledge, it answers like any good assistant — and tells you which world the answer came from."
   ],
   [
    "p",
    "The model is the writer, not the source. Swapping it does not change which records exist, or what the tools return. It changes who phrases the reply."
   ],
   [
    "h2",
    "The models you can pick"
   ],
   [
    "p",
    "Open the chat bar and click the model button — it shows the model you are on now. Three models are on the list."
   ],
   [
    "table",
    [
     "Model",
     "Runs on",
     "Cost",
     "Context window"
    ],
    [
     [
      "DeepSeek V4 Flash",
      "Fireworks",
      "Paid",
      "About 1M tokens"
     ],
     [
      "Nemotron 3 Ultra 550B",
      "OpenRouter",
      "Free tier",
      "About 1M tokens"
     ],
     [
      "Nemotron 3 Super 120B",
      "OpenRouter",
      "Free tier",
      "About 1M tokens"
     ]
    ]
   ],
   [
    "p",
    "All three call tools natively. All three can have thinking turned off. Your pick applies to every turn, including code questions, and it is remembered across sessions."
   ],
   [
    "callout",
    "tip",
    "Leave the default alone unless a reply fails or you need one very long answer."
   ],
   [
    "h2",
    "Why DeepSeek V4 Flash is the default"
   ],
   [
    "p",
    "It is the only paid model on the list. The other two are free tiers, on a different provider. A paid primary with free fallbacks means trouble at one provider rarely stops your turn."
   ],
   [
    "p",
    "It is also the model the rest of Vernais runs on. The investigator, the topic namer and the writing passes all share one chain, and DeepSeek heads it."
   ],
   [
    "callout",
    "accent",
    "Pick Nemotron 3 Super when you want a single very long answer. It has the most room per reply of the three — about 262,000 tokens, against about 131,000 for DeepSeek and about 66,000 for Ultra. The test: if a long write-up keeps getting cut short, the room per reply is the thing to change."
   ],
   [
    "h2",
    "When another model answers instead"
   ],
   [
    "p",
    "Your pick is tried first. If it errors before writing a single word, the server walks a fixed chain: DeepSeek V4 Flash, then Nemotron 3 Ultra, then Nemotron 3 Super."
   ],
   [
    "p",
    "A small italic note under the reply names the model that actually answered. Read it when a reply feels different in tone or depth — that is usually the explanation."
   ],
   [
    "callout",
    "note",
    "The fallback only fires before any content is written. Once a model has started the answer, Vernais will not splice a second model into it. A reply cut short by a failure says so instead."
   ],
   [
    "h2",
    "The thinking switch"
   ],
   [
    "p",
    "Open the model menu and scroll past the model list. At the bottom is a `Thinking` section, headed by an On/Off switch. It is on by default for all three models."
   ],
   [
    "p",
    "Off means exactly zero reasoning. The model answers straight from your message and the tool results. Nothing is thought through first, and nothing appears in the thinking block."
   ],
   [
    "p",
    "On means the model reasons before it answers. You see that reasoning above the reply, interleaved with each tool step."
   ],
   [
    "callout",
    "tip",
    "Turn thinking off when you want a fast count and you already know which tool it needs."
   ],
   [
    "h2",
    "Effort levels"
   ],
   [
    "p",
    "When thinking is On, an effort control appears under the switch. It disappears when thinking is Off, so the menu never offers a dial that cannot apply."
   ],
   [
    "table",
    [
     "Model",
     "Effort rungs",
     "Can turn off"
    ],
    [
     [
      "DeepSeek V4 Flash",
      "low · medium · high · xhigh · max",
      "Yes"
     ],
     [
      "Nemotron 3 Ultra 550B",
      "minimal · low · medium · high · xhigh · max",
      "Yes"
     ],
     [
      "Nemotron 3 Super 120B",
      "minimal · low · medium · high · xhigh · max",
      "Yes"
     ]
    ]
   ],
   [
    "p",
    "Until you pick a rung, the menu shows `High` for all three. DeepSeek has no `minimal` rung because its provider rejects that value outright."
   ],
   [
    "h3",
    "What the rungs actually do"
   ],
   [
    "p",
    "We measured this rather than guessed it. One fixed prompt, run through DeepSeek at each rung, produced this much reasoning:"
   ],
   [
    "thumb",
    [
     [
      "off",
      "0 characters"
     ],
     [
      "low",
      "about 1,450 characters"
     ],
     [
      "medium",
      "about 1,390 characters"
     ],
     [
      "high",
      "about 1,220 characters"
     ],
     [
      "xhigh",
      "about 1,650 characters"
     ],
     [
      "max",
      "about 2,010 characters"
     ]
    ]
   ],
   [
    "p",
    "Read that list again. `low`, `medium` and `high` sit within noise of each other, and the order is not even reliable — medium came out shorter than low. Only the ends move. `xhigh` and `max` climb, and Off is exactly zero."
   ],
   [
    "callout",
    "note",
    "Off is the one reasoning control that reliably changes what you get. Do not expect to feel a difference between low, medium and high. We looked for it, and it is not there."
   ],
   [
    "p",
    "The two Nemotrons work differently underneath. Their provider accepts an effort word but ignores it. So Vernais converts your rung into a thinking budget in tokens instead, and the model stops under that budget. The low rungs bite there; the high ones leave it free."
   ],
   [
    "h2",
    "What your model choice does not change"
   ],
   [
    "list",
    [
     "**The investigation** — a why-question runs its own pipeline with its own pinned models. It always reasons hard. Your chat-bar choice never reaches it.",
     "**The jury** — inside an investigation, the jurors that score evidence run on a separate small model. Nothing in the chat bar touches them.",
     "**Deep research** — the `Deep research` toggle in the + menu forces thinking to high, whatever your switch says.",
     "**The rest of Vernais** — writing an initiative, naming a topic, scoring a fit: all pinned to maximum reasoning, outside your control.",
     "**Grounding** — no model may answer a question about your data without running a tool first. Turning thinking off does not turn that rule off."
    ]
   ],
   [
    "h2",
    "Limits and resets"
   ],
   [
    "limit",
    [
     [
      "No `minimal` rung on DeepSeek",
      "The provider rejects that value, so the rung never renders",
      "Pick `low`, or switch to a Nemotron if you want `minimal`"
     ],
     [
      "A rung your model does not list is ignored",
      "It falls back to that model's default level, silently",
      "Read the rungs in the menu before you set one — they differ per model"
     ],
     [
      "Switching model clears your thinking choice",
      "Both the switch and the effort level return to the new model's defaults",
      "Set them again after you switch, if you had them tuned"
     ]
    ]
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "how-vernais-answers",
      "How Vernais answers"
     ],
     [
      "choose-your-answer",
      "Choose your answer"
     ],
     [
      "confidence",
      "Confidence"
     ],
     [
      "limits-and-caps",
      "Limits and caps"
     ]
    ]
   ]
  ]
 },
 "glossary": {
  "title": "Glossary",
  "lede": "Twenty words Vernais uses that do not mean what you would guess. One plain sentence each.",
  "kind": "reference",
  "read": "4 min",
  "blocks": [
   [
    "contents"
   ],
   [
    "p",
    "One constraint shapes most of what follows: when Vernais answers from your connected data, every claim has to trace back to a record it can point at. It will not invent a cause. A question it cannot ground in your data returns nothing rather than a guess. Questions about the outside world, or about general knowledge, it answers like any good assistant — and tells you which world the answer came from."
   ],
   [
    "h2",
    "The map: what Vernais learns from"
   ],
   [
    "callout",
    "tip",
    "Everything the AI tells you traces back to a signal you can open and read for yourself."
   ],
   [
    "cols",
    [
     [
      "Knowledge graph",
      "A map of your company's data: every record is a dot, and every provable link between two records is a line."
     ],
     [
      "Signal",
      "One record from one connected tool, cleaned and de-duplicated — a single Jira issue, one Slack message, one Stripe charge."
     ],
     [
      "Entity",
      "A real thing that many records talk about, like a customer or a version number, with every different wording for it merged into one."
     ],
     [
      "Topic",
      "A group of records that mean similar things, found by maths and named with a real phrase lifted from the records themselves."
     ]
    ]
   ],
   [
    "p",
    "Open a record and you see the tool's own fields plus a `Raw payload` section holding the original, untouched. Open an entity and you see a `Resolved from` list: the exact wordings that were merged into it."
   ],
   [
    "h2",
    "Getting data in"
   ],
   [
    "callout",
    "tip",
    "Syncing records is not the same as building the map — the brain is a separate run, and nothing appears in Data until it finishes."
   ],
   [
    "cols",
    [
     [
      "Sync",
      "One pull of new records from a connected tool into Vernais."
     ],
     [
      "Stream",
      "One feed inside a tool — Stripe has `charges`, Jira has `issues`."
     ],
     [
      "Field",
      "One named piece of data inside a record, like a Jira ticket's `priority`, and you choose which ones Vernais pulls."
     ],
     [
      "Cursor",
      "A bookmark: the value marking how far the last sync got, so the next sync pulls only newer records."
     ],
     [
      "Scrape",
      "Pages Vernais read from the public web, listed under their own `Scrapes` tab rather than mixed in with your connected tools."
     ],
     [
      "The brain",
      "The run that turns your synced records into the knowledge graph, started from Integrations → `Run AI Brain`."
     ]
    ]
   ],
   [
    "callout",
    "note",
    "The brain runs 15 stages and takes a few minutes. It needs an elevated permission, and it builds only into the workspace you are in — so a new workspace stays empty until someone runs it there."
   ],
   [
    "h2",
    "The answer"
   ],
   [
    "callout",
    "tip",
    "An investigation's conclusion is never saved as a fact. Vernais works the cause out fresh each time you ask, and hands you the evidence with it."
   ],
   [
    "cols",
    [
     [
      "Hypothesis",
      "A candidate explanation for why your problem is happening, carrying the records that support it."
     ],
     [
      "Confidence",
      "How sure Vernais is that it found the real cause: high, medium, low, or hypothesis only."
     ],
     [
      "Tracking metric",
      "One number, with its formula shown, that measures the exact problem the investigation just diagnosed."
     ]
    ]
   ],
   [
    "callout",
    "note",
    "A causal answer can reach high confidence. The model proposes a label and later checks can only pull it down, never push it up. \"Hypothesis only\" means Vernais found a plausible mechanism but refused to call it a proven cause."
   ],
   [
    "h2",
    "The work"
   ],
   [
    "callout",
    "tip",
    "An initiative born from an investigation arrives full; one you create by hand starts with only its title."
   ],
   [
    "cols",
    [
     [
      "Initiative",
      "One piece of product work with a problem at its centre, usually built from a finished investigation."
     ],
     [
      "Signal cluster",
      "A named group of an initiative's evidence records, so you read a few themes instead of hundreds of rows."
     ],
     [
      "Baseline",
      "The tracking metric's value at the moment you lock it, frozen so your \"before\" number cannot drift."
     ],
     [
      "Product",
      "The container you file work under, so one product's investigations, initiatives and scrapes sit together."
     ]
    ]
   ],
   [
    "callout",
    "note",
    "Picking a product tags the work it produces. It does not narrow what an investigation searches — a question still runs across everything the graph holds."
   ],
   [
    "h2",
    "Access"
   ],
   [
    "callout",
    "tip",
    "A seat sets the ceiling, and permissions work inside it."
   ],
   [
    "cols",
    [
     [
      "Workspace",
      "One company's private container, with its own connected data, its own graph and its own initiatives."
     ],
     [
      "Seat",
      "What a person is billed for: a Max seat has full AI, a Power seat has data only and no AI."
     ],
     [
      "Permission",
      "One switch the workspace owner turns on or off for one person, like \"run the AI Brain\"."
     ]
    ]
   ],
   [
    "p",
    "There are no roles here. The owner grants each person their own set of switches. Basic viewing rights start on, the manage-and-admin ones start off, and the two AI rights need a Max seat — no switch can hand AI to a Power seat."
   ],
   [
    "h2",
    "Pairs people mix up"
   ],
   [
    "table",
    [
     "Term",
     "Mistaken for",
     "The difference"
    ],
    [
     [
      "**Signal**",
      "Signal cluster",
      "A signal is one record; a cluster is a named group of them."
     ],
     [
      "**Topic**",
      "Signal cluster",
      "Vernais builds topics across all your data; a cluster groups one initiative's evidence."
     ],
     [
      "**Sync**",
      "The brain",
      "A sync brings records in; the brain turns them into the map."
     ],
     [
      "**Tracking metric**",
      "Baseline",
      "The metric is the formula; the baseline is its frozen value at lock time."
     ],
     [
      "**Seat**",
      "Permission",
      "A seat is what you pay for and it caps AI; a permission is one switch inside that cap."
     ]
    ]
   ],
   [
    "h2",
    "Related resources"
   ],
   [
    "related",
    [
     [
      "how-vernais-knows-things",
      "How Vernais knows things"
     ],
     [
      "confidence",
      "What the confidence badge means"
     ],
     [
      "permissions-and-seats",
      "Permissions and seats"
     ],
     [
      "build-the-graph",
      "Build the graph"
     ]
    ]
   ]
  ]
 }
};

export const GROUP_OF = {
 "how-vernais-answers": "Start here",
 "quickstart": "Start here",
 "how-vernais-knows-things": "Start here",
 "choose-your-answer": "Asking questions that work",
 "find-a-root-cause": "Asking questions that work",
 "common-question-mistakes": "Asking questions that work",
 "ask-a-data-question": "Asking questions that work",
 "exact-vs-sample": "Asking questions that work",
 "ask-follow-ups": "Asking questions that work",
 "direct-the-ai": "Asking questions that work",
 "get-a-picture": "Asking questions that work",
 "ask-about-teammates": "Asking questions that work",
 "ask-about-code": "Asking questions that work",
 "check-where-a-number-came-from": "Evidence and trust",
 "read-a-case-file": "Evidence and trust",
 "confidence": "Evidence and trust",
 "no-evidence": "Evidence and trust",
 "what-it-wont-do": "Evidence and trust",
 "what-it-knows-about-you": "Evidence and trust",
 "connect-a-tool": "Give it more to work with",
 "set-up-a-product": "Give it more to work with",
 "build-the-graph": "Give it more to work with",
 "stream-data-in-live": "Give it more to work with",
 "tag-evidence": "Give it more to work with",
 "attach-files": "Give it more to work with",
 "run-a-meeting": "Give it more to work with",
 "scrape-the-web": "Give it more to work with",
 "write-a-scrape-request": "Give it more to work with",
 "create-an-initiative": "Turn a finding into shipped work",
 "work-out-the-cause": "Turn a finding into shipped work",
 "pick-and-ship-a-fix": "Turn a finding into shipped work",
 "prove-it-worked": "Turn a finding into shipped work",
 "watch-what-you-shipped": "Turn a finding into shipped work",
 "share-a-report": "Turn a finding into shipped work",
 "track-your-own-work": "Turn a finding into shipped work",
 "write-things-down": "Everyday tools",
 "talk-to-your-team": "Everyday tools",
 "plan-your-week": "Everyday tools",
 "look-up-a-record": "Everyday tools",
 "keep-files": "Everyday tools",
 "see-the-state-of-play": "Everyday tools",
 "get-into-vernais": "Your team and workspace",
 "manage-your-team": "Your team and workspace",
 "permissions-and-seats": "Your team and workspace",
 "workspaces-and-privacy": "Your team and workspace",
 "see-who-did-what": "Your team and workspace",
 "supported-tools": "Reference",
 "limits-and-caps": "Reference",
 "models-and-thinking": "Reference",
 "glossary": "Reference"
};

export const ORDER = [
 "how-vernais-answers",
 "quickstart",
 "how-vernais-knows-things",
 "choose-your-answer",
 "find-a-root-cause",
 "common-question-mistakes",
 "ask-a-data-question",
 "exact-vs-sample",
 "ask-follow-ups",
 "direct-the-ai",
 "get-a-picture",
 "ask-about-teammates",
 "ask-about-code",
 "check-where-a-number-came-from",
 "read-a-case-file",
 "confidence",
 "no-evidence",
 "what-it-wont-do",
 "what-it-knows-about-you",
 "connect-a-tool",
 "set-up-a-product",
 "build-the-graph",
 "stream-data-in-live",
 "tag-evidence",
 "attach-files",
 "run-a-meeting",
 "scrape-the-web",
 "write-a-scrape-request",
 "create-an-initiative",
 "work-out-the-cause",
 "pick-and-ship-a-fix",
 "prove-it-worked",
 "watch-what-you-shipped",
 "share-a-report",
 "track-your-own-work",
 "write-things-down",
 "talk-to-your-team",
 "plan-your-week",
 "look-up-a-record",
 "keep-files",
 "see-the-state-of-play",
 "get-into-vernais",
 "manage-your-team",
 "permissions-and-seats",
 "workspaces-and-privacy",
 "see-who-did-what",
 "supported-tools",
 "limits-and-caps",
 "models-and-thinking",
 "glossary"
];

export default DOCS;
