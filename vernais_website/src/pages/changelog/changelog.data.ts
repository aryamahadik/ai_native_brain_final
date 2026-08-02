/**
 * Changelog data — the single source of truth for /changelog.
 *
 * Entries are ordered newest first and rendered by `ChangelogPage`. Each release
 * groups its items by `kind`, which also drives the filter chips and the tag
 * pills, so adding a release is a data edit and never a layout edit.
 *
 * COPY RULE (site-wide, see CLAUDE.md): no em dash, en dash, or spaced hyphen in
 * visible text. `lead` and `text` are separate fields precisely so a release note
 * never needs a dash to separate its label from its sentence. Compound hyphens
 * (real-time, root-cause, first-party) are fine.
 */

export type ChangeKind = 'new' | 'improved' | 'fixed';

export interface ChangeItem {
  kind: ChangeKind;
  /** Short bolded label that opens the line, e.g. "Wire". */
  lead: string;
  /** One sentence of plain, customer-facing detail. */
  text: string;
}

export interface Release {
  /** URL fragment, e.g. "2026-07-31". Stable: links to it are shareable. */
  id: string;
  /** Machine date for <time datetime>. */
  iso: string;
  /** Display date shown on the entry and in the rail. */
  date: string;
  /** Short rail label, e.g. "Jul 31". */
  short: string;
  title: string;
  summary: string;
  items: ChangeItem[];
}

/** Human label for each kind, used by the filter chips and the group headings. */
export const KIND_LABEL: Record<ChangeKind, string> = {
  new: 'New',
  improved: 'Improved',
  fixed: 'Fixed',
};

/** Render order for the grouped sections inside a release. */
export const KIND_ORDER: ChangeKind[] = ['new', 'improved', 'fixed'];

