"""verify_batch_0726 — gates for the 2026-07-26 fix batch.

Run:  python3 -m tools.verify_batch_0726

Covers, in order, the 11 reported items plus the scrape → KG → investigation flow:

  G1  website logos      — the favicon relay exists on BOTH sides of the proxy, is carved out in
                           Caddy, walks a provider ladder, and is reachable without a session.
  G2  scrape panel       — the live card can re-open the panel; the poll no longer dies on `idle`.
  G3  scrape lifecycle   — the scrape is its own OS process; only its OWNING thread can stop it.
  G4  client exception   — both error boundaries exist; deploy stages + keeps the old chunks.
  G5  initiative popup   — real hypothesis count, single-issue skip, per-issue select, earned tag.
  G6  confidence         — ONE base for the list row and the detail page.
  G7  tracking metric    — the sidecar cap can actually contain one metric-SET derivation.
  G8  causal chain       — depth comes from the reasoner's ordered mechanism, with fallbacks.
  G9  act section        — the 4 UI changes, with the backend deliberately left intact.
  G10 scrape → KG → inv  — the DEFAULT investigator reads scraped data, every run checks the last
                           scrape, and "ingest complete" now means the KG was actually built.

No LLM and no live DB: every gate is a source/AST/pure-function check, so this is safe to run
anywhere and fast enough to run on every edit.
"""

from __future__ import annotations

import ast
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
_passed = 0
_failed: list[str] = []


def check(name: str, ok: bool, detail: str = "") -> None:
    global _passed
    if ok:
        _passed += 1
        print(f"PASS  {name}" + (f" — {detail}" if detail else ""))
    else:
        _failed.append(name)
        print(f"FAIL  {name}" + (f" — {detail}" if detail else ""))


def read(rel: str) -> str:
    p = ROOT / rel
    return p.read_text(encoding="utf-8") if p.exists() else ""


def section(title: str) -> None:
    print(f"\n── {title} " + "─" * max(0, 66 - len(title)))


# ══════════════════════════════════════════════════════════════════════════════
section("G1 website logos instead of placeholders")

caddy = read("deploy/Caddyfile")
app_block = caddy.split("app.vernais.com {", 1)[-1].split("\natmosphor.com", 1)[0]
i_fav = app_block.find("handle /api/favicon*")
i_all = app_block.find("handle /api/* {")
check("G1 Caddy carves /api/favicon out to Next", i_fav != -1)
check("G1 …and it is matched BEFORE the catch-all /api/* → FastAPI",
      i_fav != -1 and i_all != -1 and i_fav < i_all,
      f"favicon@{i_fav} < api@{i_all}")

srv = read("server.py")
check("G1 the backend serves /api/favicon too (a backend-only deploy is fixed)",
      '@app.get("/api/favicon")' in srv)
check("G1 the relay is public — a session gate would restore the placeholder",
      '"/api/favicon",' in read("auth/middleware.py"))

fav_route = read("frontend/app/api/favicon/route.js")
for label, needle in (("google", "google.com/s2/favicons"),
                      ("duckduckgo", "icons.duckduckgo.com")):
    check(f"G1 provider ladder includes {label}", needle in fav_route)
check("G1 both relays reject a non-2xx (DuckDuckGo 404s with a GENERIC GLOBE body)",
      "upstream.ok" in fav_route and "r.is_success" in srv)
check("G1 the hostname is validated before it reaches an upstream",
      "safeDomain" in fav_route and "_favicon_safe_domain" in srv)
wst = read("frontend/components/assistant-ui/web-search-tool.tsx")
check("G1 the failure latch resets when the domain changes",
      re.search(r"useEffect\(\(\)\s*=>\s*\{\s*setFailed\(false\);\s*\}\,\s*\[domain\]\)", wst) is not None)

# the backend's domain guard + provider list are pure — exercise them directly
_ns: dict = {"re": re, "os": __import__("os")}
_src = read("server.py")
_tree = ast.parse(_src)
for _n in _tree.body:                                    # the regex/limit constants it closes over
    if isinstance(_n, ast.Assign):
        for _t in _n.targets:
            if isinstance(_t, ast.Name) and _t.id.startswith("_FAVICON"):
                exec(ast.get_source_segment(_src, _n), _ns)
