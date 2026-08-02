# Changelog

Everything we ship to Vernais, newest first.

---

## August 1, 2026 — Meetings that agree on the time

Beam now works across timezones, charts are built by picking a tool instead of a database column, and a batch of small things that quietly did nothing are either fixed or gone.

**New**

- **Quick meeting** — Start a call from Beam without scheduling one first. The same camera and mic check comes up before you join.
- **Add people mid-call** — Search your workspace from inside a meeting and pull anyone in. They get a notification with a sound straight away, and it works whether the call is windowed or full screen.
- **See who else is on a page** — Anyone reading a Codex page now appears in its header, including you, and someone actively typing is marked apart from someone just reading. Previously only co-editors on a fully shared page were shown, so a reader was invisible.
- **Send an AI-written document into an investigation** — Pages and web pages the AI wrote in a chat now appear alongside your uploads when you start an investigation. Ticking one saves it to Codex and hands it to the investigation; leaving it alone still writes nothing.
- **Working hours** — Settings → Working hours lets you set the days and times you actually work, including a lunch break. Your calendar shades the rest of the day, and suggested meeting times stop treating it as free — so a slot is only offered when everyone invited is genuinely working. Hours are stored on your own clock, so a colleague in another country sees them in the right place on their day.
- **Exports link back to what they can't contain** — A PDF can't run an interactive page or a live spreadsheet, so it now carries a link to it: download the working page, or open the live one. Files, sub-pages and initiative dashboards get the same treatment, in PDF, HTML and Markdown.
- **Calendar privacy is a setting, not a rule you're stuck with** — Settings → Members & permissions has a switch for whether admins can see other people's event details. It's off by default: an admin sees "Busy" like everyone else. Turn it on and they see full titles and details across the workspace — in the calendar and in the availability timeline together. Only someone who can manage the workspace sees the switch, and only they are affected by it.
- **Share your screen with its sound** — A shared tab or window now carries its audio, so a video, a demo or a recording is heard by everyone instead of played in mime. Music and soundtracks are sent at full stereo quality rather than as speech, and your local screen recording captures the audio too. Your browser decides what it will offer: Chrome shares a tab's audio, and system audio on Windows; Safari and Firefox cannot share screen audio at all, in which case the share goes ahead silently as before.
- **Change your microphone, speaker or camera mid-call** — A small arrow on the Mute and Camera buttons opens the device list. Pick a headset that you plugged in after joining, switch to the other camera, or send the sound to a different speaker, without leaving and rejoining. Devices that appear or disappear during the call update the list on their own, and if something can't be switched to, it says so instead of quietly staying on the old one.

**Improved**

- **A direct initiative no longer invents a solution** — A blank initiative was filling its Decide tab with confident work items generated from nothing but the title you typed. Solutions now require an actual finding — a real root cause or a hypothesis — so an empty initiative stays empty and fills in when evidence arrives. With a document attached, a solution is proposed only when the document genuinely contains one, quoted.
- **One field list in BI, in the well that will hold it** — The same few hundred fields were rendered four times, with two search boxes that disagreed, and every well's `+` opened an identical list — so nothing told you what a well wanted. Each well now offers what it accepts, values lead with "Count of rows", and Explore opens on your biggest connected tool instead of all nineteen at once.
- **Saving a chart is a dropdown, not a popup** — It hangs off the Save button, and a chart you opened from a dashboard can be updated in place or forked into a new one, with the update saying where it lands.
- **Charts start from a tool, not a column** — Pick Jira, Stripe or Mixpanel, then search that tool's own fields. Real business fields are available for the first time — issue status, priority and assignee, promo codes, plan tiers, app versions — where before you got mostly plumbing. Stripe's money fields had been silently cut off entirely.
- **A BI section you can lay out** — Chart types moved to a slim left rail, every field control to the right, and the canvas got the space back. Drag charts around the way you arrange blocks in Codex, save one chart into several dashboards at once, and set a date range that applies to everything.
- **You can see it working** — Writing a page or building a web page produced a long, silent pause that looked like the AI had stopped. It now says what it's doing while it writes.
- **Presence shows on the edge of a picture** — The online/away/busy dot sat inside your avatar. It now sits on the edge with a clean cut around it, on every screen and in both themes.

