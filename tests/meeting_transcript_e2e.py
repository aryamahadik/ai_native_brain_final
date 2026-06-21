"""End-to-end test for the meeting → transcript → initiative → pages flow.

Runs the REAL `server._route_meeting_transcript` against a throwaway ArcadeDB database, with the AI
freshness verdict + summary monkeypatched to be deterministic + offline. Asserts every requirement:

  • a dated, ATTENDEE-RESTRICTED Pages page (Transcript / <date> / <title — date>) with an initiative_view
    embed + summary + speaker-labelled transcript;
  • a RESTRICTED initiative transcript FILE (attendees only);
  • the initiative is UPDATED (confidence + problem refine + insight) and that update is workspace-wide;
  • a RESTRICTED 'initiative.meeting_transcript' ACTIVITY event (attendees only);
  • per-user visibility (a non-attendee CANNOT see the page / file / activity; an attendee CAN);
  • idempotency (a 2nd finalize doesn't duplicate); same-day meetings share ONE date folder;
  • audience UNION with people who actually spoke (open-meeting joiners);
  • edge cases: empty transcript → nothing filed; a non-initiative meeting → page only.

Run:  python3 -m tests.meeting_transcript_e2e        (from the repo root, system python3)
Exit code 0 = all PASS.  Creates + DROPS its own DB; never touches real workspaces.
"""
import os
import sys
import uuid
import time

# run from anywhere: put the repo root (parent of tests/) on the path so `import server` resolves
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import httpx

ARCADE_URL = os.environ.get("ARCADEDB_URL", "http://localhost:2480").rstrip("/")
ARCADE_AUTH = (os.environ.get("ARCADEDB_USER", "root"), os.environ.get("ARCADEDB_PASSWORD", "playwithdata"))

PASS, FAIL = 0, 0
def check(label, cond, extra=""):
    global PASS, FAIL
    if cond:
        PASS += 1
        print(f"  \033[32mPASS\033[0m  {label}")
    else:
        FAIL += 1
        print(f"  \033[31mFAIL\033[0m  {label}  {extra}")


def _server_cmd(cmd):
    r = httpx.post(f"{ARCADE_URL}/api/v1/server", json={"command": cmd}, auth=ARCADE_AUTH, timeout=30)
    return r


