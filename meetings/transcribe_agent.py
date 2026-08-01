"""LiveKit transcription agent — server-side, browser-independent speech-to-text via Deepgram (cloud).

A long-lived LiveKit Agents worker (targets livekit-agents 1.6.x). It opens an OUTBOUND WebSocket to the
self-hosted LiveKit server (LIVEKIT_URL, same key/secret as the backend), AUTO-joins every meeting room
(automatic dispatch — agent_name is intentionally UNSET), subscribes to each participant's audio, and
transcribes it with DEEPGRAM (Nova-3, cloud). The box only STREAMS audio to Deepgram — it does no STT
itself — so this uses ~zero local compute and scales cleanly to many concurrent meetings. Each finalized
utterance is POSTed to the backend's agent-caption endpoint, which appends it to the meeting transcript
buffer → the finalize → Pages flow.

Run:
    python -m meetings.transcribe_agent start            # production (systemd)
    python -m meetings.transcribe_agent dev              # hot-reload dev

Env:
    LIVEKIT_URL / LIVEKIT_API_KEY / LIVEKIT_API_SECRET  — same as the backend (worker self-authenticates)
    TRANSCRIBE_BACKEND    — backend base URL for the caption POST (default http://127.0.0.1:8000)
    MEETING_AGENT_TOKEN   — shared secret; authenticates the agent → backend caption POST
    DEEPGRAM_API_KEY      — REQUIRED. Free key + $200 credit at https://console.deepgram.com
    DEEPGRAM_MODEL        — Deepgram model (default 'nova-3'; 'nova-2' = broader language coverage)
    DEEPGRAM_LANG         — language (default 'multi' = auto code-switching, e.g. Hindi+English; 'hi'/'en' pins one)
"""
import asyncio
import logging
import os

import httpx

from livekit import rtc
from livekit.agents import AutoSubscribe, JobContext, WorkerOptions, cli, stt
from livekit.plugins import deepgram

log = logging.getLogger("atmos.transcribe")

# Load the repo .env (LIVEKIT_*, MEETING_AGENT_TOKEN, DEEPGRAM_*) — systemd runs us with the repo as CWD.
# Never overrides an already-set env var, so systemd's Environment=LIVEKIT_URL=ws://127.0.0.1:7880 wins.
try:
    from dotenv import load_dotenv
    load_dotenv()
except Exception:
    pass

BACKEND = os.environ.get("TRANSCRIBE_BACKEND", "http://127.0.0.1:8000").rstrip("/")
AGENT_TOKEN = os.environ.get("MEETING_AGENT_TOKEN", "")
DEEPGRAM_API_KEY = os.environ.get("DEEPGRAM_API_KEY", "").strip()
DEEPGRAM_MODEL = os.environ.get("DEEPGRAM_MODEL", "nova-3").strip() or "nova-3"
DEEPGRAM_LANG = os.environ.get("DEEPGRAM_LANG", "multi").strip() or "multi"


# ── the room name mtg_<workspaceDB>__<eid> carries both the workspace + the meeting (see server._meeting_room) ──
def _parse_room(name: str):
    if not name or not name.startswith("mtg_"):
        return None, None
    rest = name[len("mtg_"):]
    if "__" not in rest:
        return None, None
    db, eid = rest.split("__", 1)
    return db or None, eid or None


def prewarm(proc):
    # Deepgram is a cloud STT — there is nothing heavy to load in process init.
    pass


def _make_stt():
    """The Deepgram cloud STT engine (streaming, most accurate, ~zero local compute)."""
    log.info("STT engine: Deepgram %s (lang=%s, cloud)", DEEPGRAM_MODEL, DEEPGRAM_LANG)
    # smart_format = punctuation/capitalisation/numbers; interim_results streams partials → finals.
    return deepgram.STT(model=DEEPGRAM_MODEL, language=DEEPGRAM_LANG,
                        api_key=DEEPGRAM_API_KEY, smart_format=True, interim_results=True)