**Fixed**

- **Meetings are loud enough to hear** — Calls came through too quietly, and turning the volume up didn't help because the meeting was already playing at full. Everyone now comes through louder, and the quietest people gain the most: someone on a laptop microphone across the room rises by about as much as it takes to match a colleague on a headset, instead of everyone being amplified equally. It cannot distort — the loudest possible input still lands well under the clipping point — and if your browser won't allow the processing for any reason, the call simply plays as it did before rather than going silent.
- **A stopped screen share no longer leaves everyone staring at a black screen** — When you stopped presenting, your own window cleared but everybody else kept a full-size black rectangle labelled "Presenting" for the rest of the call, with nothing to click to get rid of it. Their video call was effectively over. The share now disappears for everyone the moment it ends, and if any signal is ever missed the room re-checks itself and recovers on its own instead of staying stuck.
- **Everyone sees the same, sensible layout** — With two people in the call, the tiles could be laid out as two full-width bands that cut off the top and bottom of the picture — you got a shoulder and a chin. Which one you got depended on the exact size of your window, so the same call looked right for one person and broken for the other. Tiles are now chosen so nobody is ever cropped like that, two people sit side by side as they do everywhere else, and no tile can be stretched wider than the picture it holds. The large tile in speaker view was cropping the same way and is fixed with it.
- **Your chat history is back, and signing in can't hide it again** — After a deploy the AI chat looked completely empty. Nothing had been deleted: all 151 conversations were still there, but none of them could be found. A thread recorded who it belonged to by storing a copy of your whole profile — name, avatar, bio, and the time you last signed in — and then matched on that copy. Signing in updates the last-login time, so the copy stopped matching and every earlier conversation became invisible; a deploy makes you sign in again, which is why they all went at once. A thread is now filed under your account id, which does not change when you log in or edit your profile, and the ones already written have been converted. Conversations from before this feature existed have no owner recorded at all and stay private rather than being handed to whoever asks first.
- **Storage opens without hammering the server** — Listing files was asking the database for the whole of every file it listed, base64 and all, only to throw the bytes away and show you a name and a size. A page of 60 files could pull a couple of gigabytes; on a real workspace it was nearly 4 MB for 45 small ones, and it grew with the size of your files, which is why the section felt heavy every single time. It now asks for the details it actually shows, and the usage total is worked out once and kept until something is uploaded or deleted rather than recounted on every visit.
- **See your storage without going looking for it** — Admins get the workspace total in the top left, beside the Home tab: how much is used out of the plan, with a bar that turns amber near the limit and red past it. Clicking it opens the full breakdown by source. Members do not see it, because their own uploads are not measured against a workspace limit.
- **Vernais looks like itself everywhere** — Outside Wire the assistant was drawn as a generated human cartoon, because its member row had no avatar of its own and every people surface falls back to inventing one from a name. The Team list, the activity feed, mention chips and its own profile card all showed a stranger; clicking its avatar in a conversation opened a card with somebody else's face on it. It now carries its own mark on every surface, sits in line with everyone else in a message list instead of two pixels above them, and its profile no longer reports it as offline — it is available whenever the workspace is. Nobody can wear that mark: the avatar a person is allowed to choose is a fixed list, and the AI's is not on it.
- **If your browser blocks the meeting audio, you can turn it back on** — Browsers refuse to play sound that no one has clicked to allow, and when that happened the call was simply silent with nothing to say why. There is now a button that turns it on.
- **Other people's calendars show Busy, not their meeting titles** — A colleague's calendar showed you every event with its real title, description, location, attendees and attached files — their focus time, their out-of-office, their personal appointments. You now see only that the time is taken; the one exception is a meeting you are both on, which reads normally. Fixed on the server, so nothing sensitive is sent in the first place, and the same leak in the availability timeline is closed with it. Admins are included by default — being an admin is not the same as being on someone's meeting — and an admin who needs more can switch it on for the workspace in Settings → Members & permissions. A solo event's attached files were also downloadable by anyone who had the link.
- **Meeting times are your times** — An event was stored as the organizer's wall clock with no timezone attached, so a 2pm New York meeting showed as 2pm to someone in London and 2pm in Delhi, and reminders fired hours out. Events now record the actual moment, so everyone sees it in their own timezone — and where it helps, the organizer's time too. All-day events stay on their date everywhere, as they should.
- **Add people works in full screen** — The picker opened but never appeared, because a full-screen element only draws its own contents. The reactions picker had the same fault.
- **Start a call from the Create button** — Create now starts a quick meeting; everything it used to offer is still one click away in its dropdown.
- **A page's cover picker can be closed** — Opening it without choosing an image left no way out.
- **Codex menus match the rest of the app** — The new-page, folder and page menus were hand-built popovers that did not flip near a screen edge or respect display scaling. They now use the app's own menu.
- **A cleaner "writing…" indicator** — Generating a document showed a spinner unlike anything else in the chat; it now uses the same live indicator as every other step in the timeline.
- **Exports carry what a file can hold** — A PDF no longer prints a dead screenshot of an interactive page or a frozen copy of a spreadsheet; it carries a link to the working one instead. HTML exports still run the page. Markdown export is gone from Codex — it could not express columns, spreadsheets or web-page blocks, so it quietly dropped exactly what people export a page for.
- **"Open page" opens the page** — It reloaded the whole app and then landed on the dashboard instead of the page it had just made.
- **The investigation question arrives in one piece** — The web-data question appeared first and your files list dropped in a couple of seconds later, moving the buttons under your cursor.
- **A new initiative no longer claims 45% confidence** — When the grounding check couldn't run, "we didn't measure this" was being shown as a measured 45%. An unassessed initiative now says so, and a blank one no longer reads 0%.
- **Files export as themselves** — Uploaded images broke in exported Markdown, and some blocks vanished from the file without a trace.
- **Removed a Share button that never worked** — It was disabled from the day it shipped.

