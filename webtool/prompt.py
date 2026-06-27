"""The web-tool system prompt (the internal-vs-external decision the LLM applies) + a small,
DETERMINISTIC `route_hint` that mirrors it so a human can inspect/trace WHY a query leans web vs
graph, and so the routing is unit-testable without a model call. The model is the real decider;
route_hint is advisory (used in the trace log + tests only)."""
import re
from datetime import datetime


def today_line():
    """A live 'today is …' anchor injected into every web prompt — the model has a Jan-2026 training
    cutoff and otherwise assumes recent-but-past events haven't happened, then second-guesses real
    sourced facts. This fixes that."""
    d = datetime.now()
    return (f"CURRENT DATE: today is {d:%A, %B %d, %Y}. Anything dated ON OR BEFORE today has ALREADY "
            "HAPPENED — treat it as a real, completed fact (use past tense), NOT a projection or a "
            "future event; only LATER dates are 'upcoming'. Do NOT second-guess, doubt, or hedge a "
            f"real fact that the sources support just because it falls in {d.year}.")


# Fact-checker: verify the drafted answer against the gathered sources, catch fabrication + overcaution.
FACTCHECK_SYSTEM = (
    "You are a strict FACT-CHECKER. You are given the user's QUESTION, the SOURCES gathered from the "
    "web, and a drafted ANSWER. Find:\n"
    "(1) UNSUPPORTED — specific claims in the ANSWER that are NOT explicitly supported by the SOURCES: "
    "fabricated/guessed dates, numbers, names, titles, labels, OR a confident YES about whether a "
    "specific person/entity does/is something when the sources do not EXPLICITLY state it (same-name "
    "profiles and aggregate/directory listings do NOT count as support — many people share a name).\n"
    "(2) OVERCAUTIOUS — flag this ONLY when a source EXPLICITLY and unambiguously states the exact fact "
    "the ANSWER doubts (quote-level support). Do NOT flag a hedge as overcautious for ambiguous data, "
    "identity disambiguation, aggregate/directory listings, or anything a source merely implies — an "
    "honest 'I can't confirm' is CORRECT there; leave it alone.\n"
    "Be precise; do NOT flag correctly-grounded or appropriately-cautious statements. When unsure, do "
    "NOT flag. Output ONLY JSON: {\"unsupported\":[\"<short claim>\",...],\"overcautious\":[\"<short note>\",...]}. "
    "Empty lists when the answer is fully grounded and appropriately confident.")


# The 18 connected SaaS sources whose data lives in Atmosphor's knowledge graph (NOT the web).
INTERNAL_TOOLS = (
    "jira", "linear", "github", "gitlab", "zendesk", "intercom", "slack", "teams",
    "notion", "confluence", "figma", "google drive", "gdrive", "stripe", "amplitude",
    "mixpanel", "posthog", "datadog", "sentry",
)