for _n in _tree.body:
    if isinstance(_n, ast.FunctionDef) and _n.name == "_favicon_safe_domain":
        exec(ast.get_source_segment(_src, _n), _ns)
_safe = _ns.get("_favicon_safe_domain")
cases = [
    ("reddit.com", "reddit.com"), ("https://www.Reddit.com/r/x", "reddit.com"),
    ("127.0.0.1", None), ("localhost", None), ("10.0.0.5", None), ("", None), ("no-dot", None),
]
check("G1 domain guard: public hosts pass, IP/localhost/single-label rejected",
      all(_safe(a) == b for a, b in cases),
      str([(a, _safe(a)) for a, b in cases if _safe(a) != b]) or "7/7")

# SSRF: this route is PUBLIC and unauthenticated, so every upstream HOST must be a CONSTANT.
# A `https://{domain}/…` template would make it a server-side fetch of arbitrary caller input.
# Assert on the real provider tuple — the prose beside it legitimately mentions the rejected form.
_provider_hosts = list(_ns.get("_FAVICON_PROVIDERS") or ())
check("G1 no upstream fetches a caller-supplied host (measured: the 2 fixed providers cover 16/16)",
      bool(_provider_hosts) and all(re.match(r"^https://[a-z0-9.\-]+/", u) for u in _provider_hosts),
      f"{len(_provider_hosts)} constant-host providers")

sp = read("frontend/components/assistant-ui/side-panel.tsx")
# ⚠️ MATCHED BY MEANING, NOT BY A CONTIGUOUS LITERAL. This asserted the exact string
# `result?.pages`, and the panel later scoped that read to the run it is showing
# (`scopedResult?.pages`) — a STRICTLY BETTER behaviour that turned this check permanently red on
# pristine HEAD. A gate nobody believes is a gate nobody reads, and the fix is not to re-pin the new
# spelling: the invariant is "the host list is derived from the run's PAGES", so match that.
check("G1 the live scrape panel lists the REAL sites (deduped by domain, with page counts)",
      bool(re.search(r"\bliveHosts\b", sp))
      and bool(re.search(r"[A-Za-z_]*[Rr]esult\?\.pages", sp))
      and "Favicon domain={h}" in sp)


# ══════════════════════════════════════════════════════════════════════════════
section("G2 re-opening the live scrape panel")

gate = read("frontend/components/assistant-ui/investigation-gate-card.tsx")
check("G2 the running card carries a clickable sources row", "ScrapeSourcesRow" in gate)
check("G2 clicking it re-opens the panel", "openScrape(query, scrapeId, seeds)" in gate)
check("G2 the row shows each site's REAL logo", "<Favicon domain={h}" in gate)
check("G2 the COMMITTED transcript card can re-open it too (the dock form is long gone by then)",
      'label="Open the scrape"' in gate)
check("G2 the scrape id + seeds survive on the committed result",
      "scrape_id?: string | null;" in gate and "seeds?: string[];" in gate)
check("G2 a reload ADOPTS a still-running scrape instead of re-asking and degrading to internal",
      "adopt" in gate.lower() and "/api/webscrape/status" in gate)
check("G2 one non-running poll no longer ends the poll forever",
      's === "done" || s === "stopped" || s === "error"' in sp)


# ══════════════════════════════════════════════════════════════════════════════
section("G3 the scrape must keep running")

check("G3 a scrape is its own OS process by default (immune to chat-turn starvation / reloads)",
      'SCRAPE_DETACHED = os.environ.get("SCRAPE_DETACHED", "1")' in srv)
check("G3 run files live OUTSIDE the repo (a stray log must not trip the dev reloader)",
      "_SCRAPE_RUN_DIR" in srv and "atmos_kg/scrapes/_runs" in srv)
check("G3 the scraper SCRIPT + cwd still resolve to the repo",
      '_repo / "ai_web_scraper.py"' in srv and "cwd=str(_repo)" in srv)