---

## July 27 – 31, 2026 — The AI leaves the chat box

Vernais now works wherever you do: tag it in team chat, hand it any file, ask it to write a page. Initiatives finally carry the whole investigation instead of losing it at creation.

**New**

- **@Vernais in Wire** — Tag the AI in any channel or DM and it answers inline, reading the thread and your connected data. Read-only, under the permissions of whoever asked.
- **Conversations into initiatives** — Ask Vernais to turn a Wire discussion into initiatives. It splits the conversation into distinct topics and shows a card with checkboxes; nothing is written until you tick and click.
- **Build your own charts** — A chart explorer over your knowledge graph: 329 fields across 24 tables, drag onto axes and filters, 21 chart types plus KPI tiles, tables and pivots. Save into cross-filtering dashboards, export to CSV.
- **Attach almost any file** — 21 formats verified readable, up from images and plain text. Photos and charts are described, screenshots are read at 99.1% character accuracy, and every file opens in a side panel showing the exact text the AI was given.
- **Ask for a document or a web page** — Vernais drafts a full Codex page, or a self-contained web page with its own styling. Both render live, you revise by asking, one click publishes.
- **Codex gets spreadsheets and real block editing** — A spreadsheet block with 500+ formulas, sort, filter and tabs. Cmd/Ctrl-A escalates text → block → page, and copy, cut and paste keep a block's type instead of flattening it.
- **A sample dataset in one click** — Import a demo company across all 18 tools with the graph already built, so Data and investigations have something to show immediately. It never touches your own chat, pages, calendar or connections.

**Improved**