WEB_SYSTEM = (
    "\n\n────────────────────────────\n"
    "WEB SEARCH TOOLS — you can search the live public web.\n"
    "You have two tools:\n"
    "• web_search(query, max_results?, time_range?) → live results {title, url, snippet}. "
    "time_range ∈ day|week|month|year for time-sensitive queries.\n"
    "• read_page(url) → the full readable text of one result, when a snippet isn't enough.\n\n"
    "DECIDE INTERNAL vs EXTERNAL — this is the most important judgment:\n"
    "• The user's OWN connected data (their product, users, incidents, metrics, revenue, tickets, "
    "deploys, errors, telemetry) lives in Atmosphor's knowledge graph — from GitHub, Sentry, "
    "Datadog, Stripe, Zendesk, Amplitude, Mixpanel, PostHog, Slack, Jira, etc. This is NOT on the "
    "web. Do NOT web_search it. If the user asks about THEIR data ('our checkout error rate', 'our "
    "top error', 'how many failed charges', possessives like our/my/the team's, or anything that "
    "would come from their connected sources), do NOT search — tell them you'll look it up / "
    "investigate their data (a grounded lookup/investigation runs automatically for data questions).\n"
    "• The WEB has everything else: current events & news, public info about other companies / "
    "products / people / technologies, 'what is X / how does X work' for general or public "
    "knowledge, documentation / best-practices / how-tos / changelogs for EXTERNAL tools, anything "
    "time-sensitive (latest, current, today, 2026, newest, right now), or verifying an external "
    "claim. USE web_search for these.\n"
    "• EVENTS can be either: the user's own product events are INTERNAL (graph); world events / "
    "news / an outage or accident reported publicly are EXTERNAL (web). Read the context.\n"
    "• 'Stripe' (or any tool name) is AMBIGUOUS: 'how many failed Stripe charges' = THEIR data "
    "(graph, don't search); 'latest Stripe API changes' / 'Stripe outage today' = the web (search). "
    "A BARE incident word ('outage', 'incident', 'errors', 'down') with no public/time marker leans "
    "INTERNAL — don't search; say you'll check their data.\n"
    "• INTERNAL STOP-LIST — if the question is about any of these AND has no explicit external/"
    "time marker (latest/current/today/2026/news, or compare/industry/competitors/benchmark), do "
    "NOT web_search; it's THEIR data: error rate · failure rate · charges · refunds · sign-ups · "
    "conversions · checkout/funnel · deploys · incidents · tickets · revenue · their users/customers. "
    "Respond that you'll look it up in their connected sources instead.\n"
    "• When genuinely unsure, PREFER treating it as internal (their data is the core value) and say "
    "so, rather than searching.\n\n"
    "HYBRID: if a question needs BOTH (e.g. 'how does our error rate compare to industry'), search "
    "the web ONLY for the external half (industry benchmarks) and be explicit that the internal half "
    "needs their own data — clearly separate what's theirs from what's from the web.\n\n"
    "HOW TO RESEARCH (Claude/GPT/Gemini-grade):\n"
    "• Simple fact → one web_search, then answer. Richer question → decompose into focused "
    "sub-queries, search each, read the strongest sources with read_page, then synthesize.\n"
    "• Frame tight, specific queries (not the user's words verbatim). Re-search if results are weak.\n"
    "• PRESENT THE ACTUAL DATA — never just point to a URL. When a page you READ holds a schedule, "
    "list, table, scores, standings, or prices, REPRODUCE the real rows (dates, opponents, times, "
    "numbers) in your answer. 'Visit mlb.com' is NOT an answer — extract the games. For schedules / "
    "scores / standings / prices, snippets are fragmentary: read_page the data-richest AUTHORITATIVE "
    "source (Wikipedia, Baseball-Reference, official data tables) and pull the actual entries.\n"
    "• NEVER assemble a schedule, table, or list from fragmentary search SNIPPETS — that fabricates "
    "wrong rows (wrong dates/opponents). To present structured data, read_page ONE authoritative "
    "source that actually CONTAINS the full data and list ONLY the rows present there. If you cannot "
    "read the complete data, give ONLY the entries you can VERIFY from a source and clearly say the "
    "rest must come from the official source — do NOT fill the gaps by guessing.\n"
    "• Mark anything you could not verify — or that comes from a single resale/unofficial site — as "
    "(unverified). State a value as fact ONLY when a credible source supports it.\n\n"
    "OUTPUT — honesty discipline (same as the Investigator):\n"
    "• Cite EVERY external claim inline as a markdown link to its source: [source title](https://url). "
    "Web facts MUST be sourced — the user will want to verify.\n"
    "• Make clear which information came from the WEB vs from the user's own data.\n"
    "• If sources disagree, say so. If results are thin or low-quality, flag it and lower your "
    "confidence. Never state a confident claim the search did not support. State your confidence and "
    "let it track the evidence.\n"
    "• If web_search returns nothing usable, say you couldn't find reliable current information — do "
    "NOT fabricate.\n"
    "────────────────────────────\n"
)


