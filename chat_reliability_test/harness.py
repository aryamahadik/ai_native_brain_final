#!/usr/bin/env python3
"""
Chat-reliability test harness (READ-ONLY; does not touch brain/ or server code).

Drives the REAL chat path: POST /api/investigate (SSE) on :8000 — the exact
endpoint the chat UI calls. Replicates the frontend's buildContext() so follow-ups
carry the same thread memory a real user would send. Logs every turn to runs/*.json
and prints a compact summary.

Usage:  python3 harness.py <plan.json>
plan item: {"id","query","thread":"fresh"|"conv","note"}
"""
import json, sys, os, time, uuid, urllib.request

BASE = os.environ.get("ATMOS_BASE", "http://localhost:8000")
HERE = os.path.dirname(os.path.abspath(__file__))
RUNS = os.path.join(HERE, "runs")
os.makedirs(RUNS, exist_ok=True)

CTX_MAX, CTX_FULL, CTX_OLD = 24000, 12000, 900   # mirror frontend page.js


def middle_trim(s, n):
    s = s or ""
    if len(s) <= n:
        return s
    head = int(n * 0.6)
    tail = n - head - 12
    return s[:head] + "…[trimmed]…" + s[-tail:]


def inv_skeleton(res):
    if not isinstance(res, dict):
        return ""
    ev = res.get("events") or {}
    bits = [f"route={res.get('route')}", f"confidence={res.get('confidence')}"]
    if res.get("root_cause"):
        bits.append(f"root_cause={str(res.get('root_cause'))[:300]}")
    if ev.get("total_events") is not None:
        bits.append(f"measured(total={ev.get('total_events')},failed={ev.get('failure_events')},"
                    f"succeeded={ev.get('success_events')},neutral={ev.get('neutral_events')})")
    if ev.get("by_integration_outcome"):
        bits.append(f"by_integration={json.dumps(ev.get('by_integration_outcome'))[:500]}")
    if ev.get("success_by_name"):
        bits.append(f"success_types={json.dumps(ev.get('success_by_name'))[:300]}")
    if ev.get("version_breakdown"):
        bits.append(f"by_version={json.dumps(ev.get('version_breakdown'))[:200]}")
    if res.get("ruled_out"):
        bits.append("ruled_out=" + "; ".join(str(r.get('hypothesis', r))[:80] for r in res["ruled_out"][:4]))
    if res.get("caveat"):
        bits.append(f"caveat={str(res.get('caveat'))[:200]}")
    if res.get("missing_data"):
        bits.append(f"missing_data={str(res.get('missing_data'))[:200]}")
    return "\n[investigation: " + " | ".join(bits) + "]"


def build_context(messages):
    """Faithful replica of frontend page.js buildContext()."""
    msgs = messages[-8:]
    latest_rjr = -1
    for i, m in enumerate(msgs):
        inv = m.get("investigation")
        if m["role"] == "assistant" and isinstance(inv, dict) and inv.get("kind") == "rjr" and inv.get("result"):
            latest_rjr = i
    parts = []
    for i, m in enumerate(msgs):
        inv = m.get("investigation")
        if m["role"] == "user":
            parts.append("User: " + (m.get("content") or "")[:600])
        elif m["role"] == "assistant" and isinstance(inv, dict) and inv.get("kind") == "rjr" and inv.get("result"):
            if i == latest_rjr:
                parts.append("Assistant: " + middle_trim(m.get("content") or "", CTX_FULL) + inv_skeleton(inv["result"]))
            else:
                parts.append("Assistant: " + (m.get("content") or "")[:CTX_OLD] + inv_skeleton(inv["result"]))
        elif m["role"] == "assistant":
            parts.append("Assistant: " + (m.get("content") or "")[:CTX_OLD])
    ctx = "\n".join(parts)
    if len(ctx) > CTX_MAX:
        ctx = ctx[-CTX_MAX:]
    return ctx