async def _post_caption(client: httpx.AsyncClient, eid, db, identity, speaker, text):
    if not text:
        return
    try:
        r = await client.post(
            f"{BACKEND}/api/meetings/agent-caption",
            headers={"X-Meeting-Agent-Token": AGENT_TOKEN},
            json={"eid": eid, "db": db or "", "identity": identity or "", "speaker": speaker or "Speaker", "text": text},
            timeout=10,
        )
        body = {}
        try:
            body = r.json()
        except Exception:
            pass
        if r.status_code != 200 or body.get("ok") is False:
            log.warning("caption POST → %s %s", r.status_code, (r.text or "")[:200])
    except Exception as e:
        log.warning("caption POST failed: %s", e)


async def entrypoint(ctx: JobContext):
    # CONNECT FIRST — ctx.room.name is only populated AFTER connecting. Reading it before returned "" and
    # the agent left every meeting immediately (the empty-transcript bug).
    await ctx.connect(auto_subscribe=AutoSubscribe.AUDIO_ONLY)
    room_name = ctx.room.name or ""
    db, eid = _parse_room(room_name)
    if not eid:
        log.info("not a meeting room: %r — leaving", room_name)
        return
    log.info("JOINED meeting eid=%s db=%s room=%s", eid, db, room_name)

    if not DEEPGRAM_API_KEY:
        log.error("DEEPGRAM_API_KEY is not set — cannot transcribe. Add it to .env and restart atmos-transcribe.")
        return

    stt_impl = _make_stt()
    client = httpx.AsyncClient()

    async def transcribe_track(participant, track):
        speaker = getattr(participant, "name", None) or participant.identity or "Speaker"
        log.info("transcribing audio from %s (%s)", speaker, participant.identity)
        audio_stream = rtc.AudioStream(track)     # Deepgram handles the audio format/resampling itself
        stt_stream = stt_impl.stream()

        async def _consume():
            async for ev in stt_stream:
                if ev.type == stt.SpeechEventType.FINAL_TRANSCRIPT and ev.alternatives:
                    text = (ev.alternatives[0].text or "").strip()
                    if text:
                        log.info("[%s] %s", speaker, text)
                        await _post_caption(client, eid, db, participant.identity, speaker, text)

        consumer = asyncio.create_task(_consume())
        try:
            async for ev in audio_stream:
                try:
                    stt_stream.push_frame(ev.frame)
                except RuntimeError:
                    break   # STT stream closed (participant left / prior error) — stop feeding it
        finally:
            try:
                stt_stream.end_input()
            except RuntimeError:
                pass
            await consumer

    def _is_microphone(pub):
        """Only a person's MICROPHONE gets transcribed.

        A screen share can now publish its own audio track, and that track is `kind == AUDIO` just
        like a microphone — so a kind-only filter would feed the soundtrack of whatever is being
        shared into speech recognition and write it into the meeting transcript ATTRIBUTED TO THE
        PRESENTER. Someone playing a product demo would have its narration recorded as their own
        words. Filter on the publication's SOURCE instead.

        Fails OPEN on an SDK that does not expose `source` (an older livekit-rtc), because losing
        real transcription is worse than the risk it guards, and before screen audio existed that
        was exactly the previous behaviour."""
        src = getattr(pub, "source", None)
        if src is None:
            return True
        mic = getattr(rtc.TrackSource, "SOURCE_MICROPHONE", None)
        return mic is None or src == mic

    def _maybe_track(participant, track, pub):
        if getattr(track, "kind", None) != rtc.TrackKind.KIND_AUDIO:
            return
        if not _is_microphone(pub):
            log.info("skipping non-microphone audio (%s) from %s", getattr(pub, "source", "?"),
                     getattr(participant, "identity", "?"))
            return
        asyncio.create_task(transcribe_track(participant, track))

    ctx.room.on("track_subscribed", lambda track, pub, participant: _maybe_track(participant, track, pub))

    # also handle audio tracks that were already subscribed during connect (before the handler attached)
    try:
        for p in ctx.room.remote_participants.values():
            for pub in p.track_publications.values():
                tr = getattr(pub, "track", None)
                if tr is not None:
                    _maybe_track(p, tr, pub)
    except Exception as e:
        log.warning("existing-track scan failed: %s", e)

    log.info("agent ready — waiting for audio…")


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    # agent_name INTENTIONALLY UNSET → automatic dispatch: the worker auto-joins every new meeting room.
    cli.run_app(WorkerOptions(
        entrypoint_fnc=entrypoint,
        prewarm_fnc=prewarm,
        num_idle_processes=int(os.environ.get("AGENT_IDLE_PROCS", "1")),
    ))