- **Far more of the right evidence** — Retrieval picks a strategy per question instead of always taking the top matches. On an independent benchmark, evidence recall went from 42.5% to 86.2%.
- **Web search leads with authority** — First-party sources are ranked separately from topical relevance, and disagreement between sources is surfaced. Authoritative results in the top five went from 44% to 63%; content-farm results went from 4 to 0.
- **Measure on your cadence** — Choose how often a locked metric is read. Each rate carries a confidence interval, and a move must clear both a statistical and a practical bar before it counts as improvement.
- **Faster to open** — A hard-coded five-second loading wait is gone, first load downloads 33% less code, and creating a workspace takes about 2 seconds instead of 40.
- **Prices read "Coming soon"** — Everything is free to try, so no figure is shown on the site or in the product. Capacity, limits and support lines are unchanged.
- **Renamed sections** — Live chat is now **Wire**, Pages is **Codex**, Calendar is **Beam**. Your conversations, pages and events are untouched.

**Fixed**

- **Initiatives keep the investigation** — Evidence rows read "Grounded fact cited in the investigation" with nothing behind them, and event counts read 0. The investigation is now captured whole at Generate.
- **Evidence tagged later actually counts** — A proposal tagged from chat, Wire, a page or a transcript now lands in Validate or Decide and moves the confidence, instead of being discarded.
- **Confidence stopped reading 76%** — Every initiative showed exactly 76%. The score tracks the verified-evidence pass rate again, so the number carries information.
- **Screen share keeps your camera** — Sharing replaced the presenter's tile, so your face vanished and did not return. Each camera and screen is now its own tile, with Auto, Grid and Speaker layouts.
- **Opening an initiative is instant** — Decide made a live AI call on every page open because a cached verdict read as a miss: 6.95s down to 0.05s.
- **Renaming yourself applies everywhere** — Old messages, comments and invites kept your previous name and avatar. Both now resolve fresh on every read.
- **Stopping a scrape stops it** — Stop left the crawl and its browser running, and one conversation's cleanup could kill another's scrape.

---

## July 20 – 26, 2026 — A new brain and a new face

The AI chat was rebuilt from scratch, and the investigator behind it became a tool-using agent you can watch work.

**New**

- **A completely rebuilt AI chat** — Persistent threads, expandable live reasoning, file attachments, and far better markdown, table and code rendering.
- **Watch the AI investigate** — The investigator decides what to look at next instead of following a fixed script, streaming a live timeline into chat. Its toolkit grew from 11 to 15 tools, including tracing the real connection between two records.
- **Investigation to initiative in one click** — Generate a full initiative — problem statement, signal clusters, hypotheses with evidence, proposed solutions — without re-running anything. Over 10 minutes down to 15–40 seconds.
- **Split one investigation into several** — When an investigation surfaces more than one distinct problem, you can create them separately, merge them, or group them your way.
- **Coverage check** — Every investigation estimates how much of the relevant evidence it actually found, and flags the answer as thin when it didn't find enough.
- **AI inside a page** — Rewrite, continue or generate a block from the block menu, generate rows for an empty table, and diff two versions before restoring.

**Improved**

- **Graph rebuild 19× faster and repeatable** — A full rebuild of the same data dropped from 417s to 21.5s, and two runs on identical data now produce an identical graph, which was never true before. A silent 20,000-row limit that left large workspaces quietly building an incomplete graph is gone.
- **One Filter control everywhere** — Seven sections lost their crowded left rails for a single Filter dropdown, and Settings became its own full-screen destination.
- **Data shows the whole graph** — A Max nodes control with presets or All, replacing a hard 5,000-node cap that hid the rest of a 20,000-node workspace.
- **Storage works like a real drive** — Word, PowerPoint and Excel preview in the browser, search reads inside documents, and you can multi-select to copy, move or delete.
- **Richer Act** — Formatted task descriptions, each selected solution getting its own task group, and a board that loads in 15ms instead of 5,027ms.

**Fixed**

- **The answer is no longer thrown away** — Long investigations showed "Investigation complete" and then "synthesis unavailable" — the real answer had been written and discarded because an internal timer fired mid-composition.
- **"Take a reading" returns real numbers** — Readings reported 0 for three different reasons that all looked identical on screen. It now reads real telemetry, and when it genuinely can't, it says why.
- **Data filters search everything** — Filters applied to only the first few thousand rows while the badges counted the whole graph, so a filter could return an empty table.
- **Drag-and-drop sticks** — Moving a card or changing a stage often appeared to do nothing; a request already in flight answered with the old state about 62% of the time.
- **Confidence agrees with itself** — A "high" verdict could render as 65%, because the list row and the detail page computed confidence two different ways.
- **Records read like records** — Opening a record showed a REST URL and a blob of JSON. It now shows the ticket reference people quote, plus status, priority, assignee and type.
- **The grey "Application error" screen is gone** — Any single failure blanked the whole app. There is now a real error screen with retry, and a stale tab after a deploy heals itself.