export const RELEASES: Release[] = [
  {
    id: '2026-08-01',
    iso: '2026-08-01',
    date: 'August 1, 2026',
    short: 'Aug 1',
    title: 'Meetings you can see and hear',
    summary:
      'Screen shares carry their sound, calls are loud enough to hear, and a stopped share no longer leaves everyone staring at a black screen. Attach a Codex page to the AI the same way you attach a file, and the document formats that quietly failed on the server now read everywhere.',
    items: [
      {
        kind: 'new',
        lead: 'Share your screen with its sound',
        text: 'A shared tab or window now carries its audio, so a video, a demo or a recording is heard by everyone instead of played in mime. Music and soundtracks are sent at full stereo quality rather than as speech, and your local screen recording captures the sound too.',
      },
      {
        kind: 'new',
        lead: 'Change your microphone, speaker or camera mid-call',
        text: 'A small arrow on the Mute and Camera buttons opens the device list, so you can pick a headset you plugged in after joining, switch to the other camera, or send the sound to a different speaker without leaving and rejoining. Devices that appear or disappear during the call update the list on their own.',
      },
      {
        kind: 'new',
        lead: 'Calendar privacy is a setting, not a rule',
        text: 'A switch under Settings, Members and permissions controls whether admins can see more than Busy on events they are not part of. It is off by default, so an admin sees exactly what everyone else sees, and only someone who can manage the workspace sees the switch or is affected by it.',
      },
      {
        kind: 'improved',
        lead: 'Meetings are loud enough to hear',
        text: 'Calls came through too quietly, and turning your volume up did not help because the meeting was already playing at full. Everyone now comes through louder and the quietest people gain the most, so a colleague on a laptop microphone across the room rises to meet someone on a headset.',
      },
      {
        kind: 'fixed',
        lead: 'A stopped screen share no longer leaves a black screen',
        text: 'When you stopped presenting, your own window cleared but everybody else kept a full size black rectangle labelled Presenting for the rest of the call, with nothing to click to remove it. The share now disappears for everyone the moment it ends, and the call re-checks itself so it can never stay stuck.',
      },
      {
        kind: 'fixed',
        lead: 'Everyone sees the same meeting layout',
        text: 'With two people in a call the tiles could be laid out as two full width bands that cut off the top and bottom of the picture, and which one you got depended on the exact size of your window, so the same call looked right for one person and broken for the other. Two people now sit side by side, and no tile can be stretched wider than the picture it holds.',
      },
      {
        kind: 'fixed',
        lead: 'Blocked meeting audio can be switched back on',
        text: 'Browsers refuse to play sound that nobody has clicked to allow, and when that happened the call was simply silent with nothing to say why. There is now a button that turns it on.',
      },
      {
        kind: 'fixed',
        lead: 'Vernais looks like itself everywhere',
        text: 'Outside Wire the assistant was drawn with a generated human face, so the Team list, the activity feed and its own profile card showed a stranger. It now carries its own mark on every surface, sits in line with everyone else in a conversation, and its profile no longer reports it as offline.',
      },
      {
        kind: 'new',
        lead: 'Attach a Codex page',
        text: 'Pick pages from your workspace and the AI reads them in full, keeping headings, checklists, tables and spreadsheet cells rather than flattening everything into plain text. Search across your pages, tick as many as you need, and each one attaches as a snapshot of the version you chose.',
      },
      {
        kind: 'new',
        lead: 'One menu for everything you attach',
        text: 'The plus button now offers files and images, or pages from your workspace. Attached pages open in the side panel exactly like a file, so you can see what the AI was given.',
      },
      {
        kind: 'fixed',
        lead: 'PDFs and spreadsheets open again',
        text: 'The document readers were missing from the server, so Word, Excel, PowerPoint and PDF attachments came back empty and the message blamed your file. Every document format now reads on a clean install, and coverage went from 26 of 35 test files to 34.',
      },
      {
        kind: 'fixed',
        lead: 'No more guessing at a file it could not read',
        text: 'When an attachment failed, the AI was being asked to describe the file from its name, so a CV it never opened came back summarised. It now says plainly that it could not read the file, and gives the real reason.',
      },
      {
        kind: 'fixed',
        lead: 'A missing reader is named as a server problem',
        text: 'A file the server cannot open is reported as a server problem with the fix, not as a broken document. Older Word and PowerPoint files now say which format to save as instead of returning a parser error.',
      },
      {
        kind: 'improved',
        lead: 'More formats, and faster',
        text: 'Databases, GIF screenshots and archives read for the first time, and Word, Excel and PowerPoint keep working even if a reader is unavailable. A short PDF that used to spend 31 seconds in image recognition now opens in under a second.',
      },
    ],
  },
  {
    id: '2026-07-31',
    iso: '2026-07-31',
    date: 'July 31, 2026',
    short: 'Jul 31',
    title: 'The AI leaves the chat box',
    summary:
      'Vernais now works wherever you do: tag it in team chat, hand it any file, ask it to write a page. Initiatives finally carry the whole investigation instead of losing it at creation.',
    items: [
      {
        kind: 'new',
        lead: 'Vernais in Wire',
        text: 'Tag the AI in any channel or direct message and it answers inline, reading the thread and your connected data. Read only, under the permissions of whoever asked.',
      },
      {
        kind: 'new',
        lead: 'Conversations into initiatives',
        text: 'Ask Vernais to turn a Wire discussion into initiatives. It splits the conversation into distinct topics and shows a card with checkboxes. Nothing is written until you tick and click.',
      },
      {
        kind: 'new',
        lead: 'Build your own charts',
        text: 'A chart explorer over your knowledge graph: 329 fields across 24 tables, drag onto axes and filters, 21 chart types plus KPI tiles, tables and pivots. Save into cross-filtering dashboards, export to CSV.',
      },
      {
        kind: 'new',
        lead: 'Attach almost any file',
        text: '21 formats verified readable, up from images and plain text. Photos and charts are described, screenshots are read at 99.1% character accuracy, and every file opens in a side panel showing the exact text the AI was given.',
      },
      {
        kind: 'new',
        lead: 'Ask for a document or a web page',
        text: 'Vernais drafts a full Codex page, or a self-contained web page with its own styling. Both render live, you revise by asking, one click publishes.',
      },
      {
        kind: 'new',
        lead: 'Spreadsheets and real block editing in Codex',
        text: 'A spreadsheet block with 500+ formulas, sort, filter and tabs. Select all escalates from text to block to page, and copy, cut and paste keep a block type instead of flattening it.',
      },
      {
        kind: 'new',
        lead: 'A sample dataset in one click',
        text: 'Import a demo company across every connector with the graph already built, so Data and investigations have something to show immediately. It never touches your own chat, pages, calendar or connections.',
      },
      {
        kind: 'improved',
        lead: 'Far more of the right evidence',
        text: 'Retrieval picks a strategy per question instead of always taking the top matches. On an independent benchmark, evidence recall went from 42.5% to 86.2%.',
      },
      {
        kind: 'improved',
        lead: 'Web search leads with authority',
        text: 'First-party sources rank separately from topical relevance, and disagreement between sources is surfaced. Authoritative results in the top five went from 44% to 63%, and content-farm results went from 4 to 0.',
      },
      {
        kind: 'improved',
        lead: 'Measure on your cadence',
        text: 'Choose how often a locked metric is read. Each rate carries a confidence interval, and a move must clear both a statistical and a practical bar before it counts as improvement.',
      },
      {
        kind: 'improved',
        lead: 'Faster to open',
        text: 'A hard-coded five second loading wait is gone, first load downloads 33% less code, and creating a workspace takes about 2 seconds instead of 40.',
      },
      {
        kind: 'improved',
        lead: 'Prices read "Coming soon"',
        text: 'Everything is free to try, so no figure is shown on the site or in the product. Capacity, limits and support lines are unchanged.',
      },
      {
        kind: 'improved',
        lead: 'Renamed sections',
        text: 'Live chat is now Wire, Pages is Codex, and Calendar is Beam. Your conversations, pages and events are untouched.',
      },
      {
        kind: 'fixed',
        lead: 'Initiatives keep the investigation',
        text: 'Evidence rows read "Grounded fact cited in the investigation" with nothing behind them, and event counts read 0. The investigation is now captured whole at Generate.',
      },
      {
        kind: 'fixed',
        lead: 'Evidence tagged later actually counts',
        text: 'A proposal tagged from chat, Wire, a page or a transcript now lands in Validate or Decide and moves the confidence, instead of being discarded.',
      },
      {
        kind: 'fixed',
        lead: 'Confidence stopped reading 76%',
        text: 'Every initiative showed exactly 76%. The score tracks the verified evidence pass rate again, so the number carries information.',
      },
      {
        kind: 'fixed',
        lead: 'Screen share keeps your camera',
        text: 'Sharing replaced the presenter tile, so your face vanished and did not return. Each camera and screen is now its own tile, with Auto, Grid and Speaker layouts.',
      },
      {
        kind: 'fixed',
        lead: 'Opening an initiative is instant',
        text: 'Decide made a live AI call on every page open because a cached verdict read as a miss. That went from 6.95s to 0.05s.',
      },
      {
        kind: 'fixed',
        lead: 'Renaming yourself applies everywhere',
        text: 'Old messages, comments and invites kept your previous name and avatar. Both now resolve fresh on every read.',
      },
      {
        kind: 'fixed',
        lead: 'Stopping a scrape stops it',
        text: 'Stop left the crawl and its browser running, and one conversation cleanup could kill another conversation scrape.',
      },
    ],
  },

  {
    id: '2026-07-26',
    iso: '2026-07-26',
    date: 'July 26, 2026',
    short: 'Jul 26',
    title: 'A new brain and a new face',
    summary:
      'The AI chat was rebuilt from scratch, and the investigator behind it became a tool-using agent you can watch work.',
    items: [
      {
        kind: 'new',
        lead: 'A completely rebuilt AI chat',
        text: 'Persistent threads, expandable live reasoning, file attachments, and far better markdown, table and code rendering.',
      },
      {
        kind: 'new',
        lead: 'Watch the AI investigate',
        text: 'The investigator decides what to look at next instead of following a fixed script, streaming a live timeline into chat. Its toolkit grew from 11 to 15 tools, including tracing the real connection between two records.',
      },
      {
        kind: 'new',
        lead: 'Investigation to initiative in one click',
        text: 'Generate a full initiative, with problem statement, signal clusters, hypotheses and proposed solutions, without re-running anything. Over 10 minutes down to 15 to 40 seconds.',
      },
      {
        kind: 'new',
        lead: 'Split one investigation into several',
        text: 'When an investigation surfaces more than one distinct problem, you can create them separately, merge them, or group them your way.',
      },
      {
        kind: 'new',
        lead: 'Coverage check',
        text: 'Every investigation estimates how much of the relevant evidence it actually found, and flags the answer as thin when it did not find enough.',
      },
      {
        kind: 'new',
        lead: 'AI inside a page',
        text: 'Rewrite, continue or generate a block from the block menu, generate rows for an empty table, and diff two versions before restoring.',
      },
      {
        kind: 'improved',
        lead: 'Graph rebuild 19x faster and repeatable',
        text: 'A full rebuild of the same data dropped from 417s to 21.5s, and two runs on identical data now produce an identical graph, which was never true before. A silent 20,000 row limit that left large workspaces quietly building an incomplete graph is gone.',
      },
      {
        kind: 'improved',
        lead: 'One Filter control everywhere',
        text: 'Seven sections lost their crowded left rails for a single Filter dropdown, and Settings became its own full-screen destination.',
      },
      {
        kind: 'improved',
        lead: 'Data shows the whole graph',
        text: 'A Max nodes control with presets or All, replacing a hard 5,000 node cap that hid the rest of a 20,000 node workspace.',
      },
      {
        kind: 'improved',
        lead: 'Storage works like a real drive',
        text: 'Word, PowerPoint and Excel preview in the browser, search reads inside documents, and you can multi-select to copy, move or delete.',
      },
      {
        kind: 'improved',
        lead: 'Richer execution',
        text: 'Formatted task descriptions, each selected solution getting its own task group, and a board that loads in 15ms instead of 5,027ms.',
      },
      {
        kind: 'fixed',
        lead: 'The answer is no longer thrown away',
        text: 'Long investigations showed "Investigation complete" and then "synthesis unavailable". The real answer had been written and discarded because an internal timer fired mid-composition.',
      },
      {
        kind: 'fixed',
        lead: 'Take a reading returns real numbers',
        text: 'Readings reported 0 for three different reasons that all looked identical on screen. It now reads real telemetry, and when it genuinely cannot, it says why.',
      },
      {
        kind: 'fixed',
        lead: 'Data filters search everything',
        text: 'Filters applied to only the first few thousand rows while the badges counted the whole graph, so a filter could return an empty table.',
      },
      {
        kind: 'fixed',
        lead: 'Drag and drop sticks',
        text: 'Moving a card or changing a stage often appeared to do nothing. A request already in flight answered with the old state about 62% of the time.',
      },
      {
        kind: 'fixed',
        lead: 'Confidence agrees with itself',
        text: 'A high verdict could render as 65%, because the list row and the detail page computed confidence two different ways.',
      },
      {
        kind: 'fixed',
        lead: 'Records read like records',
        text: 'Opening a record showed a REST URL and a blob of JSON. It now shows the ticket reference people quote, plus status, priority, assignee and type.',
      },
      {
        kind: 'fixed',
        lead: 'The grey application error screen is gone',
        text: 'Any single failure blanked the whole app. There is now a real error screen with retry, and a stale tab after a deploy heals itself.',
      },
    ],
  },

  {
    id: '2026-07-19',
    iso: '2026-07-19',
    date: 'July 19, 2026',
    short: 'Jul 19',
    title: 'A workspace a team lives in',
    summary:
      'Collaborative pages, real video meetings that transcribe themselves, and a public product site, with a nine round security audit underneath.',
    items: [
      {
        kind: 'new',
        lead: 'Live collaborative editing',
        text: 'Multiple people write in the same Codex page at once, edits merging character by character, each teammate caret shown as a named coloured line. One Share control covers Private, Workspace can view, and Workspace can edit.',
      },
      {
        kind: 'new',
        lead: 'Page version history',
        text: 'Automatic checkpoints roughly every 45 seconds of real editing, with a read-only preview, a block-level diff and undoable restore.',
      },
      {
        kind: 'new',
        lead: 'Meetings that transcribe themselves',
        text: 'Calls run on our own service, and a meeting can be transcribed for the whole room rather than just whoever has the tab open, saved per speaker into the meeting transcript page.',
      },
      {
        kind: 'new',
        lead: 'vernais.com',
        text: 'A public product site: home, how it works, pricing, integrations, security, docs, contact and feature pages. Booking a demo works end to end, with a branded confirmation and a calendar invite.',
      },
      {
        kind: 'new',
        lead: 'A 50 guide help library',
        text: 'Written guides covering asking questions, connecting tools, building the graph, initiatives, meetings, scraping and permissions, with live search and an on this page rail.',
      },
      {
        kind: 'new',
        lead: 'Invite codes and company accounts',
        text: 'Access is invite-gated with single-use codes, and colleagues on the same verified company domain join the shared plan instead of each creating a parallel subscription.',
      },
      {
        kind: 'new',
        lead: 'Bookmarkable URLs',
        text: 'Every section and the things inside it have a real URL. Back and forward work, and a refresh no longer drops you on the dashboard.',
      },
      {
        kind: 'new',
        lead: 'Export your work',
        text: 'Data to CSV, Excel or JSON. A Codex page to Markdown, HTML or PDF including tables. The activity log honouring the active filter.',
      },
      {
        kind: 'new',
        lead: 'Automatic per-connection sync',
        text: 'Set a connection to sync itself every 15 minutes, hour, 6 hours or day. An unchanged page costs nothing and creates no duplicates.',
      },
      {
        kind: 'improved',
        lead: 'Chat answers in about a second',
        text: 'The extra model call before every message is gone and answers stream as they are written. A reply starts in about 0.8s, instead of 1 to 3s with occasional 20s stalls.',
      },
      {
        kind: 'improved',
        lead: 'Your data is locked down',
        text: 'A nine round security audit closed over 145 findings: cross-workspace leaks, ID guessing on files, unsafe outbound requests, session and cookie hardening, and rate limiting.',
      },
      {
        kind: 'improved',
        lead: 'The call is a real window',
        text: 'Drag, resize, minimise to a picture in picture pill or go fullscreen, and keep using the app mid-call. A green room lets you check camera and mic before joining.',
      },
      {
        kind: 'improved',
        lead: 'Readable knowledge graph',
        text: 'The graph laid thousands of nodes out with spacing tuned for dozens. On a real 4,851 node graph, overlapping nodes went from 205 pairs to zero.',
      },
      {
        kind: 'improved',
        lead: 'Pages load faster under load',
        text: 'Nine parts of the app opened a new database connection per query. Pooling took a representative call from 2,009ms to 13ms under 32 concurrent requests.',
      },
      {
        kind: 'fixed',
        lead: 'The AI says when it cannot prove something',
        text: 'An investigation only states a cause when the evidence chain holds up. Otherwise it returns a clearly labelled hypothesis and names the measurement it is missing.',
      },
      {
        kind: 'fixed',
        lead: 'Wire messages arrive instantly',
        text: 'In production the live connection was rejected before it opened, so new messages only appeared when you switched sections.',
      },
      {
        kind: 'fixed',
        lead: 'Signing in lands you in the right account',
        text: 'Three compounding problems meant you could sign in as yourself and open somebody else workspace.',
      },
      {
        kind: 'fixed',
        lead: 'Verification and reset emails arrive',
        text: 'Branded emails were accepted by the relay and then dropped before the inbox, because two required headers were missing.',
      },
      {
        kind: 'fixed',
        lead: 'Storage downloads work in production',
        text: 'Downloads and inline previews that failed with "site can not be reached" are fixed, alongside single click folders and a right click menu.',
      },
    ],
  },

  {
    id: '2026-07-10',
    iso: '2026-07-10',
    date: 'July 10, 2026',
    short: 'Jul 10',
    title: 'A rebuilt interface, and code-aware execution',
    summary:
      'Every section re-authored on one design system, landing alongside downloadable reports, per-person permissions, and an execution phase that reaches into real code and then watches production for the regression it caused.',
    items: [
      {
        kind: 'new',
        lead: 'Downloadable initiative reports',
        text: 'Every initiative auto-generates a report covering the finding, evidence, hypotheses, decision, metrics and sources, downloadable as a designed PDF with a cover, contents and charts.',
      },
      {
        kind: 'new',
        lead: 'Per-person permissions',
        text: 'The owner ticks each capability for each teammate and their navigation reacts immediately. A section they lose access to disappears without a reload.',
      },
      {
        kind: 'new',
        lead: 'Branches, pull requests and merges from a task',
        text: 'Create a branch from a task, watch its commits, pull requests and build checks appear automatically, then merge from inside the task.',
      },
      {
        kind: 'new',
        lead: 'Regressions file themselves',
        text: 'After a merge the task enters a soak window where your error data is scanned and scored against that branch, commits and release. A confident match is auto-filed as a regression bug.',
      },
      {
        kind: 'new',
        lead: 'Design your own workflows',
        text: 'Drag states around a canvas, draw arrows between them, rename stages and set a workflow live. Board columns and allowed moves follow it.',
      },
      {
        kind: 'new',
        lead: 'Command palette',
        text: 'One keystroke searches initiatives, tasks, products, pages, meetings, team members and knowledge graph records in one place.',
      },
      {
        kind: 'new',
        lead: 'Five new tabs per connection',
        text: 'Events, Logs, Webhooks with a unique inbound URL and signing secret, plus Permissions and Settings.',
      },
      {
        kind: 'improved',
        lead: 'One design system across 19 sections',
        text: 'Consistent cards, hairline tables, per-section sub-navigation and tuned dark and light themes. Behaviour and data are unchanged.',
      },
      {
        kind: 'improved',
        lead: 'The graph updates itself',
        text: 'Records added by a sync, and pages from a web scrape, join the graph without pressing Run AI Brain, matched against everything already there.',
      },
      {
        kind: 'improved',
        lead: 'One assistant, no routing delay',
        text: 'Chat no longer runs a separate classifier before answering. Every message goes into a single loop that decides for itself which tool to use.',
      },
      {
        kind: 'improved',
        lead: 'Measure tracks a set of metrics',
        text: 'A north star metric plus supporting metrics, each with its own formula, receipt, baseline and change.',
      },
      {
        kind: 'improved',
        lead: 'Permissions enforced, not just hidden',
        text: 'Every mutating action checks the caller permissions on the server too: integrations, graph rebuild, investigations, billing, team and reports.',
      },
      {
        kind: 'improved',
        lead: 'New Vernais branding',
        text: 'A new wordmark and mark throughout, with real photographic artwork on sign-in and onboarding.',
      },
      {
        kind: 'fixed',
        lead: 'Account takeover and privilege escalation closed',
        text: 'Password reset and invite tokens could be returned to unauthenticated callers on a particular deploy configuration, and a user could escalate themselves to platform administrator through the email change flow.',
      },
      {
        kind: 'fixed',
        lead: 'Chat and web search after a provider outage',
        text: 'One model provider started timing out on every call, silently breaking answers and search. Requests now fall back transparently.',
      },
      {
        kind: 'fixed',
        lead: 'Investigations no longer look stuck',
        text: 'A running investigation collapsed all its stages into a single row, so it appeared frozen for minutes.',
      },
    ],
  },

  {
    id: '2026-07-02',
    iso: '2026-07-02',
    date: 'July 2, 2026',
    short: 'Jul 2',
    title: 'Closing the loop',
    summary:
      'Execution became AI-planned, and a new Measure phase plus a Launches section answer the question the workflow never could: did the thing you shipped actually work?',
    items: [
      {
        kind: 'new',
        lead: 'Measure, the fifth phase',
        text: 'Every investigation derives one tracking metric with the full formula and the counts behind it. Lock that value as a baseline, take readings, and mark the work shipped, paused or rolled back.',
      },
      {
        kind: 'new',
        lead: 'Launches',
        text: 'A post-ship outcomes view listing every initiative metric as an improving or regressing trend card, with breakdowns by owner, impact and product.',
      },
      {
        kind: 'new',
        lead: 'The AI plans the work',
        text: 'Moving to execution hands the chosen solution to the AI, which reads the investigation evidence and breaks it into the minimum complete set of tasks. You review and approve before anything is created.',
      },
      {
        kind: 'new',
        lead: 'Engineering tasks arrive with the code located',
        text: 'A technical task attaches the concrete issues to address plus the specific files and line numbers where each one lives.',
      },
      {
        kind: 'new',
        lead: 'Storage',
        text: 'A file browser over everything the product produces or you upload: recordings, initiative files, reports, chat attachments and scrapes, with auto-organised folders, search, preview and a live quota meter.',
      },
      {
        kind: 'new',
        lead: 'Dashboard',
        text: 'A live overview built from your own data: signal volume, source health, average confidence, decision-ready initiatives and where your team time is going.',
      },
      {
        kind: 'new',
        lead: 'My tasks',
        text: 'A personal queue gathering everything assigned to you across every initiative, with board, list and table views.',
      },
      {
        kind: 'new',
        lead: 'Readable IDs',
        text: 'IN-12 for an initiative, IN-12-H1 for a hypothesis, IN-12-S1 for a solution and IN-12-T1 for a task, shown everywhere.',
      },
      {
        kind: 'improved',
        lead: 'Data is the single knowledge hub',
        text: 'The separate Graph and Sources sections folded into Data, with one filter rail driving a Table and Graph toggle plus a Scraped tab.',
      },
      {
        kind: 'improved',
        lead: 'Hypotheses show their evidence',
        text: 'Each opens onto the cited records with source and timestamp, a step by step causal chain, and a confidence broken into the six factors that produced it.',
      },
      {
        kind: 'improved',
        lead: 'Faster web answers',
        text: 'Searches for one question run in parallel rather than sequentially. Six searches went from 23.1s to 4.8s.',
      },
      {
        kind: 'improved',
        lead: 'Click any number',
        text: 'Signal counts, evidence factors and cluster figures across Identify and Validate open the Data browser filtered to exactly those records.',
      },
      {
        kind: 'improved',
        lead: 'Integration credentials encrypted at rest',
        text: 'API keys and tokens are encrypted before storage, and sensitive endpoints are rate limited.',
      },
      {
        kind: 'fixed',
        lead: 'Clusters stopped filling with noise',
        text: 'Identify clustered the investigation broad measurement scope, so a checkout investigation showed clusters of unrelated repository activity. It now clusters only the grounded evidence.',
      },
      {
        kind: 'fixed',
        lead: 'Chat answers general questions again',
        text: 'Asking about a definition, a concept or a public product specs could return a refusal, sometimes after it had already searched the web.',
      },
      {
        kind: 'fixed',
        lead: 'Leaving chat mid-answer',
        text: 'Switching sections while an answer was streaming destroyed the whole chat and killed the live progress. It now keeps running in the background.',
      },
    ],
  },

  {
    id: '2026-06-23',
    iso: '2026-06-23',
    date: 'June 23, 2026',
    short: 'Jun 23',
    title: 'Accounts, teams, and eight new sections',
    summary:
      'Vernais stopped being a single-user tool. Real accounts, isolated workspaces and billing landed first, then the sections that turn an AI root-cause answer into scheduled work.',
    items: [
      {
        kind: 'new',
        lead: 'Accounts and isolated workspaces',
        text: 'Email and password sign-in with secure sessions, plus workspaces you create or join by invite code. Each workspace gets its own isolated database, so chat, knowledge graph and AI memory never leak between them.',
      },
      {
        kind: 'new',
        lead: 'Sign in with Google',
        text: 'A Continue with Google option next to email sign-in, with existing accounts linkable.',
      },
      {
        kind: 'new',
        lead: 'Initiatives',
        text: 'Turn an investigation into a tracked initiative in one click, carrying the problem statement, root cause, confidence and evidence. It moves through Identify, Validate, Decide and Act with competing hypotheses, ranked solutions and a scheduling board.',
      },
      {
        kind: 'new',
        lead: 'Evidence from everywhere',
        text: 'Tag an initiative from a Wire message, a meeting transcript or a Codex page and it becomes a tracked signal, cleaned up, judged for relevance and sorted, with repeats merged rather than duplicated.',
      },
      {
        kind: 'new',
        lead: 'Wire',
        text: 'Real-time team chat: channels in categories, private channels, direct and group messages, forwarding, replies, edits, pins, reactions, mentions, typing indicators, file uploads and search. Encrypted at rest, with optional end-to-end encryption for one to one messages.',
      },
      {
        kind: 'new',
        lead: 'Codex',
        text: 'A block editor with a slash menu, headings, to-dos, tables, code, callouts, toggles, mentions, comments, templates and databases with formulas. Import a PDF, Word, Excel or PowerPoint file straight into a page as editable content.',
      },
      {
        kind: 'new',
        lead: 'Beam',
        text: 'Month, week and day calendar views with guests, reminders, repeat rules and overlapping events laid out side by side, plus availability and inline scheduling. Guests can propose an alternative time.',
      },
      {
        kind: 'new',
        lead: 'Video meetings that transcribe',
        text: 'Calls run in the app with a participant grid, screen share, chat and live captions. With recording on, the transcript is filed as a dated page and as evidence on the linked initiative.',
      },
      {
        kind: 'new',
        lead: 'Data, Inbox and Activity log',
        text: 'A full-width browser over every node in your knowledge graph with search, filters and a detail drawer. Meeting and invite alerts that refresh on their own. A time-stamped feed of every meaningful action.',
      },
      {
        kind: 'new',
        lead: 'Settings, plans and usage',
        text: 'Nine panes covering profile, security and sessions, notifications, workspace, members and permissions, invitations, plan and appearance, with live usage meters and enforced workspace and seat caps.',
      },
      {
        kind: 'new',
        lead: 'Web research with confirmation',
        text: 'Say what you want researched and the AI walks you through page count and depth, finds the sources, flags which are paywalled and asks before including them, then scrapes with a live progress panel you can stop.',
      },
      {
        kind: 'new',
        lead: 'Admin portal',
        text: 'A separate back office to search and inspect every account, manage plans, discounts, credits and limits, and read an append-only audit trail with before and after diffs.',
      },
      {
        kind: 'improved',
        lead: 'Attached documents read properly',
        text: 'Scanned PDFs, images, Word, Excel, PowerPoint, HTML and CSV extract cleanly, keeping tables and headings, and stay in context for the whole conversation.',
      },
      {
        kind: 'improved',
        lead: 'A Sources panel for web answers',
        text: 'Clicking the sources pill opens a side panel of source cards with favicon, publisher, title and snippet.',
      },
      {
        kind: 'improved',
        lead: 'Real syncing across every connector',
        text: 'Live endpoints, pagination styles, primary keys and cursors now drive syncing for every supported integration.',
      },
    ],
  },

  {
    id: '2026-06-16',
    iso: '2026-06-16',
    date: 'June 16, 2026',
    short: 'Jun 16',
    title: 'Chat becomes the front door',
    summary:
      'Chat grew a real conversation workspace and learned to answer from your connected data, from a live web search, or from a full investigation.',
    items: [
      {
        kind: 'new',
        lead: 'Saved conversation threads',
        text: 'Start a new chat, search past conversations, rename or delete them, and jump back into any thread with its full history.',
      },
      {
        kind: 'new',
        lead: 'Live web search with citations',
        text: 'Ask about something outside your workspace and chat runs real searches, opens the best pages, and answers with inline citations plus a live timeline of every query and page read.',
      },
      {
        kind: 'new',
        lead: 'Grounded data lookups',
        text: 'Ask about your connected data and get a count of matching records with the rows behind it, computed from the records rather than generated by the model.',
      },
      {
        kind: 'new',
        lead: 'File attachments',
        text: 'Attach PDFs, Word, Excel, PowerPoint, CSVs, code, logs and images up to 25 MB and ask about them.',
      },
      {
        kind: 'new',
        lead: 'Connect, test and sync your tools',
        text: 'Enter credentials, run a one click connection test, pick which streams to sync, and drill into a searchable field tree with fill rate bars to select only the fields you want.',
      },
      {
        kind: 'new',
        lead: 'Step by step setup guides',
        text: 'Each integration has an in-product guide: a direct link to the right settings page, the exact steps to create the credential, and the scopes to grant.',
      },
      {
        kind: 'improved',
        lead: 'Every investigation number carries its filter',
        text: 'Counts, breakdowns and samples come from tools that return the exact filter behind each figure, so a number can be reproduced. Counts were verified exact against a 917,623 row workspace.',
      },
      {
        kind: 'improved',
        lead: 'Success and failure mean the right thing per tool',
        text: 'Outcome words are almost never literal field values, so the AI discovers what success and failure mean for each tool before counting.',
      },
      {
        kind: 'improved',
        lead: 'Measured impact counts both sides',
        text: 'Impact numbers were failure-biased, reporting 7 successes when checkout had 138. A checkout investigation now reports 427 events, 224 failed and 138 succeeded, matching a direct data lookup.',
      },
      {
        kind: 'fixed',
        lead: 'Investigation verdicts stopped contradicting themselves',
        text: 'The headline verdict came from an earlier draft the report sometimes went on to reject, and was cut off mid-sentence. It now comes from the written analysis.',
      },
      {
        kind: 'fixed',
        lead: 'Ruled out explanations are evidence-backed',
        text: 'The ruled out section came from a separate model call with no evidence attached and sometimes invented confirmations. An explanation with no supporting data is now labelled unsupported rather than ruled out.',
      },
      {
        kind: 'fixed',
        lead: 'Chats survive a hard reload',
        text: 'A refresh landing while the server was restarting blanked the conversation list. A failed fetch is treated as "try again" rather than "you have no chats".',
      },
    ],
  },

  {
    id: '2026-06-06',
    iso: '2026-06-06',
    date: 'June 6, 2026',
    short: 'Jun 6',
    title: 'The company brain',
    summary:
      'The first working product: the pipeline that turns connected tool data into one searchable knowledge graph, and the investigator on top of it.',
    items: [
      {
        kind: 'new',
        lead: 'Ask why, and get a cited answer',
        text: 'A diagnostic question runs a full investigation across your connected tools: narrowing to the relevant topics, pulling in related records, weighing evidence, arguing competing explanations and writing a cited conclusion, with each stage streaming live.',
      },
      {
        kind: 'new',
        lead: 'One knowledge graph',
        text: 'Records from every tool become typed entities and relationships. The same customer or version mentioned in different tools resolves to a single thing, and every extracted fact is checked against its source sentence before entering the graph.',
      },
      {
        kind: 'new',
        lead: 'Automatic deduplication',
        text: 'A four pass cascade collapses records that say the same thing even when worded differently. Every duplicate stays preserved and traceable to its source.',
      },
      {
        kind: 'new',
        lead: 'Topics and umbrella themes',
        text: 'Records that mean the same thing cluster into topics, and related topics roll up into named umbrellas, so you can enter your data by subject.',
      },
      {
        kind: 'new',
        lead: 'Answers carry real numbers',
        text: 'Investigations quantify impact directly from your analytics, payment and error data: total events, distinct users affected, success versus failure counts and a per version comparison.',
      },
      {
        kind: 'new',
        lead: 'Visual graph explorer',
        text: 'Search and filter by tool, node type and connection type, with colour-coded nodes sized by connectivity and a detail panel showing neighbours, verified facts and the raw source payload.',
      },
      {
        kind: 'new',
        lead: 'Timing, reference and similarity links',
        text: 'The graph connects records that happened close together, records whose text names another record ticket or commit, and records that read as highly similar, giving you the deploy to error spike to failed charge chain.',
      },
      {
        kind: 'new',
        lead: 'See one record travel the pipeline',
        text: 'Watch a real record journey through ingest, dedup, embedding, routing, extraction, verification, entity resolution, graph write and topic assignment.',
      },
      {
        kind: 'new',
        lead: 'Data shape alerts',
        text: 'A watchdog compares each tool current data against its baseline and raises alerts when fields are added, removed or change type.',
      },
      {
        kind: 'improved',
        lead: 'Structured records carry real meaning',
        text: 'Records that are mostly fields with almost no prose, such as charges, analytics events and files, are described as a readable sentence built from their own field values, so they can be matched semantically instead of being invisible to search.',
      },
      {
        kind: 'improved',
        lead: 'Fast lookups',
        text: 'Show me and how many questions return matching records and a count instead of sitting on the slow investigation path.',
      },
      {
        kind: 'fixed',
        lead: 'Citations open the real record',
        text: 'Citation chips carried only a reference, so the detail panel came up empty.',
      },
      {
        kind: 'fixed',
        lead: 'Topics no longer float disconnected',
        text: 'Topics survived the graph node budget but their member records did not, so topics rendered with no connections.',
      },
      {
        kind: 'fixed',
        lead: 'Builds recover from a crash',
        text: 'If a build crashed, the button refused to start a new one forever.',
      },
    ],
  },
];

/** Total shipped changes across every release, shown in the hero. */
export const TOTAL_CHANGES = RELEASES.reduce((sum, release) => sum + release.items.length, 0);