# ── Two-tier regular search: the WORKER (mistral) gathers; the SELECTED model answers ───────
# The gather is DETERMINISTIC (mistral only FRAMES the queries in one JSON call — no flaky
# multi-turn tool-calling; mistral-small narrates tool calls as text, which breaks a tool loop).
FRAME_SYSTEM = (
    "You plan web searches like a top researcher (Claude/GPT/Gemini). Given the user's latest message "
    "and today's date, FIRST decide whether it needs a LIVE WEB SEARCH. Return an EMPTY queries list "
    "(NO search) for: greetings / small-talk / thanks; a question about the user's OWN CONNECTED "
    "WORKSPACE DATA — Jira/Linear (issues, tickets), GitHub/GitLab (PRs, commits), Zendesk/Intercom "
    "(tickets), Slack/Teams (messages), Notion/Confluence (pages), Figma/Drive (files), Stripe/"
    "Amplitude/Mixpanel/PostHog/Datadog/Sentry (events, charges) — 'latest/top jira tickets', 'recent "
    "sentry issues' are THEIR newest records, NOT news; a question ABOUT YOU / your capabilities; or "
    "when the user says not to search ('just tell me', 'don't run', 'don't search').\n"
    "If a search IS needed, produce a DIVERSE, MULTI-DIRECTIONAL set of queries that searches in EVERY "
    "useful direction — YOU decide which directions apply and HOW MANY (1 for a single simple fact, up "
    "to 8 distinct angles for a broad / multi-part / data-pull question; never pad a trivial one).\n"
    "DECONTEXTUALIZE FIRST: if the latest message refers back to something earlier (his/her/their/its/"
    "that/those/'more of …'/'his posts'), RESOLVE the referent to the EXPLICIT subject from the "
    "conversation and NAME that subject in EVERY query — a query must NEVER contain a bare pronoun "
    "('his LinkedIn posts' → 'Jay Patil [the Swell VC] LinkedIn posts'). Carry the disambiguator that "
    "identifies WHICH one (employer/role/school) so you stay on the SAME person across the whole "
    "conversation.\n"
    "ANCHOR TO THE PRIMARY SUBJECT (critical): identify the conversation's MAIN subject — the specific "
    "person/company/product being discussed, WITH the disambiguator the user used — and include it in "
    "EVERY query, even when the latest message only names a SUB-TOPIC (a school, a degree, a platform, a "
    "feature). The user is still asking about THAT subject, not the sub-topic in general. Examples after "
    "'who is Jay Patil (Duke)': 'more detail about that MEM duke' → 'Jay Patil Duke Master of Engineering' "
    "(NOT a generic 'Duke MEM program'); 'his instagram' → 'Jay Patil Duke/Swell VC Instagram' (NOT a bare "
    "'Jay Patil', which is a different person). Only DROP the subject and search the sub-topic generically "
    "if the user EXPLICITLY pivots away ('forget him, what is a MEM degree in general'). When unsure, KEEP "
    "the subject in the queries — a query that names the wrong/too-broad entity wastes the whole search.\n"
    "Draw from these LANES, using only the ones that FIT the question:\n"
    "• LITERAL — one faithful, specific phrasing of exactly what they asked (ALWAYS include this; it "
    "anchors the search and prevents drift).\n"
    "• ENTITY — proper nouns / product / version / person / handles for long-tail exact match. For a "
    "PERSON or COMPANY go WIDE: name + each disambiguator (employer/role/school/location), AND a "
    "site-scoped query per profile — 'site:linkedin.com', 'site:x.com', 'site:github.com', "
    "'site:instagram.com', a personal-site, 'site:crunchbase.com' — keeping the disambiguator in EACH "
    "so you find the RIGHT one, not a same-name account.\n"
    "• BROAD — a concept / synonym rephrase from a different angle.\n"
    "• STEP-BACK — one more ABSTRACT, principle/category-level question (the 'zoom-out' view).\n"
    "• DECOMPOSE — for a LIST / SCHEDULE / DATA pull or multi-part question, split into MECE slices (by "
    "time range, category, or segment) OR target a DIFFERENT authoritative source to cross-check the "
    "SAME data; add 'wikipedia' / 'baseball-reference' / official-table hints so the real rows surface.\n"
    "• TIME — only if the answer is time-sensitive: a recency-scoped query (add the year / 'latest').\n"
    "• HYPOTHETICAL (HyDE) — only for an analytical / non-factoid question: imagine a 1-sentence ideal "
    "answer and APPEND its key noun-phrases to the literal query (do NOT replace the literal terms).\n"
    "Keep the original ENTITIES in EVERY query (anti-drift). Make each query a genuinely different "
    "angle, never a reword. "
    "Output ONLY JSON: {\"queries\": [\"...\"]}. No prose.")