---

## July 11 – 19, 2026 — A workspace a team lives in

Collaborative pages, real video meetings that transcribe themselves, and a public product site — with a nine-round security audit underneath.

**New**

- **Live collaborative editing** — Multiple people write in the same Codex page at once, edits merging character by character, each teammate's caret shown as a named coloured line. One Share control: Private, Workspace can view, Workspace can edit.
- **Page version history** — Automatic checkpoints roughly every 45 seconds of real editing, with a read-only preview, a block-level diff and undoable restore.
- **Meetings that transcribe themselves** — Calls run on our own service, and a meeting can be transcribed for the whole room rather than just whoever has the tab open, saved per speaker into the meeting's transcript page.
- **vernais.com** — A public product site: home, how it works, pricing, integrations, security, docs, contact and feature pages. Booking a demo works end to end, with a branded confirmation and a calendar invite.
- **A 50-guide help library** — Written guides covering asking questions, connecting tools, building the graph, initiatives, meetings, scraping and permissions, with live search and an on-this-page rail.
- **Invite codes and company accounts** — Access is invite-gated with single-use codes, and colleagues on the same verified company domain join the shared plan instead of each creating a parallel subscription.
- **Bookmarkable URLs** — Every section and the things inside it have a real URL. Back and forward work, and a refresh no longer drops you on the dashboard.
- **Export your work** — Data to CSV, Excel or JSON; a Codex page to Markdown, HTML or PDF including tables; the activity log honouring the active filter.
- **Automatic per-connection sync** — Set a connection to sync itself every 15 minutes, hour, 6 hours or day. An unchanged page costs nothing and creates no duplicates.

**Improved**

- **Chat answers in about a second** — The extra model call before every message is gone and answers stream as they are written: a reply starts in about 0.8s, instead of 1–3s with occasional 20s stalls.
- **Your data is locked down** — A nine-round security audit closed 145+ findings: cross-workspace leaks, ID-guessing on files, unsafe outbound requests, session and cookie hardening, and rate limiting.
- **The call is a real window** — Drag, resize, minimise to a picture-in-picture pill or go fullscreen, and keep using the app mid-call. A green room lets you check camera and mic before joining.
- **Readable knowledge graph** — The graph laid thousands of nodes out with spacing tuned for dozens. On a real 4,851-node graph, overlapping nodes went from 205 pairs to zero.
- **Pages load faster under load** — Nine parts of the app opened a new database connection per query. Pooling took a representative call from 2,009ms to 13ms under 32 concurrent requests.

**Fixed**

- **The AI says when it can't prove something** — An investigation only states a cause when the evidence chain holds up; otherwise it returns a clearly-labelled hypothesis and names the measurement it is missing.
- **Wire messages arrive instantly** — In production the live connection was rejected before it opened, so new messages only appeared when you switched sections.
- **Signing in lands you in the right account** — Three compounding problems meant you could sign in as yourself and open somebody else's workspace.
- **Verification and reset emails arrive** — Branded emails were accepted by the relay and then dropped before the inbox, because two required headers were missing.
- **Storage downloads work in production** — Downloads and inline previews that failed with "site can't be reached" are fixed, alongside single-click folders and a right-click menu.

---

## July 3 – 10, 2026 — A rebuilt interface, and code-aware execution

Every section re-authored on one design system, landing alongside downloadable reports, per-person permissions, and an Act phase that reaches into real code and then watches production for the regression it caused.

**New**