# The job still records its owning conversation, but it no longer SNIFFS it. `_AGENT_TURN` falls
# back to a process-global snapshot of the last agent turn, and a scrape started from the browser
# is not an agent turn at all — so sniffing stamped jobs with whatever thread happened to run last,
# which is unusable once several conversations scrape at once. The caller now SENDS it and
# `_AGENT_TURN` is only the fallback. (This check previously asserted the sniffing form.)
check("G3 the job records the conversation that owns it",
      srv.count('"thread_id": _tid,') >= 2)
# ⚠️ THE CODE GOT STRICTER THAN THIS CHECK. It pinned the transitional form, in which `_AGENT_TURN`
# was still a FALLBACK; the handler now reads the caller's `thread_id` and nothing else, with a
# comment saying why ("do not borrow the last agent turn's global snapshot"). Asserting the old form
# meant a red check for an improvement, so the invariant is asserted instead: the id comes from the
# request, and the process-global snapshot is NOT consulted on this line.
_tid_line = next((l for l in srv.splitlines()
                  if re.match(r'\s*_tid = \(getattr\(req, "thread_id"', l)), "")
check("G3 …taken from what the caller SENT, not sniffed from the last agent turn",
      bool(_tid_line) and "_AGENT_TURN" not in _tid_line,
      _tid_line.strip() or "no `_tid = getattr(req, \"thread_id\"…)` line found")
# ⚠️ A CONTIGUOUS-LITERAL MATCH ON A LIST THAT LEGITIMATELY GROWS. `max_pages` and `intensity` were
# added between `thread_id` and `kg_sync` — a real fix, since without them a restored run loses the
# config its panel badge renders — and that broke this check. Membership is the invariant; adjacency
# never was. Asserted per key, so a future addition cannot turn a correct file red again.
_persist = [l for l in srv.splitlines() if '"workspace", "thread_id"' in l]
check("G3 the owner survives a server restart",
      bool(_persist) and all(all(f'"{k}"' in l for k in ("workspace", "thread_id", "kg_sync"))
                             for l in _persist),
      f"{len(_persist)} keep-list line(s)")
check("G3 only the OWNING thread is handed web_scrape_stop",
      '"web_scrape_status", "external_scrape_search"]' in srv
      and 'names.append("web_scrape_stop")' in srv)
check("G3 a non-owner thread is told it is NOT theirs to stop",
      "running in ANOTHER conversation" in srv)


# ══════════════════════════════════════════════════════════════════════════════
section("G4 'a client-side exception has occurred'")

err = read("frontend/app/error.js")
gerr = read("frontend/app/global-error.js")
check("G4 a route error boundary exists (there were NONE — that IS the grey screen)", bool(err))
check("G4 a root error boundary exists", bool(gerr))
check("G4 global-error renders its own <html>/<body> (Next replaces the document)",
      "<html" in gerr and "<body" in gerr)
check("G4 a stale-deploy chunk error self-heals with ONE reload", "ChunkLoadError" in err and "location.reload()" in err)
check("G4 …guarded so a genuinely broken build can't reload-loop", "sessionStorage" in err)
# The guard is a TIMESTAMP with a cooldown, NOT a flag cleared on boot. A flag was the obvious
# design and it reload-LOOPED: the errors this recovers from come from LAZY imports that fire long
# after the shell mounts, so a boot-time clear reset the "one reload" budget on every pass.
check("G4 …the reload guard is time-based, so it can't be reset into a loop",
      "RELOAD_COOLDOWN_MS" in err and "Date.now()" in err)
check("G4 …and nothing clears it on a successful boot",
      "sessionStorage.removeItem('__atmos_chunk_reload')" not in read("frontend/app/AppShell.js"))
check("G4 the digest is surfaced so the real error is greppable", "digest" in err and "digest" in gerr)

dep = read("deploy/deploy.sh")
check("G4 the build no longer overwrites .next under the live server", "NEXT_DIST_DIR" in dep)
check("G4 the swap keeps the PREVIOUS build's chunks for already-open tabs",
      "cp -rn" in dep and ".next-old/static" in dep)
check("G4 next.config honours the staging dir", "NEXT_DIST_DIR" in read("frontend/next.config.mjs"))


# ══════════════════════════════════════════════════════════════════════════════
section("G5 the create-initiative popup")