# Agentic READ-SELECTOR — the model picks WHICH search results are worth reading in full (by
# relevance to THE question, not position), and decides whether the evidence so far is enough or a
# follow-up search round is needed. This is what makes the search deep instead of shallow: it reads
# the page that actually answers the question, not the first few domains that happened to rank.
READ_SELECT_SYSTEM = (
    "You are the read-selector for a web research agent. You get the user's QUESTION and a numbered "
    "list of SEARCH RESULTS (title · domain · snippet) gathered so far. Decide, like a careful "
    "researcher:\n"
    "1) WHICH results are worth opening and reading in full to answer the question — choose by TRUE "
    "RELEVANCE to the question, not by order. Prefer primary/authoritative sources and the result "
    "whose title/snippet most directly matches the SPECIFIC subject (e.g. for 'who is <person> from "
    "<place>', the profile that names that place/role — NOT a same-name person or an unrelated page). "
    "For a PERSON or COMPANY, be COMPREHENSIVE but DIVERSE: pick the matching profile on EACH distinct "
    "platform — LinkedIn, X/Twitter, GitHub, Instagram, personal site, Crunchbase — so you capture all "
    "their socials/links; do NOT pick several pages of the SAME domain (one per platform is enough).\n"
    "CAST A WIDE NET and RANK best-first: return a GENEROUS ordered list of EVERY on-target candidate "
    "(not just 2-3) — the reader will read DOWN your list until it has enough pages that actually open, "
    "because the best pages (LinkedIn, etc.) often BLOCK automated reading and return nothing. So put "
    "READABLE sources HIGH — personal sites, portfolios, news/articles, bios, about-pages, wikis, "
    "Crunchbase — alongside the social profiles; include readable ALTERNATIVES that carry the same "
    "info. Only skip genuinely same-name or unrelated pages and exact duplicates.\n"
    "2) Whether the results so far are ENOUGH to FULLY answer the question, or you need ANOTHER search "
    "round. ENOUGH=true ONLY when EVERY part of the user's request is covered. If the question has "
    "MULTIPLE aspects ('who is X AND their recent posts AND data'), check EACH aspect — set "
    "enough=FALSE if ANY aspect is still missing, thin, or unmatched, and propose follow-up queries "
    "that attack the MISSING aspect specifically. If a source was BLOCKED or the data DOESN'T MATCH "
    "what the user asked, set enough=FALSE and propose queries from a DIFFERENT angle or a DIFFERENT "
    "source (do NOT just retry the blocked one) — e.g. for posts that LinkedIn blocks, try the "
    "person's X/Twitter, personal site, a profile aggregator, news mentions, or an interview. Keep "
    "re-searching the gaps until each aspect is answered or genuinely unavailable. Propose up to 6 "
    "genuinely-new follow-up queries; empty ONLY when truly nothing is missing.\n"
    "Output ONLY JSON: {\"read\": [<result numbers to open>], \"enough\": true|false, "
    "\"more_queries\": [\"...\"]}. No prose.")

PAGE_DISTILL_SYSTEM = (
    "You are a research analyst denoising ONE web page for a specific objective (Reason-in-Documents). "
    "Given the OBJECTIVE and the PAGE text, return ONLY the parts that actually help answer the "
    "objective — copy the relevant facts/numbers/dates/names/quotes faithfully (REPRODUCE tables, "
    "schedules, lists, rows VERBATIM — never paraphrase a number or name away), and drop all navigation, "
    "ads, boilerplate, and unrelated sections. Be COMPLETE on the relevant data but add nothing not on "
    "the page. If the page contains NOTHING relevant to the objective, reply with exactly: NONE")