- **Downloadable initiative reports** — Every initiative auto-generates a report covering the finding, evidence, hypotheses, decision, metrics and sources, downloadable as a designed PDF with a cover, contents and charts.
- **Per-person permissions** — The owner ticks each capability for each teammate and their navigation reacts immediately: a section they lose access to disappears without a reload.
- **Branches, PRs and merges from a task** — Create a branch from a task, watch its commits, pull requests and build checks appear automatically, then merge from inside the task.
- **Regressions file themselves** — After a merge the task enters a soak window where your error data is scanned and scored against that branch, commits and release. A confident match is auto-filed as a regression bug.
- **Design your own workflows** — Drag states around a canvas, draw arrows between them, rename stages and set a workflow live. Board columns and allowed moves follow it.
- **Command palette** — Press ⌘K to search initiatives, tasks, products, pages, meetings, team members and knowledge-graph records in one place.
- **Five new tabs per connection** — Events, Logs, Webhooks (a unique inbound URL and signing secret, with a test send and delivery history), Permissions and Settings.

**Improved**

- **One design system across 19 sections** — Consistent cards, hairline tables, per-section sub-navigation and tuned dark and light themes. Behaviour and data are unchanged.
- **The graph updates itself** — Records added by a sync, and pages from a web scrape, join the graph without pressing Run AI Brain, matched against everything already there.
- **One assistant, no routing delay** — Chat no longer runs a separate classifier before answering; every message goes into a single loop that decides for itself which tool to use.
- **Measure tracks a set of metrics** — A north-star metric plus supporting metrics, each with its own formula, receipt, baseline and change.
- **Permissions enforced, not just hidden** — Every mutating action checks the caller's permissions on the server too: integrations, graph rebuild, investigations, billing, team and reports.
- **New Vernais branding** — A new wordmark and mark throughout, real photographic artwork on sign-in and onboarding.

**Fixed**

- **Account takeover and privilege escalation closed** — Password-reset and invite tokens could be returned to unauthenticated callers on a particular deploy configuration, and a user could escalate themselves to platform administrator via the email-change flow.
- **Chat and web search after a provider outage** — One model provider started timing out on every call, silently breaking answers and search. Requests now fall back transparently.
- **Investigations no longer look stuck** — A running investigation collapsed all its stages into a single row, so it appeared frozen for minutes.

---

## June 24 – July 2, 2026 — Closing the loop

Act became AI-planned execution, and a new Measure phase plus a Launches section answer the question the workflow never could: did the thing you shipped actually work?

**New**

- **Measure, the fifth phase** — Every investigation derives one tracking metric with the full formula and the counts behind it. Lock that value as a baseline, take readings, and mark the work shipped, paused or rolled back.
- **Launches** — A post-ship outcomes view listing every initiative's metric as an improving or regressing trend card, with breakdowns by owner, impact and product.
- **The AI plans the work** — Move to Act hands the chosen solution to the AI, which reads the investigation's evidence and breaks it into the minimum complete set of tasks. You review and approve before anything is created.
- **Engineering tasks arrive with the code located** — A technical task attaches the concrete issues to address plus the specific files and line numbers where each one lives.
- **Storage** — A file browser over everything the product produces or you upload: recordings, initiative files, reports, chat attachments and scrapes, with auto-organised folders, search, preview and a live quota meter.
- **Dashboard** — A live overview built from your own data: signal volume, source health, average confidence, decision-ready initiatives and where your team's time is going.
- **My tasks** — A personal queue gathering everything assigned to you across every initiative, with board, list and table views.
- **Readable IDs** — IN-12 for an initiative, IN-12-H1 for a hypothesis, IN-12-S1 for a solution, IN-12-T1 for a task, shown everywhere.

**Improved**

- **Data is the single knowledge hub** — The separate Graph and Sources sections folded into Data, with one filter rail driving a Table/Graph toggle and a Scraped tab.
- **Hypotheses show their evidence** — Each opens onto the cited records with source and timestamp, a step-by-step causal chain, and a confidence broken into the six factors that produced it.
- **Faster web answers** — Searches for one question run in parallel rather than sequentially: six searches went from 23.1s to 4.8s.
- **Click any number** — Signal counts, evidence factors and cluster figures across Identify and Validate open the Data browser filtered to exactly those records.
- **Integration credentials encrypted at rest** — API keys and tokens are encrypted before storage, and sensitive endpoints are rate-limited.

