"""Complete the benchmark: re-run bug 1 (full answer to verify HIT) + the 3 throttled bugs (3,4,5),
with LONG pacing + 429 backoff so the free tier doesn't throttle. FULL answers printed for honest scoring."""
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
     "file": ["evidence_tools.py"], "mech": ["double", "twice", "exceed", "larger", "120", "same row", "sum"]},
    {"id": "3-kgworker-toctou",
     "query": "If two people in different workspaces both ask the AI agent a data question at the same time "
              "right after the server starts, can one ever get numbers from the OTHER workspace's knowledge "
              "graph? Investigate and cite file:line.",
     "file": ["server.py"], "mech": ["_kg_worker_url", "toctou", "race", "poll", "unlock", "lock", "8011", "respawn", "kg_db"]},
    {"id": "4-projection-array",
     "query": "In our ingest field selector I picked both `labels.name` and `labels.color` for the github "
              "issues stream, but after syncing the stored payloads only have `color` under labels — the "
              "names are gone. Why? Investigate the code and cite file:line.",
     "file": ["projection.py"], "mech": ["_copy_path", "array", "overwrite", "fresh", "last", "[]", "descend", "second"]},
    {"id": "5-crypto-lc1",
     "query": "In our live chat, if someone sends a message that starts with \"lc1:\" (like a base64 token or "
              "code), it shows up blank for everyone and stays blank after refresh — what in the livechat "
              "code causes that, and does editing a message to start with that text do the same? Cite file:line.",
     "file": ["crypto.py"], "mech": ["encrypt", "lc1", "is_encrypted", "double", "startswith", "guard", "prefix", "already"]},
]


def run_case(c):
    msgs = [{"role": "system", "content": "You are a senior code-analysis agent. Investigate with the tools, "
                                          "then answer with the root cause and exact file:line citations."},
            {"role": "user", "content": c["query"]}]
    ans, steps, err = [], 0, None
    for attempt in range(5):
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
            if "429" in (err or "") and attempt < 4:
                print(f"    (429 — backing off 70s, attempt {attempt + 1})", flush=True)
                time.sleep(70)
                continue
            break
    a = "".join(ans)
    low = a.lower()
    rl = bool(err and "429" in err)
    fh = any(f.lower() in low for f in c["file"])
    mh = any(m.lower() in low for m in c["mech"])
    verdict = "RATE-LIMITED" if rl else ("HIT" if (fh and mh) else ("PARTIAL" if fh else "MISS"))
    return verdict, steps, len(a), err, a


print("BENCHMARK (completion run): Step 3.7 Flash on the remaining hard bugs\n" + "=" * 70, flush=True)
print("cooling 90s for the rate limit first...", flush=True)
time.sleep(90)
for idx, c in enumerate(CASES):
    print(f"\n### {c['id']}", flush=True)
    v, steps, n, err, a = run_case(c)
    print(f"  VERDICT={v} | steps={steps} chars={n} err={err}", flush=True)
    print(f"  FULL ANSWER:\n{a[:1100]}", flush=True)
    if idx < len(CASES) - 1:
        time.sleep(75)                                      # long pacing between full investigations