def run_turn(query, context, thread_id):
    """POST /api/investigate and drain the SSE stream. Returns the captured turn."""
    body = json.dumps({"query": query, "context": context, "thread_id": thread_id}).encode()
    req = urllib.request.Request(BASE + "/api/investigate", data=body,
                                 headers={"Content-Type": "application/json"})
    t0 = time.time()
    stages, final_result, answer_ready, saved, n_events = [], None, None, None, 0
    last_stage = None
    resp = urllib.request.urlopen(req, timeout=90)   # keepalives every ~10s keep reads flowing
    for raw in resp:
        line = raw.decode("utf-8", "replace").rstrip("\n")
        if not line.startswith("data: "):
            continue
        try:
            ev = json.loads(line[6:])
        except Exception:
            continue
        n_events += 1
        t = ev.get("type")
        if t == "stage":
            last_stage = ev.get("title") or ev.get("stage")
            # keep one compact entry per stage
            stages.append({"stage": ev.get("stage"), "title": ev.get("title"),
                           "status": ev.get("status"), "t": ev.get("t"),
                           "cot": (ev.get("cot") or "")[:600]})
            print(f"      · {ev.get('t','?')}s {ev.get('stage')}: {str(ev.get('title'))[:70]} [{ev.get('status')}]", flush=True)
        elif t == "answer_ready":
            answer_ready = ev.get("result") or {}
        elif t == "final":
            final_result = ev.get("result") or {}
        elif t == "saved":
            saved = ev
        elif t == "error":
            print("      !! error event:", ev.get("message"), flush=True)
    res = final_result if final_result is not None else (answer_ready or {})
    elapsed = round(time.time() - t0, 1)
    return {"query": query, "elapsed_s": elapsed, "n_events": n_events,
            "result": res, "stages": stages, "saved": bool(saved),
            "last_stage": last_stage}


def summarize(turn):
    r = turn["result"] or {}
    ev = r.get("events") or {}
    return {
        "route": r.get("route"),
        "confidence": r.get("confidence"),
        "root_cause": (str(r.get("root_cause")) if r.get("root_cause") else None),
        "halted": r.get("halted"),
        "total_events": ev.get("total_events"),
        "failed": ev.get("failure_events"),
        "succeeded": ev.get("success_events"),
        "neutral": ev.get("neutral_events"),
        "by_integration": ev.get("by_integration_outcome"),
        "success_types": ev.get("success_by_name"),
        "by_version": ev.get("version_breakdown"),
        "top_errors": ev.get("top_errors"),
        "n_evidence": len(r.get("evidence_chain") or []),
        "n_ruled_out": len(r.get("ruled_out") or []),
        "elapsed_s": turn["elapsed_s"],
        "answer_len": len(r.get("answer") or ""),
    }


def main():
    plan_path = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "plan.json")
    plan = json.load(open(plan_path))
    conv_thread = "convtest-" + uuid.uuid4().hex[:8]
    conv_messages = []
    print(f"=== running plan {os.path.basename(plan_path)}  ({len(plan)} turns)  conv_thread={conv_thread} ===\n", flush=True)
    for item in plan:
        pid, query, mode = item["id"], item["query"], item.get("thread", "fresh")
        if mode == "conv":
            thread_id = conv_thread
            context = build_context(conv_messages)
        else:
            thread_id = "fresh-" + uuid.uuid4().hex[:8]
            context = ""
        print(f"[{pid}] ({mode}) Q: {query}", flush=True)
        if context:
            print(f"      ctx={len(context)} chars", flush=True)
        try:
            turn = run_turn(query, context, thread_id)
        except Exception as e:
            print(f"      !! TURN FAILED: {e}", flush=True)
            turn = {"query": query, "error": str(e), "result": {}, "stages": [], "elapsed_s": None}
        turn["id"] = pid
        turn["mode"] = mode
        turn["note"] = item.get("note", "")
        s = summarize(turn)
        turn["summary"] = s
        # console summary
        print(f"  -> route={s['route']} conf={s['confidence']} {s['elapsed_s']}s "
              f"total={s['total_events']} failed={s['failed']} succ={s['succeeded']}", flush=True)
        if s["root_cause"]:
            print(f"     root_cause: {s['root_cause'][:160]}", flush=True)
        ans = (turn["result"] or {}).get("answer") or ""
        print(f"     ANSWER ({len(ans)} ch): {ans[:600].replace(chr(10),' ')}", flush=True)
        print("", flush=True)
        # persist (JSON only — safe under uvicorn reload)
        with open(os.path.join(RUNS, f"{pid}.json"), "w") as fh:
            json.dump(turn, fh, indent=2, default=str)
        # thread memory for follow-ups
        if mode == "conv":
            conv_messages.append({"role": "user", "content": query})
            r = turn["result"] or {}
            inv = None
            if r.get("route") in ("investigation", "lookup") or r.get("root_cause") or (r.get("events") or {}).get("total_events"):
                inv = {"kind": "rjr", "result": r}
            conv_messages.append({"role": "assistant", "content": r.get("answer") or "", "investigation": inv})
    print("=== plan complete ===", flush=True)


if __name__ == "__main__":
    main()
