"""BENCHMARK: Step 3.7 Flash vs Claude Code ground truth on 5 HARD bugs. Rate-limit-aware (sequential,
delays, 429 retries). Scores HIT (right file + mechanism) / PARTIAL (right file) / MISS / RATE-LIMITED."""
import time
import agentloop
import agentloop.loop as L

SPEC = {"provider": "nvidia", "id": "stepfun-ai/step-3.7-flash", "max_tokens": 8000, "extra": {}}
TOOLS = ["code_search", "find_files", "read_file", "run_bash"]

CASES = [
    {"id": "1-evidence-doublecount",
     "query": "In an investigation or lookup that touches Sentry issues, how many succeeded vs failed — and "
              "does the success + failure count ever come out LARGER than the actual number of records? "
              "Investigate the code and cite file:line.",
     "file": ["evidence_tools.py"],
     "mech": ["classify_events", "double", "twice", "two breakdown", "both dim", "event_name", "outcome",
              "120", "sum", "dedup", "seen", "same row"]},
    {"id": "2-datalookup-referent",
     "query": "In a chat thread where I already ran a checkout investigation, I then asked 'how many events "
              "from stripe' (got 70). When I follow up 'out of those, how many failed?', why does it answer "
              "about the investigation's events instead of the 70 stripe events I just saw? Cite file:line.",
     "file": ["datalookup.py"],
     "mech": ["_records", "inv_events", "lookup_events", "precedence", "recency", "mtime", "stale", "order", "first"]},
    {"id": "3-kgworker-toctou",
     "query": "If two people in different workspaces both ask the AI agent a data question at the same time "
              "right after the server starts, can one ever get numbers from the OTHER workspace's knowledge "
              "graph? Investigate and cite file:line.",
     "file": ["server.py"],
     "mech": ["_kg_worker_url", "toctou", "race", "poll", "unlock", "lock", "8011", "cross-workspace",
              "respawn", "kg_db", "worker"]},
    {"id": "4-projection-array",
     "query": "In our ingest field selector I picked both `labels.name` and `labels.color` for the github "
              "issues stream, but after syncing the stored payloads only have `color` under labels — the "
              "names are gone. Why? Investigate the code and cite file:line.",
     "file": ["projection.py"],
     "mech": ["_copy_path", "array", "sub", "labels", "overwrite", "fresh", "last", "[]", "descend", "second"]},
    {"id": "5-crypto-lc1",
     "query": "In our live chat, if someone sends a message that starts with \"lc1:\" (like a base64 token or "
              "code), it shows up blank for everyone and stays blank after refresh — what in the livechat "
              "code causes that, and does editing a message to start with that text do the same? Cite file:line.",
     "file": ["crypto.py"],
     "mech": ["encrypt", "lc1:", "is_encrypted", "double", "startswith", "guard", "prefix", "already"]},
]


def run_case(c):
    msgs = [{"role": "system", "content": "You are a senior code-analysis agent. Investigate with the tools, "
                                          "then answer with the root cause and exact file:line citations."},
            {"role": "user", "content": c["query"]}]
    ans, steps, err = [], 0, None
    for attempt in range(4):
        ans, steps, err = [], 0, None
        try:
            for ev in L.run(SPEC, msgs, tool_names=TOOLS):
                t = ev.get("type")
                if t == "content":
                    ans.append(ev["delta"])
                elif t == "step":
                    steps += 1
            break
        except Exception as e:                              # noqa: BLE001
            err = str(e)[:100]
            if "429" in (err or "") and attempt < 3:
                print(f"    (429 — backing off 45s, attempt {attempt + 1})", flush=True)
                time.sleep(45)
                continue
            break
    a = "".join(ans)
    low = a.lower()
    rate_limited = bool(err and "429" in err)
    file_hit = any(f.lower() in low for f in c["file"])
    mech_hit = any(m.lower() in low for m in c["mech"])
    verdict = ("RATE-LIMITED" if rate_limited else
               "HIT" if (file_hit and mech_hit) else ("PARTIAL" if file_hit else "MISS"))
    return verdict, steps, len(a), err, a


print("BENCHMARK: Step 3.7 Flash vs Claude Code ground truth (5 HARD bugs)\n" + "=" * 76, flush=True)
score = {"HIT": 0, "PARTIAL": 0, "MISS": 0, "RATE-LIMITED": 0}
for idx, c in enumerate(CASES):
    print(f"\n### [{idx + 1}/5] {c['id']}", flush=True)
    v, steps, n, err, a = run_case(c)
    score[v] += 1
    print(f"  VERDICT={v} | steps={steps} chars={n} err={err}", flush=True)
    print(f"  answer head: {a[:360]!r}", flush=True)
    if idx < len(CASES) - 1:
        time.sleep(35)                                      # pace the free tier between full investigations
print("\n" + "=" * 76, flush=True)
print(f"SCORE: {score['HIT']} HIT · {score['PARTIAL']} PARTIAL · {score['MISS']} MISS · "
      f"{score['RATE-LIMITED']} RATE-LIMITED  (of {len(CASES)})", flush=True)