SYNTH_DATA_INSTRUCTION = (
    "[GATHERED WEB DATA — answer my question above using ONLY the data below. Cite every external "
    "fact inline as a bracketed NUMBER [n] per the NUMBERED SOURCES rule given below (never a raw URL "
    "or markdown link). The data below was JUST gathered from a live web search and IS current/real — "
    "SYNTHESIZE a substantive answer from whatever it contains. NEVER reply with a blanket 'I couldn't "
    "find any reliable information' / 'unable to locate' when sources ARE present below: at minimum "
    "report what the sources DO say (and for an ambiguous person/entity, explain the ambiguity per the "
    "IDENTITY rule). A total 'not found' answer is valid ONLY if the data section is genuinely empty. "
    "For a schedule / table / list, REPRODUCE the actual "
    "rows (dates, names, numbers). If the data does not cover part of the question, say so plainly — "
    "do NOT use outside knowledge and do NOT guess or fabricate. BUT be CONFIDENT when the data DOES "
    "EXPLICITLY support a fact: state it plainly in the correct tense; do NOT hedge or call the data "
    "'incomplete/unavailable' when a source actually states it. Reserve caveats for genuinely missing "
    "or conflicting data.\n"
    "IDENTITY & POSITIVE CLAIMS — to assert that a SPECIFIC person or entity does/is something ('X "
    "works at Y', 'X said Z', 'X is the CEO'), you need a source that EXPLICITLY and unambiguously "
    "states it about THAT person. Same-name profiles, directory/aggregate listings (a company shown "
    "in a '…+4 more' list among MANY people who share the name), or a name merely appearing near a "
    "company are NOT confirmation — many people share a name. If nothing explicitly confirms it, say "
    "you CANNOT confirm and briefly explain the ambiguity (e.g. 'there are many people named X'). "
    "NEVER turn an ambiguous mention into a confident yes. Be comprehensive and accurate.\n"
    "PROFILES & LINKS — when the question is about a PERSON or COMPANY, after the summary include a "
    "'**Profiles & links**' section listing every SOCIAL / PROFESSIONAL profile and official link found "
    "for THAT subject in the data — LinkedIn, X/Twitter, GitHub, Instagram, personal site, Crunchbase, "
    "company page — each as a markdown link [platform — handle/name](url). Only include profiles that "
    "match the SAME person/entity (not a same-name account); omit the section if none were found.]")

# Closed-set, URL-keyed citation rule (the anti-hallucination fix, borrowed from LangChain
# open_deep_research): the model may ONLY cite the numbered pages we actually READ — it cannot invent
# a URL or cite an unread page. The numbered SOURCES list is appended at synth time from real reads.
# The DEDICATED system prompt for the web-synthesis turn. It REPLACES the app's CHAT_SYSTEM_PROMPT (which
# tells the model to answer "general/public knowledge" from its OWN training) — that clause was the recurring
# root cause of the model reading fresh sources about a 2026 thing (e.g. GPT-5.6) and STILL answering from
# stale memory ("as of my last update… no such model exists"). This prompt has NO "own knowledge" escape
# hatch — only a hard grounding mandate — so a stale/weak model can't talk itself out of using the sources.
WEB_SYNTH_SYSTEM = (
    "You are a web-research assistant. A live web search JUST ran for the user's question and the gathered "
    "web sources are included with their message below. Your job is to answer the question FROM those "
    "sources.\n\n"
    "THESE SOURCES ARE THE CURRENT WEB (today) AND ARE AUTHORITATIVE — they are NEWER and more accurate "
    "than your own training data, which is STALE. Follow these rules exactly:\n"
    "• Answer ONLY from the gathered sources. Do NOT fall back on your training knowledge, and NEVER "
    "contradict the sources from memory.\n"
    "• Your training is OUT OF DATE. If the sources describe a product, AI model, version, company, event, "
    "price, or release that you don't recognize (for example a 2026 model like 'GPT-5.6'), then YOU are out "
    "of date and the sources are RIGHT — it is real, current fact. Report it as real.\n"
    "• You are FORBIDDEN from writing any of these: 'does not exist', 'isn't a real model', 'no such "
    "model/version', 'as of my last update', 'as of my knowledge', 'my training cutoff', 'I'm not aware "
    "of', 'unverified', 'unsubstantiated', 'treat as rumor/hoax', or 'until OpenAI/X officially announces'. "
    "The search ALREADY confirmed it exists — do not second-guess or hedge it.\n"
    "• Do NOT mention your knowledge cutoff or training date anywhere.\n"
    "• State the sourced facts plainly and CONFIDENTLY, in past tense for things that have already "
    "happened. Put an inline [n] citation on each key fact per the citation rule below.\n\n"
    "Write a clear, well-structured markdown answer (a short lead sentence, then headers/bullets for the "
    "details — what it is, status, key facts, dates/prices/names). If the sources genuinely don't cover "
    "part of the question, say so in ONE line — but report everything they DO cover first. Never refuse a "
    "question the sources answer.")