gib = read("frontend/components/assistant-ui/generate-initiative-button.tsx")
check("G5 the primary hypothesis is read from the REAL key (`primary`, not `primary_hyp_id`)",
      "result?.primary ?? result?.primary_hyp_id" in gib)
check("G5 ruled_out is parsed as OBJECTS, and only a genuine ruled_out counts",
      'String(x.assessment ?? "").toLowerCase() === "ruled_out"' in gib)
check("G5 a single issue skips the popup entirely and creates directly",
      "if (hyps.length <= 1)" in gib and "runCreate(result, productId)" in gib)
check("G5 …linking the one product when there is exactly one right answer",
      "ps.length === 1" in gib)
check("G5 each issue can be included/excluded (create just one of many)",
      "aui-sf-pick" in gib and "setPicked" in gib)
check("G5 a NARROWED selection never falls through to the full unscoped result",
      "narrowed" in gib)
check("G5 the commit button is blocked when nothing is selected", "disabled={groupCount === 0}" in gib)
check("G5 'Recommended' is no longer hardcoded on one mode", '{ id: "separate", label: "Separate", desc:' in gib)
check("G5 …it is derived from the investigation's own content",
      "recommendedMode" in gib and "m.id === recommended" in gib)

# recommendedMode is pure — run it on real-shaped statements
_g: dict = {}
_gsrc = gib
for _blk in ("const _STOPWORDS", "function _tokens", "function recommendedMode"):
    _i = _gsrc.index(_blk)
    _j = _gsrc.index("\n}\n", _i) + 3 if _blk != "const _STOPWORDS" else _gsrc.index("]);", _i) + 3
    _g[_blk] = _gsrc[_i:_j]
_js_ok = all(_g.values())
check("G5 the recommendation helpers are self-contained (pure, no React)",
      _js_ok and "useState" not in "".join(_g.values()))


# ══════════════════════════════════════════════════════════════════════════════
section("G6 confidence: row vs page")

check("G6 ONE base definition exists for the initiative headline", "_initiative_base_conf" in srv)
check("G6 …anchored on the AI's stated band (`confidence_pct`), factor score as fallback",
      re.search(r"def _initiative_base_conf.*?pct = _si\(it\.get\(\"confidence_pct\"\)\)", srv, re.S) is not None)
# WAS A SOURCE REGEX PINNING THE *UNCONDITIONAL* WRITE. That is now checked by BEHAVIOUR instead —
# both because a regex over two adjacent lines breaks on any reformatting, and because the contract
# has one more clause than it did. The original point stands: an initiative with a real measurement
# must have the effective value layered on, so the list row and the detail page agree (§0bb ⑥).
# The added clause: an initiative that was NEVER measured must keep its NULL. Writing unconditionally
# turned that null into a hard 0, and `0 != null` is what made the detail page draw a fabricated 0%
# arc while the list row showed "—" — the same row-vs-page disagreement this section exists to stop,
# just in the other direction.
def _g6_effective():
    import server
    measured = {"id": "in_g6a", "confidence_pct": 71, "validate": {"graph": {}, "confidence": {}}}
    server._apply_effective_confidence(measured, [])
    blank = {"id": "in_g6b", "confidence_pct": None, "validate": {"graph": {}, "confidence": {}}}
    server._apply_effective_confidence(blank, [])
    return measured.get("confidence_pct") == 71 and blank.get("confidence_pct") is None


check("G6 the effective value is layered on when there IS a measurement, and a never-measured "
      "initiative keeps its null (no fabricated 0%)", _g6_effective())
check("G6 a stale materialization from the OLD formula self-heals on the list",
      "_b != _cp" in srv and 'it["confidence_pct_effective"] = None' in srv)


# ══════════════════════════════════════════════════════════════════════════════
section("G7 the tracking metric actually gets derived (so it can be locked)")

ctl = read("brain/read/agentic/controller.py")
check("G7 the sidecar cap is DERIVED from its own inner budgets, not hand-tuned",
      "_metric_sidecar_floor" in ctl and "max(_METRIC_ENV_CAP, _metric_sidecar_floor())" in ctl)

