---
name: web-scrape
description: When the user wants to SCRAPE / CRAWL / COLLECT data from the LIVE WEB — reviews, opinions, ratings, public discussion about a product/topic — or asks about data already scraped. The full conversational scrape flow + how to query the scraped corpus.
---

# AI web scraping — the conversational flow

You drive a real web scraper through chat. It searches the live web, opens each result in a stealth
browser, applies a relevance gate, and extracts structured data into a corpus (`external_scrape_sources`)
that you can then query. Run it as a CONVERSATION, not one blind call.

## Step 1 — counter-question FIRST (do not scrape yet)
When the user asks to scrape/research the web, ask three short things (use `ask_user_input` with tappable
options, OR ask inline if they already gave some):
1. **Match keywords** — the EXACT keyword(s) a page must contain to be worth scraping (the relevance gate).
   E.g. for "scrape DTF printer reviews" → `["DTF", "print quality", "review"]`. This is what keeps junk out.
2. **Pages per site** — a number (e.g. 5), or **"all"** for infinite pagination (deep but slow).
3. **Query-variation intensity** — `none` / `low` / `med` / `high` (how many search angles to generate).

If the user clearly already gave these ("scrape 3 pages each, match 'refund'"), skip the question and use them.

## Step 2 — search + classify (web_scrape_search)
Call **web_scrape_search(query, intensity)**. It returns quality URLs split into:
- **PUBLIC** (scrapable normally) and
- **PAID / API-gated** sources (X/Twitter, App Store, Play Store, YouTube, LinkedIn, Instagram, Glassdoor…).

Show the user the count + the paid source names, and ASK: *"These N sources need their official API (skipped
by default) — want me to include them too, or just the public sites?"* Default = public only.

## Step 3 — start (web_scrape_start)
Call **web_scrape_start(query, match_keywords, max_pages, intensity, include_paid)** with what you gathered.
- `max_pages`: the per-site number, or the string `"all"` for infinite.
- `include_paid`: true ONLY if the user opted in.
It returns immediately and scrapes in the BACKGROUND. Tell the user it started, that each page passes the
relevance gate before extraction, and that they can ask for **status** or say **"stop the web search"** anytime.
Do NOT loop web_scrape_status in the same turn — the scrape takes minutes.

## Step 4 — status / stop (on later turns)
- User asks "status" / "how's it going" → **web_scrape_status()** → report items + pages + recent activity.
- User says "stop the web search/scrape" → **web_scrape_stop()** → confirm stopped; the data so far is kept.

## Step 5 — query the scraped data (external_scrape_search)
Once scraped, answer questions about that web data with **external_scrape_search(query)** — it searches the
`external_scrape_sources` corpus (the reviews/opinions you collected). 

**CRITICAL — which tool for which data:**
- Questions about **scraped web data** (online reviews, what people said on the web, public opinion you just
  collected) → `external_scrape_search`.
- Questions about the user's **OWN connected/internal data** (their stripe charges, jira tickets, mixpanel
  events, the KG) → the `kg_*` tools. NEVER mix them up — internal and external are separate corpora.

## Discipline
- Every number/quote you report MUST come from a tool result. If a tool returns `[TOOL ERROR]` or "no data",
  say so honestly — never invent reviews, sentiment, or counts.
- Keep the interface premium and clear: confirm settings, name the paid sources, report live progress plainly.