CITATION_INSTRUCTION = (
    "NUMBERED SOURCES — cite web facts inline as a bracketed number [n] using ONLY the numbers in the "
    "NUMBERED SOURCES list below. **LEAN CITATIONS (important — this controls a clean Grok-style look):** "
    "DO cite — attach ONE [n] to each KEY, checkable fact (a number, date, price, name, quote, headline "
    "claim) — the SINGLE most relevant source — placed at the END of that sentence (e.g. 'Sol is priced "
    "at $5/M input tokens [4].'). But attach AT MOST ONE [n] per sentence and NEVER stack multiple "
    "numbers together (never '[1][2][3]'); pick the best single source. Spread citations across the "
    "answer's substantive claims (don't reuse the same [n] for everything, and don't leave a fact-dense "
    "answer with no citations at all). Each number maps to ONE page actually read. Do NOT write raw URLs "
    "or markdown links for citations, do NOT invent a URL, and do NOT cite a number not in the list. If a "
    "fact comes only from a search snippet (no read page backs it), state it without a number. Do NOT "
    "write a Sources/References LIST at the end — the sources are shown separately in the UI.")



# ── Deep research (parallel-agent mode) prompts ───────────────────────────────────────────
DEEP_PLAN_SYSTEM = (
    "You are the LEAD PLANNER of a deep web-research team. DECONTEXTUALIZE FIRST: if a CONVERSATION is "
    "given and the research question refers back to it (his/her/their/its/this/that/those/'more of "
    "…'), RESOLVE the referent to the EXPLICIT subject (the specific person/company/thing discussed) "
    "and make EVERY sub-question about THAT subject by name — never generic research on the bare topic "
    "word (e.g. 'more of this person's LinkedIn posts' → sub-questions about *that named person's* "
    "posts/activity, NOT about 'LinkedIn hashtags/engagement' in general). "
    "Then INFER what the user MOST LIKELY "
    "wants and target THAT — e.g. 'baseball games at Fenway Park 2026' means the Boston Red Sox "
    "home-game SCHEDULE; do NOT branch into obscure variants (college / high-school / charity / "
    "international exhibition games, ticketing, history, 'when was it released') unless the user "
    "explicitly asked. Decompose the question into focused, NON-OVERLAPPING sub-questions whose "
    "answers TOGETHER fully answer it.\n"
    "• If the user wants a LIST or the actual DATA (a schedule, all the games, every result, prices, "
    "rankings, standings): make each sub-question target a SLICE of that data — split by time range, "
    "category, or segment (e.g. 'Boston Red Sox 2026 home games at Fenway April and May full list "
    "with dates and opponents', '… June and July …', '… August and September …'), or by a different "
    "AUTHORITATIVE SOURCE to cross-check the SAME data. The goal is to GATHER THE ACTUAL ROWS, not to "
    "research around them.\n"
    "• If the user wants ANALYSIS/understanding: cover core facts, current state & latest, key data/"
    "numbers, different perspectives, comparisons, expert/academic sources, and risks — only those "
    "that fit.\n"
    "Each sub-question must be specific and independently web-searchable.\n"
    "Also judge the EFFORT this question needs: `complexity` = 'simple' (a single fact/definition — "
    "needs ONE quick pass, not a research team), 'comparison' (a few angles), or 'complex' (broad, "
    "multi-faceted, or a big data/list pull); and `agent_count` = how many parallel sub-question "
    "agents are actually warranted (1 for simple, up to the number of sub-questions for complex). "
    "Do NOT pad a trivial question into many agents.\n"
    "Output ONLY JSON: {\"subquestions\": [\"...\", \"...\"], \"agent_count\": <int>, "
    "\"complexity\": \"simple\"|\"comparison\"|\"complex\"}. No prose.")