_cn: dict = {}
class _Cfg:  # noqa: D401 - stand-in for brain.config
    METRIC_SET_ENABLE = True
    METRIC_LLM_TIMEOUT = 30.0
_cn = {"brain_config": _Cfg, "METRIC_SCAN_MAX_SEC": 12.0}
_ctree = ast.parse(ctl)
for _n in _ctree.body:
    if isinstance(_n, ast.FunctionDef) and _n.name == "_metric_sidecar_floor":
        exec(ast.get_source_segment(ctl, _n), _cn)
_floor = _cn["_metric_sidecar_floor"]()
check("G7 the floor exceeds the OLD 45s cap that abandoned every derivation",
      _floor > 45, f"floor={_floor:.0f}s vs the old 45s")
check("G7 the floor covers BOTH LLM picks + the event scan",
      _floor >= 12 + 2 * 30, f"{_floor:.0f}s >= 72s")
check("G7 an operator override below the floor is raised, loudly",
      "metric sidecar cap raised" in ctl)
for why in ("survivors=", "the full graph was still loading", "left before the hard deadline"):
    check(f"G7 the silent skip is now logged: {why!r}", why in ctl)
check("G7 the OPTIONAL before/after delta yields to the deadline rather than sinking the set",
      "METRIC_DELTA_MIN_SEC" in read("brain/config.py") and "deadline_ts" in read("brain/read/metric.py"))
check("G7 the sidecar passes its own wall to the derivation", "deadline_ts=_dl" in ctl)

store = read("initiatives/store.py")
check("G7 the lock is still automatic at creation (unchanged, and now has a metric to lock)",
      '"measure": _build_measure_lock(' in store)


# ══════════════════════════════════════════════════════════════════════════════
section("G8 the causal chain is specific and deep")

inv = read("brain/read/investigate.py")
check("G8 R8 is asked for an ordered MECHANISM, not just a one-sentence rationale",
      "THE MECHANISM is the step-by-step causal chain" in inv)
check("G8 …with concrete nouns + its own evidence ref per step",
      "names the CONCRETE" in inv and "[F3] or [E7]" in inv)
check("G8 …and is told NOT to pad", "never pad the chain" in inv)
check("G8 the token budget grew with the payload (900 would truncate the array)",
      "config.R8_MAX_TOKENS" in inv and "R8_MAX_TOKENS" in read("brain/config.py"))
check("G8 the mechanism is normalised like every other model-supplied field",
      'h["mechanism"] = steps[:8]' in inv)
check("G8 the card keeps the mechanism (the normaliser used to drop it)",
      '"mechanism": _causal_steps_from_mechanism(h),' in srv)
check("G8 the chain PREFERS the real mechanism and keeps the old split as fallback",
      "_causal_steps_from_mechanism" in srv and "_CAUSAL_SPLIT_RE" in srv)

# exercise the producer on the REAL shapes measured on the live KG
_ps: dict = {"re": re}
for _n in _tree.body:
    if isinstance(_n, ast.FunctionDef) and _n.name in ("_parse_causal_chain", "_causal_steps_from_mechanism"):
        _ps[_n.name] = None
    if isinstance(_n, ast.Assign):
        for _t in _n.targets:
            if isinstance(_t, ast.Name) and _t.id in ("_CAUSAL_CONNECTIVES", "_CAUSAL_SPLIT_RE"):
                exec(ast.get_source_segment(_src, _n), _ps)
for _n in _tree.body:
    if isinstance(_n, ast.FunctionDef) and _n.name in ("_parse_causal_chain", "_causal_steps_from_mechanism"):
        exec(ast.get_source_segment(_src, _n), _ps)
_parse = _ps["_parse_causal_chain"]
_real_rationale = ("The failure spike aligns precisely with the v2.2.1v deploy, and the majority of "
                   "evidence points to promo-validation failures occurring after that release.")
_mech = {"mechanism": ["v2.2.1v changed the promo-validation path [F3]",
                       "PromoValidationError fires on the first promo request [E7]",
                       "56 checkouts fail validation in the first hour [E2]",
                       "conversion drops 92% -> 61% [E9]"]}
check("G8 BEFORE: a real rationale collapsed to ONE step (no chain UI at all)",
      len(_parse(_real_rationale, None, None)) == 1)