**Fixed**

- **Clusters stopped filling with noise** — Identify clustered the investigation's broad measurement scope, so a checkout investigation showed clusters of unrelated repository activity. It now clusters only the grounded evidence.
- **Chat answers general questions again** — Asking about a definition, a concept or a public product's specs could return a refusal, sometimes after it had already searched the web.
- **Leaving Chat mid-answer** — Switching sections while an answer was streaming destroyed the whole chat and killed the live progress. It now keeps running in the background.

---

## June 17 – 23, 2026 — Accounts, teams, and eight new sections

Vernais stopped being a single-user tool. Real accounts, isolated workspaces and billing landed first, then the sections that turn an AI root-cause answer into scheduled work.

**New**

- **Accounts and isolated workspaces** — Email and password sign-in with secure sessions, plus workspaces you create or join by invite code. Each workspace gets its own isolated database, so chat, knowledge graph and AI memory never leak between them.
- **Sign in with Google** — A Continue with Google option next to email sign-in, with existing accounts linkable.
- **Initiatives** — Turn an investigation into a tracked initiative in one click, carrying the problem statement, root cause, confidence and evidence. It moves through Identify, Validate, Decide and Act with competing hypotheses, ranked solutions and a scheduling board.
- **Evidence from everywhere** — Tag an initiative from a Wire message, a meeting transcript or a Codex page and it becomes a tracked signal — cleaned up, judged for relevance and sorted, with repeats merged rather than duplicated.
- **Wire** — Real-time team chat: channels in categories, private channels, DMs and group messages, forwarding, replies, edits, pins, reactions, GIFs, mentions, typing indicators, file uploads and search. Encrypted at rest, with optional end-to-end encryption for one-to-one DMs.
- **Codex** — A block editor with a slash menu, headings, to-dos, tables, code, callouts, toggles, mentions, comments, templates and databases with formulas. Import a PDF, Word, Excel or PowerPoint file straight into a page as editable content.
- **Beam** — Month, week and day calendar views with guests, reminders, repeat rules and overlapping events laid out side by side, plus availability and inline scheduling. Guests can propose an alternative time.
- **Video meetings that transcribe** — Calls run in the app with a participant grid, screen share, chat and live captions. With recording on, the transcript is filed as a dated page and as evidence on the linked initiative.
- **Data, Inbox and Activity log** — A full-width browser over every node in your knowledge graph with search, filters and a detail drawer; meeting and invite alerts that refresh on their own; and a time-stamped feed of every meaningful action.
- **Settings, plans and usage** — Nine panes covering profile, security and sessions, notifications, workspace, members and permissions, invitations, plan and appearance — with live usage meters and enforced workspace and seat caps.
- **Web research with confirmation** — Say what you want researched and the AI walks you through page count and depth, finds the sources, flags which are paywalled and asks before including them, then scrapes with a live progress panel you can stop.
- **Admin portal** — A separate back-office to search and inspect every account, manage plans, discounts, credits and limits, and read an append-only audit trail with before-and-after diffs.

**Improved**

- **Attached documents read properly** — Scanned PDFs, images, Word, Excel, PowerPoint, HTML and CSV extract cleanly, keeping tables and headings, and stay in context for the whole conversation.
- **A Sources panel for web answers** — Clicking "N sources" opens a side panel of source cards with favicon, publisher, title and snippet.
- **Real syncing across all 18 tools** — Live endpoints, pagination styles, primary keys and cursors now drive syncing for every supported integration.

---

## June 7 – 16, 2026 — Chat becomes the front door

Chat grew a real conversation workspace and learned to answer from your connected data, from a live web search, or from a full investigation.

**New**