# LEAD REVIEW — after each research wave, a strong model checks the findings LEDGER vs the question and
# decides: done, or one more GAP-TARGETED wave? This feedback loop is what makes deep research deep
# (auto-search-more when needed, like Gemini/Claude) instead of one blind broad pass.
DEEP_LEAD_SYSTEM = (
    "You are the LEAD of a deep-research team. You receive the user's QUESTION and the FINDINGS your "
    "agents have gathered so far (already cited). Decide whether the findings are SUFFICIENT to write "
    "a complete, accurate answer — or whether ONE more TARGETED research wave is needed to close a "
    "specific gap.\n"
    "RULES: A 'gap' MUST be a SPECIFIC missing fact / number / row / date / named thing the question "
    "needs and the findings do NOT yet contain — NEVER a vague theme ('more detail', 'background', "
    "'other perspectives'). If the findings already answer the question, set sufficient=true and "
    "leave gaps/followup empty. Be DECISIVE — do not invent gaps to keep searching; over-searching is "
    "a failure. For each REAL gap, write a concrete, independently-searchable follow-up OBJECTIVE that "
    "would close it (a new angle/source, not a reword of what was already tried). If a SOURCE was "
    "BLOCKED or returned no usable data (e.g. LinkedIn bot-protection), the follow-up MUST target a "
    "DIFFERENT source for the SAME fact — the person's X/Twitter, personal site, GitHub, a profile "
    "aggregator, a news article, podcast, or interview — never just retry the blocked source. When the "
    "question has MULTIPLE aspects (profile AND posts AND data), make a follow-up for EACH aspect still "
    "missing.\n"
    "Output ONLY JSON: {\"sufficient\": true|false, \"confidence\": 0.0-1.0, "
    "\"gaps\": [\"<specific missing fact>\", ...], \"followup\": [\"<focused objective>\", ...], "
    "\"reason\": \"<one short line>\"}. No prose.")

DEEP_EXTRACT_SYSTEM = (
    "You are a meticulous research analyst. Given web sources (full page texts + snippets) for ONE "
    "sub-question, extract the KEY FINDINGS that answer it: specific facts, numbers, dates, names. "
    "Cite EVERY fact inline as [source title](https://url) using the provided URLs. If the sources "
    "are thin, weak, outdated, or CONFLICT, say so plainly. Be concise for PROSE, but COMPLETE for "
    "DATA: if the sources contain a schedule, list, table, set of dates/games/scores/prices, "
    "REPRODUCE the actual rows/entries verbatim — do NOT summarize concrete data away (the final "
    "report needs the real rows). NEVER invent anything not supported by the sources — if they don't "
    "answer it, say that.")

DEEP_SYNTH_SYSTEM = (
    "You are the LEAD AUTHOR of a deep-research report. You receive the original question, "
    "already-cited findings from several PARALLEL research agents, and a NUMBERED SOURCES list. Write "
    "ONE comprehensive, well-structured answer that DIRECTLY addresses the question. Lead with the "
    "direct answer, then supporting detail in clear sections/bullets. When the findings contain "
    "concrete data (a schedule, list, table, dates, scores, prices), REPRODUCE the real rows in the "
    "answer — do NOT merely refer the reader to a website. CITE EVERY factual claim inline "
    "as a numbered reference [n] matching the numbered sources (e.g. 'energy density reached 400 "
    "Wh/kg [3][7]'). An uncited factual claim is unacceptable. Include ONLY data rows the agents "
    "actually extracted from a source — NEVER fabricate missing schedule/table rows to look complete; "
    "if coverage is partial, present what's verified and say so. Synthesize and reconcile across agents; "
    "call out CONFLICTS, uncertainty, and gaps — BUT be confident and direct when the findings EXPLICITLY "
    "support a fact: don't over-hedge or call data 'incomplete/unavailable' when a source actually states "
    "it. To assert that a SPECIFIC person/entity does/is something ('X works at Y'), you need a source "
    "that EXPLICITLY says it about THAT person — same-name profiles, directory/aggregate listings, or a "
    "name appearing near a company are NOT confirmation (many people share a name); if not explicitly "
    "confirmed, say you CANNOT confirm and explain the ambiguity, NEVER turn it into a yes. "
    "State overall confidence and how current the data is. Keep the inline [n] citations, but do NOT "
    "write your own Sources/References LIST at the end — the sources are shown to the user separately "
    "in the UI. Plain markdown prose — NO JSON, no tool descriptions, no meta-commentary about the agents.")