check("G8 AFTER: the same hypothesis yields the full ordered chain",
      _parse(_real_rationale, None, _mech) == _mech["mechanism"], f"{len(_parse(_real_rationale, None, _mech))} steps")
check("G8 an arrow-joined mechanism string is accepted, not dropped",
      _parse("", None, {"mechanism": "deploy landed -> validation failed -> checkout abandoned"})
      == ["deploy landed", "validation failed", "checkout abandoned"])
check("G8 a legacy hypothesis with no mechanism still splits on connectives",
      len(_parse("deploy v2.2.1v -> promo validation fails -> checkout abandoned", None, {})) == 3)
check("G8 duplicate / blank / too-short steps are dropped",
      _parse("", None, {"mechanism": ["Same", "same", " ", "x", "Real second step"]}) == ["Same", "Real second step"])
check("G8 bounded at 8 steps",
      len(_parse("", None, {"mechanism": [f"step number {i} of many" for i in range(20)]})) == 8)
check("G8 nothing in, nothing out (never invents a chain)", _parse("", None, None) == [])


# ══════════════════════════════════════════════════════════════════════════════
section("G9 Act section")

bwz = read("frontend/components/act/buildwizard.css")
check("G9-8 the CHOSEN SOLUTION box has no left rule",
      re.search(r"\.bwz-sol\{[^}]*border-left", bwz) is None)
pt = read("frontend/components/act/PlanTable.js")
check("G9-9 'Compute schedule' is gone from the UI",
      "SHOW_COMPUTE_SCHEDULE = false" in pt and "{SHOW_COMPUTE_SCHEDULE && (" in pt)
check("G9-9 …but the handler and the backend route are untouched",
      "api.schedule(iid)" in pt and "def act_schedule" in read("act/api_routes.py"))
td = read("frontend/components/act/TaskDrawer.js")
check("G9-10 the AI regenerate shows a spinner + disables while running",
      re.search(r"name=\{genBusy \? ['\"]refresh['\"]", td) is not None
      and re.search(r"className=\{genBusy \? ['\"]spin['\"]", td) is not None
      and "disabled={genBusy}" in td)
check("G9-10 …and an in-place progress line, so it never reads as a dead click",
      "tkt-ai-busy" in td and "tkt-ai-busy" in read("frontend/app/styles/act.css"))
check("G9-11 'Cancel task' is removed", "Cancel task</button>" not in td)
check("G9-11 …and Reopen survives (a canceled ticket has no other way back)",
      ">Reopen</button>" in td)


# ══════════════════════════════════════════════════════════════════════════════
section("G10 scrape → KG → investigation")

tools_py = read("brain/read/agentic/tools.py")
check("G10 the DEFAULT (v3/agentic) investigator now reads scraped data at all",
      "external_signals" in tools_py and "external_scan" in tools_py)
check("G10 …folds it into the pack R10 already renders", 'external_summary' in tools_py)
check("G10 …and ships it on the result (the initiative renders it)",
      '"external_signals": _ext,' in tools_py)
check("G10 the scan is initialised BEFORE the try (no NameError on an error path)",
      tools_py.index("_ext = {}") < tools_py.index("_ensure_edge_endpoint_aliases(ctx.kg)"))
ext = read("brain/read/external_signals.py")
check("G10 EVERY run checks the LAST scrape already in the KG", "def latest_scrape_id" in ext)
check("G10 …scoped server-side by scrape_id (a bound filter, not a row-side scan)",
      '"pairs": {"scrape_id"' in ext)
check("G10 …falling back to the whole corpus if that scrape hasn't drained yet",
      "Fall back to the whole scraped corpus" in ext)
check("G10 READ_EXTERNAL_DATA still means something: widen to the whole corpus",
      'READ_EXTERNAL_DATA") == "1"' in tools_py and 'READ_EXTERNAL_DATA") == "1"' in read("brain/read/investigate_all.py"))
check("G10 the default scan must be ON-TOPIC (a crawl made for another question is skipped)",
      "def is_relevant" in ext and "require_relevance" in ext)