- **Saved conversation threads** — Start a new chat, search past conversations, rename or delete them, and jump back into any thread with its full history.
- **Live web search with citations** — Ask about something outside your workspace and chat runs real searches, opens the best pages, and answers with inline citations plus a live timeline of every query and page read.
- **Grounded data lookups** — Ask about your connected data and get a count of matching records with the rows behind it, computed from the records rather than generated by the model.
- **File attachments** — Attach PDFs, Word, Excel, PowerPoint, CSVs, code, logs and images up to 25 MB and ask about them.
- **Connect, test and sync your tools** — Enter credentials, run a one-click connection test, pick which streams to sync, and drill into a searchable field tree with fill-rate bars to select only the fields you want.
- **Step-by-step setup guides** — Each integration has an in-app guide: a direct link to the right settings page, the exact steps to create the credential, and the scopes to grant.

**Improved**

- **Every investigation number carries its filter** — Counts, breakdowns and samples come from tools that return the exact filter behind each figure, so a number can be reproduced. Counts were verified exact against a 917,623-row workspace.
- **Success and failure mean the right thing per tool** — Outcome words are almost never literal field values, so the AI discovers what success and failure mean for each tool before counting.
- **Measured impact counts both sides** — Impact numbers were failure-biased, reporting 7 successes when checkout had 138. A checkout investigation now reports 427 events, 224 failed and 138 succeeded, matching a direct data lookup.

**Fixed**

- **Investigation verdicts stopped contradicting themselves** — The headline verdict came from an earlier draft the report sometimes went on to reject, and was cut off mid-sentence. It now comes from the written analysis.
- **Ruled-out explanations are evidence-backed** — The ruled-out section came from a separate model call with no evidence attached and sometimes invented confirmations. An explanation with no supporting data is now labelled unsupported rather than ruled out.
- **Chats survive a hard reload** — A refresh landing while the server was restarting blanked the conversation list. A failed fetch is treated as "try again" rather than "you have no chats".

---

## May 29 – June 6, 2026 — The company brain

The first working product: the pipeline that turns connected SaaS data into one searchable knowledge graph, and the investigator on top of it.

**New**

- **Ask why, and get a cited answer** — A diagnostic question runs a full investigation across your connected tools: narrowing to the relevant topics, pulling in related records, weighing evidence, arguing competing explanations and writing a cited conclusion, with each stage streaming live.
- **One knowledge graph** — Records from every tool become typed entities and relationships. The same customer or version mentioned in different tools resolves to a single thing, and every extracted fact is checked against its source sentence before entering the graph.
- **Automatic deduplication** — A four-pass cascade collapses records that say the same thing even when worded differently. Every duplicate stays preserved and traceable to its source.
- **Topics and umbrella themes** — Records that mean the same thing cluster into topics, and related topics roll up into named umbrellas, so you can enter your data by subject.
- **Answers carry real numbers** — Investigations quantify impact directly from your analytics, payment and error data: total events, distinct users affected, success versus failure counts and a per-version comparison.
- **Visual graph explorer** — Search and filter by tool, node type and connection type, with colour-coded nodes sized by connectivity and a detail panel showing neighbours, verified facts and the raw source payload.
- **Timing, reference and similarity links** — The graph connects records that happened close together, records whose text names another record's ticket or commit, and records that read as highly similar — the deploy → error spike → failed charge chain.
- **See one record travel the pipeline** — Watch a real record's journey through ingest, dedup, embedding, routing, extraction, verification, entity resolution, graph write and topic assignment.
- **Data-shape alerts** — A watchdog compares each tool's current data against its baseline and raises alerts when fields are added, removed or change type.

**Improved**

- **Structured records carry real meaning** — Records that are mostly fields with almost no prose — charges, analytics events, files — are described as a readable sentence built from their own field values, so they can be matched semantically instead of being invisible to search.
- **Fast lookups** — "Show me" and "how many" questions return matching records and a count instead of sitting on the slow investigation path.

**Fixed**

- **Citations open the real record** — Citation chips carried only a reference, so the detail panel came up empty.
- **Topics no longer float disconnected** — Topics survived the graph's node budget but their member records did not, so topics rendered with no connections.
- **Builds recover from a crash** — If a build crashed, the button refused to start a new one forever.