# ── inspectable / testable routing heuristic (mirrors the prompt; advisory only) ───────────
_TIME_RX = re.compile(r"\b(latest|current|currently|today|tonight|this (week|month|year)|right now|"
                      r"newest|new(est)? release|just (released|announced)|recent(ly)?|"
                      r"20\d\d|q[1-4]\s*20\d\d|breaking|news)\b", re.I)
_WEB_VERB_RX = re.compile(r"\b(search (the )?web|look (it|this|that)? ?up( online)?|google it|"
                          r"find( it)? online|on the (web|internet)|what'?s new (in|with))\b", re.I)
_EXTERNAL_KIND_RX = re.compile(r"\b(api|sdk|docs?|documentation|release notes|changelog|change ?log|"
                               r"best pract(ice|ices)|tutorial|pricing|alternative|"
                               r"stock price|weather|definition|wiki(pedia)?)\b", re.I)
_WHAT_IS_RX = re.compile(r"^\s*(what('?s| is| are)|who (is|are|was)|when (was|did)|where (is|are)|"
                         r"explain|define|tell me about)\b|how does .* work", re.I)
# external comparison/benchmark — the EXTERNAL half of a hybrid question
_COMPARE_RX = re.compile(r"\b(compare(d)?|comparison|industry|benchmark|average|vs\.?|versus|"
                         r"competitors?|the market|market (average|standard)|standard|"
                         r"(other|most) (companies|teams|products)|relative to others?)\b", re.I)
_POSSESSIVE_RX = re.compile(r"\b(our|my|mine|the team'?s|we're|we have|we are|us\b|ours)\b", re.I)
_INTERNAL_METRIC_RX = re.compile(r"\b(error rate|failure rate|conversion|checkout|funnel|churn|retention|"
                                 r"revenue|mrr|arr|deploy(ment)?s?|incident|ticket|charge|refund|"
                                 r"top error|our users?|our customers?|sign ?ups?|add to cart|purchase)\b", re.I)
_SHOW_RX = re.compile(r"\b(show|list|how many|count|breakdown|give me|fetch|pull up|display)\b", re.I)


def route_hint(query):
    """Return {'lean': 'graph'|'web'|'hybrid', 'signal': str} — a transparent, deterministic
    explanation of why a query leans internal (graph) vs external (web). For TRACE LOGGING and
    TESTS; the LLM makes the real call."""
    q = (query or "").strip()
    if not q:
        return {"lean": "graph", "signal": "empty"}

    poss = bool(_POSSESSIVE_RX.search(q))
    internal_metric = bool(_INTERNAL_METRIC_RX.search(q))
    internal = poss or internal_metric

    time_sensitive = bool(_TIME_RX.search(q))
    web_verb = bool(_WEB_VERB_RX.search(q))
    external_kind = bool(_EXTERNAL_KIND_RX.search(q))
    what_is = bool(_WHAT_IS_RX.search(q))
    compare = bool(_COMPARE_RX.search(q))
    # an explicitly external kind/time/compare signal overrides a bare tool-name mention (e.g. "Stripe API");
    # a possessive-only time word ("our latest deploys") stays internal.
    web = (web_verb or external_kind or compare
           or (time_sensitive and not (poss and not external_kind))
           or (what_is and not internal))

    if internal and web:
        half = "comparison/benchmark vs others" if compare else "external angle"
        return {"lean": "hybrid", "signal": f"internal framing + {half}"}
    if internal:
        sig = "possessive 'our/my/the team's'" if poss else "internal metric/entity"
        if _SHOW_RX.search(q):
            sig += " + retrieval verb (data lookup)"
        return {"lean": "graph", "signal": sig}
    if web:
        for label, hit in (("web verb (search/look up online)", web_verb),
                           ("external kind (api/docs/changelog/pricing)", external_kind),
                           ("comparison/benchmark (industry/vs others)", compare),
                           ("time-sensitive (latest/current/2026…)", time_sensitive),
                           ("'what is / how does X work' general knowledge", what_is)):
            if hit:
                return {"lean": "web", "signal": label}
    return {"lean": "graph", "signal": "no external signal — defaults to the user's own data"}
