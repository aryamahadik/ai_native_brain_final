"""Vernais meeting transcription agent — a LiveKit Agent that auto-joins each meeting room, transcribes
speech in real time (speaker-labelled), and on meeting end POSTs the transcript to the Vernais backend,
which routes it to the linked initiative (private to attendees) or to Pages › Transcripts.

This is a SEPARATE deployable from the main app — it runs as a LiveKit Cloud agent (or your own worker).
Deploy it with the LiveKit CLI (see README.md). It needs:
  LIVEKIT_URL / LIVEKIT_API_KEY / LIVEKIT_API_SECRET   — same project as the app
  DEEPGRAM_API_KEY (or another STT plugin's key)        — the speech-to-text provider
  ATMOS_BACKEND_URL   (e.g. https://your-app.com)       — where to POST the transcript
  MEETING_AGENT_TOKEN  (== the app's MEETING_AGENT_TOKEN) — shared secret for the ingest endpoint

The room name carries the workspace DB (mtg_<db>__<eid>), so the backend routes the transcript to the
right per-workspace event with NO extra lookup.

NOTE: the STT plugin import below (deepgram) is the default; swap it for openai/assemblyai/etc. by
changing the one `stt=` line and the requirement. Pin versions in requirements.txt before deploying.
"""
import os
import asyncio
import datetime

import httpx
from livekit import agents, rtc
from livekit.agents import AgentSession
from livekit.plugins import deepgram   # swap for: openai, assemblyai, … (see requirements.txt)

ATMOS_BACKEND_URL = (os.environ.get("ATMOS_BACKEND_URL") or "").rstrip("/")
MEETING_AGENT_TOKEN = os.environ.get("MEETING_AGENT_TOKEN", "")


async def _post_transcript(room_name, title, segments):
    """Ship the collected transcript to the Vernais ingest endpoint (idempotent server-side)."""
    if not (ATMOS_BACKEND_URL and MEETING_AGENT_TOKEN and segments):
        print("[agent] transcript POST skipped (missing config or empty transcript)")
        return
    body = {"room": room_name, "title": title or "Meeting",
            "segments": [{"speaker": s[0], "text": s[1]} for s in segments]}
    try:
        async with httpx.AsyncClient(timeout=20) as c:
            r = await c.post(f"{ATMOS_BACKEND_URL}/api/meetings/transcript", json=body,
                             headers={"X-Agent-Token": MEETING_AGENT_TOKEN})
            print("[agent] transcript POST →", r.status_code, r.text[:200])
    except Exception as e:
        print("[agent] transcript POST failed:", e)


async def entrypoint(ctx: agents.JobContext):
    """Dispatched into each meeting room. Transcribes every participant and posts on shutdown."""
    await ctx.connect()
    room = ctx.room
    print(f"[agent] joined room {room.name}")

    segments = []          # [(speaker_name, text)] in order
    title = room.name

    # one STT session that surfaces final transcripts per speaking participant
    session = AgentSession(stt=deepgram.STT(model="nova-2", language="en"))

    @session.on("user_input_transcribed")
    def _on_transcript(ev):
        # final (not interim) utterances become transcript lines, labelled by the speaker
        try:
            if getattr(ev, "is_final", True) and getattr(ev, "transcript", "").strip():
                speaker = getattr(ev, "speaker_id", None) or getattr(ev, "participant_identity", None) or "Speaker"
                segments.append((str(speaker), ev.transcript.strip()))
        except Exception as e:
            print("[agent] transcript handler error:", e)

    async def _flush():
        await _post_transcript(room.name, title, segments)

    ctx.add_shutdown_callback(_flush)
    await session.start(room=room)

    # idle until the room ends (LiveKit dispatches one job per room; shutdown fires _flush)
    stop = asyncio.Event()
    room.on("disconnected", lambda *_: stop.set())
    await stop.wait()


if __name__ == "__main__":
    agents.cli.run_app(agents.WorkerOptions(entrypoint_fnc=entrypoint))