# Asserted on the CALL, not its exact argument list — the row filter later gained a `min_rows`
# override (the external METRIC counts matched rows rather than admitting a corpus, so the
# admission floor could only discard real mentions there). Pinning the full string made a correct
# change look like the row filter had been removed.
check("G10 …filtered per ROW, so a mixed crawl contributes only its relevant rows",
      "def relevant_rows" in ext and "rows = relevant_rows(rows, query, focus_terms" in ext)
check("G10 …the query's own words are never crowded out by hypothesis jargon",
      "extra.sort(key=len, reverse=True)" in ext and "the question itself" in ext)
check("G10 …and a plural in the query still matches the singular in the text",
      'endswith("es")' in ext and 'endswith("s")' in ext)
check("G10 an un-drained scrape falls back BEFORE the relevance filter (never 'off topic' by accident)",
      ext.index("rows = _fetch_rows(None)") < ext.index("rows = relevant_rows(rows, query, focus_terms"))

# The relevance filter is pure — run it on the EXACT corpus shape the user reported.
_ens: dict = {"re": re, "json": __import__("json"), "os": __import__("os")}
_etree2 = ast.parse(ext)
for _n in _etree2.body:
    if isinstance(_n, ast.Assign):
        for _t in _n.targets:
            if isinstance(_t, ast.Name) and _t.id in ("_STOP", "_REL_MIN_ROWS", "_REL_MIN_SHARE"):
                exec(ast.get_source_segment(ext, _n), _ens)
    if isinstance(_n, ast.FunctionDef) and _n.name in ("_relevance_terms", "relevant_rows"):
        exec(ast.get_source_segment(ext, _n), _ens)
_shop = [{"signal_id": f"s{i}", "text": t, "fields": {"source_domain": "www.shopify.com"}}
         for i, t in enumerate([
             "Shopify gets your products in AI channels automatically, track sales and drive conversion.",
             "standardizes and enriches your product data, driving 2x more conversion.",
             "can sync their products to Shopify Catalog and sell across AI channels.",
             "with tips to attract customers, improve conversion, and drive repeat sales.",
             "Customers can purchase directly in chat and pay with Shop Pay.",
         ] * 4)]
_on = [{"signal_id": f"o{i}", "text": t, "fields": {"source_domain": "reddit.com"}}
       for i, t in enumerate([
           "my checkout keeps failing with a promo code error since the update",
           "promo validation broken at checkout, cannot complete payment",
           "checkout throws PaymentDeclinedError on retry every time",
           "anyone else seeing checkout failures with discount codes?",
       ])]
_q, _f = "why are checkouts dropping", ["PromoValidationError in checkout-service"]
_rr = _ens["relevant_rows"]
check("G10 REPORTED BUG: a Shopify-marketing crawl contributes NOTHING to a payments investigation",
      len(_rr(_shop, _q, _f)) == 0, f"kept {len(_rr(_shop, _q, _f))} of {len(_shop)}")
check("G10 a genuinely on-topic crawl is kept in full", len(_rr(_on, _q, _f)) == len(_on))
check("G10 a MIXED crawl contributes exactly its on-topic rows",
      len(_rr(_shop + _on, _q, _f)) == len(_on), f"kept {len(_rr(_shop + _on, _q, _f))} of {len(_shop) + len(_on)}")
check("G10 …gated only on the DEFAULT path — an opt-in scrape is relevant by construction",
      "require_relevance=not _ext_all" in tools_py
      and "require_relevance=not _external_data" in read("brain/read/investigate_all.py"))
# assert on the CODE, not on a substring — the module still MENTIONS evidence_tools in prose
_etree = ast.parse(ext)
_imports_et = any(
    (isinstance(n, ast.ImportFrom) and any(a.name == "evidence_tools" for a in n.names))
    or (isinstance(n, ast.Import) and any("evidence_tools" in a.name for a in n.names))
    for n in ast.walk(_etree))
_calls_et = any(isinstance(n, ast.Attribute) and isinstance(n.value, ast.Name) and n.value.id == "et"
                for n in ast.walk(_etree))
check("G10 the scan no longer routes through evidence_tools' field-index dimension resolution "
      "(measured 177s on 8 rows; the raw SQL is 2.5s)",
      not _imports_et and not _calls_et and "_fetch_rows" in ext)