def main():
    db = f"mtg_e2e_{uuid.uuid4().hex[:8]}"
    print(f"\n=== meeting transcript E2E — scratch DB: {db} ===")
    _server_cmd(f"create database {db}")
    try:
        import server                                  # noqa: E402  (heavy import; defines the app + helpers)
        import meetings.store as mstore
        import pages as pages_store
        import pages.store as pstore                    # raw _arcade for assertions
        import activity as activity_mod
        import initiatives
        from auth import context as ctx

        # ---- deterministic, OFFLINE AI: a fresh+relevant verdict that updates the initiative ----
        server._assess_initiative_file = lambda it, fn, text: {
            "relevant": True, "fresh": True, "reason": "Meeting surfaced a new root-cause detail.",
            "summary": "The team confirmed the promo-validation regression in v2.2.1.",
            "confidence_delta": 15, "confidence_reason": "Two attendees independently confirmed it.",
            "problem_refinement": "Promo codes fail validation at checkout since the v2.2.1 deploy.",
            "insight": "Roll back the v2.2.1 promo validator as a hotfix.",
        }
        server._transcript_summary_blocks = lambda title, text: [
            {"type": "heading_3", "text": "Summary"},
            {"type": "paragraph", "text": "Recap: the promo validation regression was confirmed."},
            {"type": "heading_3", "text": "Action items"},
            {"type": "to_do", "text": "Roll back v2.2.1 promo validator", "checked": False},
        ]

        ORG = {"id": "u_org", "name": "Olivia Organizer", "email": "olivia@acme.com"}
        G1 = {"user_id": "u_guest1", "name": "Greg Guest", "email": "greg@acme.com"}
        G2 = {"user_id": "u_guest2", "name": "Gina Guest", "email": "gina@acme.com"}
        SPEAKER_ONLY = "u_walkin"      # joined + spoke but NOT on the guest list → must be unioned into audience
        STRANGER = "u_stranger"        # never in the meeting → must NEVER see the artifacts

        def seed_initiative():
            iid = f"in_{uuid.uuid4().hex[:10]}"
            initiatives.store.ensure_schema(db)
            doc = {
                "id": iid, "workspace_id": "", "product_id": "", "product_name": "",
                "name": "Checkout promo failures", "kind": "problem", "category": "quality",
                "impact": "high", "stage": "validated", "signals": 120,
                "confidence": "medium", "confidence_pct": 50, "tc": {"i": 120, "e": 40, "c": 50},
                "owner": ORG, "assignee": {}, "archived": False,
                "source": {"thread_id": f"t_{uuid.uuid4().hex[:6]}", "query": "why are checkouts dropping"},
                "snapshot": {"root_cause": "promo validation error", "query": "why are checkouts dropping"},
                "problem_statement": {"who": "shoppers", "what": "promo fails at checkout",
                                      "when": "after v2.2.1", "impact": "lost sales"},
                "clusters": [], "signals_list": [], "source_mix": [],
                "validate": {"confidence": {"overall": 50, "threshold": 60}}, "hypotheses": [], "hypotheses_src": [],
                "file_insights": [], "created_at": initiatives.store._now(), "updated_at": initiatives.store._now(),
            }
            initiatives.store._arcade(f"INSERT INTO initiatives CONTENT :doc", {"doc": doc}, db, kind="command")
            return iid

        def seed_meeting(*, iid="", starts="2026-06-21T10:00:00", guests=(G1, G2), recording=True, title="Standup"):
            eid = f"ev_{uuid.uuid4().hex[:10]}"
            mstore.ensure_schema(db)
            doc = {
                "id": eid, "workspace_id": "", "title": title, "starts_at": starts,
                "ends_at": starts.replace("10:00", "10:30"), "all_day": False, "is_meeting": True,
                "organizer": ORG, "guests": list(guests), "meeting_state": "live",
                "transcript_recording": recording, "initiative_id": iid,
                "initiative_name": "Checkout promo failures" if iid else "",
                "created_at": mstore._now(), "updated_at": mstore._now(),
            }
            mstore._arcade(f"INSERT INTO calendar_events CONTENT :doc", {"doc": doc}, db, kind="command")
            return eid

        def as_user(uid):
            ctx.set_active(db, db + "_kg", "ws_test", {"id": uid, "name": uid, "email": uid + "@acme.com"})

        def find_page_under_transcript(title_prefix):
            pstore.ensure_schema(db)
            rows = pstore._arcade("SELECT FROM pages WHERE title LIKE :t LIMIT 5",
                                       {"t": f"{title_prefix}%"}, db)
            return rows

        # ============ CASE 1 — initiative-linked meeting, full flow ============
        print("\n[case 1] initiative-linked recorded meeting → page + file + initiative update + activity")
        iid = seed_initiative()
        eid = seed_meeting(iid=iid)
        # captions from organizer, a guest, AND a walk-in who isn't on the guest list
        mstore.append_caption(eid, ORG["id"], ORG["name"], "Welcome everyone, let's review the promo bug.", target=db)
        mstore.append_caption(eid, G1["user_id"], G1["name"], "Promo codes fail validation since v2.2.1.", target=db)
        mstore.append_caption(eid, SPEAKER_ONLY, "Walk In", "I can repro it on staging too.", target=db)

        res = server._route_meeting_transcript(eid, db)
        check("route returns ok+initiative", res.get("ok") and res.get("routed") == "initiative", res)
        check("route reports the initiative was applied", res.get("applied") is True, res)

        # --- the dated Pages page ---
        ev = mstore.get_event_raw(eid, target=db)
        date_str = ev.get("starts_at")[:10]
        pages_rows = find_page_under_transcript(f"Standup — {date_str}")
        check("a transcript page 'Standup — <date>' exists", len(pages_rows) == 1, pages_rows)
        page_raw = pages_rows[0] if pages_rows else {}
        pid = page_raw.get("id")
        check("page is RESTRICTED visibility", page_raw.get("visibility") == "restricted", page_raw.get("visibility"))
        aud = [str(x) for x in (page_raw.get("audience") or [])]
        check("page audience = organizer + 2 guests + walk-in speaker (union)",
              set(aud) == {ORG["id"], G1["user_id"], G2["user_id"], SPEAKER_ONLY}, aud)

        # folder structure: Transcript / <date> / page
        date_folder_id = page_raw.get("parent_id")
        df = pstore._arcade("SELECT FROM pages WHERE id=:i LIMIT 1", {"i": date_folder_id}, db)
        check("page sits in a date folder named <date>", df and df[0].get("title") == date_str, df)
        tf = pstore._arcade("SELECT FROM pages WHERE id=:i LIMIT 1", {"i": df[0].get("parent_id")}, db) if df else []
        check("date folder sits under the pinned Transcript folder",
              tf and tf[0].get("kind") == "transcript", tf)

        # page blocks: initiative_view embed + summary + transcript
        as_user(ORG["id"])
        full = pages_store.get_page(pid, target=db)
        btypes = [b.get("type") for b in (full.get("blocks") or [])]
        check("page embeds a live initiative_view block", "initiative_view" in btypes, btypes)
        check("initiative_view points at the linked initiative",
              any(b.get("type") == "initiative_view" and b.get("ref_id") == iid for b in full.get("blocks") or []))
        check("page includes a Transcript heading + speaker-labelled lines",
              any(b.get("type") == "heading_3" and b.get("text") == "Transcript" for b in full.get("blocks") or [])
              and any("Greg Guest:" in (b.get("text") or "") for b in full.get("blocks") or []), btypes)

        # --- the restricted initiative file ---
        files = initiatives.files.list_files(iid, target=db)
        tfile = next((f for f in files if f.get("kind") == "transcript"), None)
        check("a transcript FILE is attached to the initiative", tfile is not None, files)
        check("transcript file is RESTRICTED to the attendees",
              tfile and tfile.get("visibility") == "restricted"
              and set(str(x) for x in tfile.get("audience") or []) == set(aud), tfile)
        check("transcript file marked applied=updated", (tfile or {}).get("applied", {}).get("updated") is True, tfile)

        # --- the initiative was UPDATED (visible workspace-wide) ---
        it_after = initiatives.get_initiative(iid, target=db, detail=True)
        check("initiative confidence rose 50 → 65 (delta 15)", it_after.get("confidence_pct") == 65, it_after.get("confidence_pct"))
        check("initiative problem_statement refined",
              "v2.2.1" in (it_after.get("problem_statement") or {}).get("what", ""), it_after.get("problem_statement"))
        ins_raw = initiatives.store._arcade("SELECT file_insights FROM initiatives WHERE id=:i LIMIT 1", {"i": iid}, db)
        check("initiative recorded a meeting insight",
              ins_raw and len(ins_raw[0].get("file_insights") or []) >= 1, ins_raw)

        # --- the RESTRICTED activity event ---
        as_user(G1["user_id"])
        feed_attendee = activity_mod.recent(limit=50, target=db)
        has_attendee = any(e.get("action") == "initiative.meeting_transcript" for e in feed_attendee["events"])
        check("attendee SEES the meeting-transcript activity", has_attendee, [e.get("action") for e in feed_attendee["events"]])
        as_user(STRANGER)
        feed_stranger = activity_mod.recent(limit=50, target=db)
        has_stranger = any(e.get("action") == "initiative.meeting_transcript" for e in feed_stranger["events"])
        check("NON-attendee does NOT see the meeting-transcript activity", not has_stranger, feed_stranger["events"])
        # counts/total must NOT leak the existence of the restricted event to a non-attendee
        check("attendee counts include the restricted event", feed_attendee["counts"].get("initiative", 0) >= 1
              and feed_attendee["total"] >= 1, (feed_attendee["counts"], feed_attendee["total"]))
        check("NON-attendee counts do NOT leak the restricted event",
              feed_stranger["counts"].get("initiative", 0) == 0 and feed_stranger["total"] == 0,
              (feed_stranger["counts"], feed_stranger["total"]))

        # --- per-user PAGE + FILE visibility ---
        as_user(STRANGER)
        check("NON-attendee canNOT open the transcript page", pages_store.get_page(pid, target=db) is None)
        check("NON-attendee canNOT see the transcript file",
              not server._file_visible(tfile))
        as_user(G2["user_id"])
        check("attendee CAN open the transcript page", pages_store.get_page(pid, target=db) is not None)
        check("attendee CAN see the transcript file", server._file_visible(tfile))
        as_user(SPEAKER_ONLY)
        check("walk-in speaker CAN open the page (audience union)", pages_store.get_page(pid, target=db) is not None)

        # --- idempotency ---
        res2 = server._route_meeting_transcript(eid, db)
        check("2nd finalize is idempotent (routed=already)", res2.get("routed") == "already", res2)
        check("no duplicate transcript page", len(find_page_under_transcript(f"Standup — {date_str}")) == 1)
        check("no duplicate transcript file",
              len([f for f in initiatives.files.list_files(iid, target=db) if f.get("kind") == "transcript"]) == 1)

        # ============ CASE 2 — a 2nd meeting the SAME day shares ONE date folder ============
        print("\n[case 2] second meeting same day → same date folder, new page")
        eid2 = seed_meeting(iid="", starts="2026-06-21T14:00:00", guests=(G1,), recording=True, title="Design Review")
        mstore.append_caption(eid2, ORG["id"], ORG["name"], "Let's look at the new checkout flow.", target=db)
        res3 = server._route_meeting_transcript(eid2, db)
        check("non-initiative meeting routes to a page", res3.get("routed") == "page", res3)
        p2 = find_page_under_transcript("Design Review — 2026-06-21")
        check("second meeting page exists", len(p2) == 1, p2)
        check("both meetings share the SAME date folder",
              p2 and p2[0].get("parent_id") == date_folder_id, (p2[0].get("parent_id") if p2 else None, date_folder_id))
        check("non-initiative page is still restricted to its attendees",
              p2 and p2[0].get("visibility") == "restricted"
              and set(str(x) for x in p2[0].get("audience") or []) == {ORG["id"], G1["user_id"]}, p2)
        # only ONE date folder for the day
        allfolders = pstore._arcade(
            "SELECT FROM pages WHERE title='2026-06-21' AND is_folder=true", None, db)
        check("exactly ONE date folder for the day", len(allfolders) == 1, len(allfolders))

        # ============ CASE 3 — recording on but nobody spoke → nothing filed ============
        print("\n[case 3] empty transcript (recording on, no speech) → nothing filed")
        eid3 = seed_meeting(iid="", starts="2026-06-22T09:00:00", guests=(G1,), recording=True, title="Silent Sync")
        res4 = server._route_meeting_transcript(eid3, db)
        check("empty meeting routes to 'empty'", res4.get("routed") == "empty", res4)
        check("no page created for an empty meeting", len(find_page_under_transcript("Silent Sync")) == 0)
        ev3 = mstore.get_event_raw(eid3, target=db)
        check("empty meeting leaves no transcript_ref (re-tries later)",
              not (ev3.get("transcript_ref") or {}).get("target_id"), ev3.get("transcript_ref"))

        # ============ CASE 4 — ORGANIZER must start before attendees can join ============
        print("\n[case 4] attendees can only join AFTER the organizer starts the meeting")
        import meetings.livekit as lk
        lk.is_configured = lambda: True
        lk.access_token = lambda *a, **k: "faketoken"
        lk.public_url = lambda: "wss://fake.livekit"
        lk.delete_room = lambda *a, **k: True

        eid4 = seed_meeting(iid="", starts="2026-06-21T11:00:00", guests=(G1, G2), recording=False, title="Gated Standup")
        mstore._arcade("UPDATE calendar_events SET meeting_state='scheduled' WHERE id=:i", {"i": eid4}, db, kind="command")

        as_user(G1["user_id"])                       # attendee tries to join BEFORE the organizer
        r_early = server.meeting_join_ep(eid4)
        check("attendee join BEFORE organizer → refused, waiting", r_early.get("ok") is False and r_early.get("waiting") is True, r_early)
        check("meeting is still NOT live after a blocked attendee join",
              (mstore.get_event_raw(eid4, target=db).get("meeting_state")) != "live")

        as_user(ORG["id"])                            # organizer starts it
        r_org = server.meeting_join_ep(eid4)
        check("organizer join → ok (starts the meeting)", r_org.get("ok") is True, r_org)
        check("meeting flips to live once the organizer joins",
              mstore.get_event_raw(eid4, target=db).get("meeting_state") == "live")

        as_user(G2["user_id"])                        # attendee joins AFTER it's live
        r_late = server.meeting_join_ep(eid4)
        check("attendee join AFTER organizer started → ok", r_late.get("ok") is True, r_late)

        # an OPEN ad-hoc meeting (no organizer, no member guests) — anyone may start it
        eid5 = f"ev_{uuid.uuid4().hex[:10]}"
        mstore._arcade("INSERT INTO calendar_events CONTENT :doc", {"doc": {
            "id": eid5, "title": "Open Sync", "starts_at": "2026-06-21T12:00:00", "ends_at": "2026-06-21T12:30:00",
            "is_meeting": True, "organizer": {}, "guests": [], "meeting_state": "scheduled",
            "created_at": mstore._now(), "updated_at": mstore._now()}}, db, kind="command")
        as_user(SPEAKER_ONLY)
        r_open = server.meeting_join_ep(eid5)
        check("open meeting (no organizer) → anyone may start it", r_open.get("ok") is True, r_open)
        check("open meeting flips to live on first join",
              mstore.get_event_raw(eid5, target=db).get("meeting_state") == "live")

        # ============ CASE 5 — lifecycle: expire never-started + overtime nudge live meetings ============
        print("\n[case 5] meeting lifecycle: auto-close un-started + 'time's up' nudge for live overtime")
        from datetime import datetime as _dt, timezone as _tz, timedelta as _td
        now = _dt.now(_tz.utc)
        def iso(delta): return (now + delta).strftime("%Y-%m-%dT%H:%M:%S")
        def seed_lc(tag, starts, ends, state="scheduled", recurrence="none", overtime_notified=False):
            ev_id = f"ev_lc_{tag}_{uuid.uuid4().hex[:6]}"
            mstore._arcade("INSERT INTO calendar_events CONTENT :doc", {"doc": {
                "id": ev_id, "title": f"LC {tag}", "starts_at": starts, "ends_at": ends, "all_day": False,
                "is_meeting": True, "organizer": ORG, "guests": [G1], "meeting_state": state,
                "recurrence": recurrence, "overtime_notified": overtime_notified,
                "created_at": mstore._now(), "updated_at": mstore._now()}}, db, kind="command")
            return ev_id

        e_expire   = seed_lc("expire",   iso(_td(hours=-2)), iso(_td(hours=-1)))                       # scheduled, ended 1h ago
        e_future   = seed_lc("future",   iso(_td(days=2)),   iso(_td(days=2, minutes=30)))            # scheduled, future
        e_recur    = seed_lc("recur",    iso(_td(hours=-2)), iso(_td(hours=-1)), recurrence="weekly")  # recurring → never auto-close
        e_liveover = seed_lc("liveover", iso(_td(hours=-2)), iso(_td(hours=-1)), state="live")         # live, past its end
        e_liveok   = seed_lc("liveok",   iso(_td(minutes=-5)), iso(_td(hours=2)), state="live")        # live, ends later

        lc = mstore.due_meeting_lifecycle(db)
        over_ids = [d["event"]["id"] for d in lc["overtime"]]
        check("never-started PAST meeting is flagged to EXPIRE", e_expire in lc["expire"], lc["expire"])
        check("FUTURE scheduled meeting is NOT expired", e_future not in lc["expire"])
        check("RECURRING meeting is NOT auto-closed", e_recur not in lc["expire"] and e_recur not in over_ids)
        check("LIVE meeting past its end is flagged for OVERTIME nudge", e_liveover in over_ids, over_ids)
        check("LIVE meeting ending later is NOT in overtime", e_liveok not in over_ids)

        mstore.mark_expired(e_expire, target=db)
        ev_ex = mstore.get_event_raw(e_expire, target=db)
        check("expired meeting → ended + reason not_started",
              ev_ex.get("meeting_state") == "ended" and ev_ex.get("ended_reason") == "not_started", ev_ex)
        mstore.mark_overtime_notified(e_liveover, target=db)
        lc2 = mstore.due_meeting_lifecycle(db)
        check("expired meeting is no longer rescanned", e_expire not in lc2["expire"])
        check("overtime nudge fires only ONCE", e_liveover not in [d["event"]["id"] for d in lc2["overtime"]])

    finally:
        try:
            _server_cmd(f"drop database {db}")
            print(f"\n(scratch DB {db} dropped)")
        except Exception as e:
            print("cleanup failed:", e)

    print(f"\n=== RESULT: {PASS} passed, {FAIL} failed ===")
    sys.exit(1 if FAIL else 0)


if __name__ == "__main__":
    main()