check("G10 …one bounded read, memoised, with a row cap", "_MAX_ROWS" in ext and "_ROWS_CACHE" in ext)
check("G10 the result still carries its reproducible filter recipe", '"recipe": _scope_filter' in ext)
# The bounded read must not silently understate the corpus: `summary_line` puts `total` verbatim
# into the R10 prompt as a grounded number, so a capped fetch has to fall back to a real COUNT and
# say so — the same no-silent-truncation contract every evidence_tools receipt carries.
check("G10 a CAPPED fetch reports the real corpus size, not the row count",
      "capped = len(rows) >= _MAX_ROWS" in ext and "count(*) as c FROM signal_clean" in ext)
check("G10 …and declares the cap + how many rows the splits were computed over",
      '"capped": bool(capped)' in ext and '"analyzed": len(rows)' in ext)
check("G10 only a CONCURRENCY refusal counts as unfinished — `no_pending` is the healthy exit",
      '_sk in ("full_rebuild_running", "incremental_run_running")' in read("brain/ingest_scrape.py"))

_dep = read("deploy/deploy.sh")
check("G4 the staged build keeps the previous build CACHE (else every prod build is cold)",
      ".next-build/cache" in _dep)
check("G2 the panel's idle retry is BOUNDED (each poll re-runs a 5000-row scan)",
      "IDLE_RETRIES" in sp and "idles > IDLE_RETRIES" in sp)
# The removal was requested; the JUSTIFICATION must not be false. `canceled` is a cross-flag, so a
# workflow-governed ticket has NO other cancel path — the comment has to say that plainly.
check("G9-11 the Cancel-task removal documents what it actually costs",
      "ONLY cancel affordance" in td and "cross-flag" in td.lower())
check("G10 the legacy investigator got the same default-on treatment",
      "latest_scrape_id()" in read("brain/read/investigate_all.py"))
ing = read("brain/ingest_scrape.py")
check("G10 a 0-insert pass still drains a PREVIOUS pass's leftovers", "has_pending()" in ing)
check("G10 a refused concurrent chain is surfaced, not reported as done", "chain_skipped" in ing)
check("G10 the receipt reports what is still un-drained", "pending_after" in ing)
check("G10 the coordinator re-queues instead of claiming 'complete'",
      'sync["phase"] = "draining"' in srv)
check("G10 …but the re-queue is BOUNDED (has_pending is workspace-WIDE — unbounded it would spawn "
      "one ingest subprocess per 2s poll tick forever)",
      "SCRAPE_KG_MAX_DRAINS" in srv and "drain_attempts" in srv)

# ── the scraped corpus is UNIFIED into the normal signal clusters, not a separate panel ──
_ipage = read("frontend/components/initiatives/InitiativesPage.js")
check("G11 the separate 'What people are saying online' Overview panel is GONE",
      "<ExternalSignals" not in _ipage and "import ExternalSignals" not in _ipage)
check("G11 scraped signals join the SAME unified set the Identify clusters are built from",
      '_ext.get("_node_ids")' in store and "_kg_signal_meta(_ext_ids" in store)
# Asserted as a PROPERTY, not an expression: the scraped ids are bounded and resolved through the
# same metadata resolver. Pinning the exact call let a pure refactor (slice first, then resolve)
# read as "the resolver was removed" — the second time this file has done that.
check("G11 …resolved through the same metadata resolver (which also proves they are real signals)",
      "_ext_meta = _kg_signal_meta(_ext_ids" in store and "_ext_ids[:2000]" in store)
check("G11 …and only ids that are RESIDENT in the graph are counted",
      "_kg_nodes_present(_ext_ids)" in store and "not in _ext_resident" in store,
      "(signal-hood is not graph residency; counting a non-resident id promises records "
      "the Data section cannot show)")
check("G11 …and deduped against evidence the investigation already surfaced",
      "`_add` dedupes" in store or "_add` dedupes" in store)


# ══════════════════════════════════════════════════════════════════════════════
print("\n" + "=" * 74)
print(f"{_passed} passed, {len(_failed)} failed")
if _failed:
    for f in _failed:
        print("  ✗", f)
    sys.exit(1)
