"""Self-hosted LiveKit transcription agent — server-side, browser-independent, FREE speech-to-text.

A long-lived LiveKit Agents worker (targets livekit-agents 1.6.x). It opens an OUTBOUND WebSocket to the
self-hosted LiveKit server (LIVEKIT_URL, same key/secret as the backend), AUTO-joins every meeting room
(automatic dispatch — agent_name is intentionally UNSET), subscribes to each participant's audio, and
transcribes it with a SELF-HOSTED faster-whisper model (CTranslate2, int8 on CPU — no per-minute cost,
unlimited). Each finalized utterance is POSTed to the backend's agent-caption endpoint, which appends it
to the SAME transcript buffer the browser Web-Speech captions use → the existing finalize → Pages flow.

Whisper is NOT a streaming model, so we wrap it in stt.StreamAdapter(vad=silero) — Silero VAD segments
speech into utterances and calls the model once per utterance (low latency, no wasted compute on silence).

Run:
    python -m meetings.transcribe_agent download-files   # pre-download the model at deploy time
    python -m meetings.transcribe_agent start            # production (systemd)
    python -m meetings.transcribe_agent dev               # hot-reload dev

Env:
    LIVEKIT_URL / LIVEKIT_API_KEY / LIVEKIT_API_SECRET  — same as the backend (worker self-authenticates)
    TRANSCRIBE_BACKEND    — backend base URL for the caption POST (default http://127.0.0.1:8000)
    MEETING_AGENT_TOKEN   — shared secret; authenticates the agent → backend caption POST
    WHISPER_MODEL         — faster-whisper model id (default 'distil-large-v3'; 'small.en' for lower-spec)
    WHISPER_COMPUTE       — CTranslate2 compute type (default 'int8'; 'int8_float32' = a touch more accuracy)
    WHISPER_THREADS       — CPU threads (default 8; benchmark 4 vs 8 on the real VPS)
    WHISPER_LANG          — language (default 'en'; distil-large-v3 is ENGLISH-ONLY — use 'medium' for multilingual)
    WHISPER_DOWNLOAD_ROOT — persistent model cache (default ~/.cache/huggingface)
"""
import asyncio
import json
import logging
import os

import httpx
import numpy as np

from livekit import rtc
from livekit.agents import (
    AutoSubscribe, JobContext, WorkerOptions, cli, stt,
    APIConnectOptions, APIConnectionError,
)
from livekit.agents.utils import AudioBuffer
from livekit.plugins import silero

log = logging.getLogger("atmos.transcribe")

# Load the repo .env (LIVEKIT_*, MEETING_AGENT_TOKEN, WHISPER_*) — systemd runs us with the repo as CWD.
# Never overrides an already-set env var, so systemd's Environment=LIVEKIT_URL=ws://127.0.0.1:7880 wins.
try:
    from dotenv import load_dotenv
    load_dotenv()
except Exception:
    pass

BACKEND = os.environ.get("TRANSCRIBE_BACKEND", "http://127.0.0.1:8000").rstrip("/")
AGENT_TOKEN = os.environ.get("MEETING_AGENT_TOKEN", "")
WHISPER_MODEL = os.environ.get("WHISPER_MODEL", "distil-large-v3")
WHISPER_COMPUTE = os.environ.get("WHISPER_COMPUTE", "int8")
WHISPER_THREADS = int(os.environ.get("WHISPER_THREADS", "8"))
WHISPER_LANG = os.environ.get("WHISPER_LANG", "en").strip() or None
WHISPER_DOWNLOAD_ROOT = os.environ.get("WHISPER_DOWNLOAD_ROOT") or None
# ACCURACY knob: beam search width. 1 = greedy (fastest, least accurate); 5 = the accuracy standard.
# We default to 5 — a meeting transcript is finalized at the end, so a little extra per-utterance
# compute is worth the fidelity. Lower to 1-2 on a very weak box if it can't keep up.
WHISPER_BEAM = max(1, int(os.environ.get("WHISPER_BEAM", "5")))

# Cloud STT (Deepgram) — most accurate + near-ZERO local compute + scales to many concurrent meetings
# (the box only streams audio; Deepgram's cloud does the STT). Used whenever DEEPGRAM_API_KEY is set;
# otherwise falls back to self-hosted whisper. nova-3 = newest/most accurate; language 'multi' auto-handles
# code-switching (Hindi+English in one meeting) — set 'hi'/'en' to pin a single language.
DEEPGRAM_API_KEY = os.environ.get("DEEPGRAM_API_KEY", "").strip()
DEEPGRAM_MODEL = os.environ.get("DEEPGRAM_MODEL", "nova-3").strip() or "nova-3"
DEEPGRAM_LANG = os.environ.get("DEEPGRAM_LANG", "multi").strip() or "multi"
USE_DEEPGRAM = bool(DEEPGRAM_API_KEY)


# ── the room name mtg_<workspaceDB>__<eid> carries both the workspace + the meeting (see server._meeting_room) ──
def _parse_room(name: str):
    if not name or not name.startswith("mtg_"):
        return None, None
    rest = name[len("mtg_"):]
    if "__" not in rest:
        return None, None
    db, eid = rest.split("__", 1)
    return db or None, eid or None


# ── audio → 16 kHz mono float32 (faster-whisper's input), version-proof ──────────────────────────
def _frame_to_16k_mono(frame):
    """An AudioFrame's samples as 16 kHz mono float32 in [-1, 1]. Done in numpy — newer livekit-rtc
    REMOVED AudioFrame.remix_and_resample(), and this needs no resampler API, so it works across rtc
    versions. Downmixes multi-channel and linearly resamples to 16 kHz only if the frame isn't already
    there (the AudioStream is configured to 16 kHz mono, so this is usually a no-op read)."""
    data = np.frombuffer(frame.data, dtype=np.int16).astype(np.float32) / 32768.0
    ch = int(getattr(frame, "num_channels", 1) or 1)
    if ch > 1 and data.size >= ch:
        data = data.reshape(-1, ch).mean(axis=1)                      # downmix → mono
    sr = int(getattr(frame, "sample_rate", 16000) or 16000)
    if sr != 16000 and data.size:
        n_out = int(round(data.size * 16000 / sr))
        if n_out > 0:
            data = np.interp(np.linspace(0, data.size, n_out, endpoint=False),
                             np.arange(data.size), data).astype(np.float32)   # linear resample → 16 kHz
    return np.ascontiguousarray(data, dtype=np.float32)


# ── custom STT wrapping self-hosted faster-whisper (non-streaming; StreamAdapter+VAD segments it) ──
class WhisperSTT(stt.STT):
    def __init__(self):
        super().__init__(capabilities=stt.STTCapabilities(streaming=False, interim_results=False))
        # LAZY: do NOT load the ~1.5GB model here. __init__ runs inside the worker's process-INIT path,
        # which livekit-agents wraps in a SHORT timeout (initialize_process_timeout is not honored by all
        # versions). On CPU the load overran that timeout → livekit killed + respawned the process → the
        # endless "loading faster-whisper" storm (multiple 1.5GB loads at once → CPU/mem contention →
        # slower loads → more timeouts). Loading it on the first utterance keeps init instant.
        self._model = None
        self._load_lock = asyncio.Lock()

    async def _ensure_model(self):
        if self._model is not None:
            return self._model
        async with self._load_lock:
            if self._model is None:
                from faster_whisper import WhisperModel
                log.info("loading faster-whisper %s (%s, %d threads) — first utterance…",
                         WHISPER_MODEL, WHISPER_COMPUTE, WHISPER_THREADS)
                self._model = await asyncio.to_thread(
                    lambda: WhisperModel(WHISPER_MODEL, device="cpu", compute_type=WHISPER_COMPUTE,
                                         cpu_threads=WHISPER_THREADS, num_workers=1,
                                         download_root=WHISPER_DOWNLOAD_ROOT))
                log.info("faster-whisper ready")
        return self._model

    async def _recognize_impl(self, buffer: AudioBuffer, *, language, conn_options: APIConnectOptions) -> stt.SpeechEvent:
        try:
            model = await self._ensure_model()
            # merge the VAD-segmented frames → 16 kHz mono float32 (via _frame_to_16k_mono — version-proof,
            # replaces the removed AudioFrame.remix_and_resample()).
            audio = _frame_to_16k_mono(rtc.combine_audio_frames(buffer))
            lang = language or WHISPER_LANG

            def _run():
                # transcribe() returns a LAZY generator; iterating it does the real work — so run the
                # transcription AND the iteration inside the thread, never on the event loop.
                segs, _info = model.transcribe(audio, language=lang, beam_size=WHISPER_BEAM,
                                               temperature=0, condition_on_previous_text=False)
                return " ".join(s.text.strip() for s in segs).strip()

            text = await asyncio.to_thread(_run)
            return stt.SpeechEvent(
                type=stt.SpeechEventType.FINAL_TRANSCRIPT,
                alternatives=[stt.SpeechData(text=text, language=lang or "")],
            )
        except Exception as e:
            log.warning("transcribe failed: %s", e)
            raise APIConnectionError() from e


def prewarm(proc):
    # Process init must be FAST (short timeout) → load ONLY the small Silero VAD here (~2s). The heavy
    # whisper model loads lazily on the first utterance (WhisperSTT._ensure_model) — never in init.
    # When Deepgram is the engine we DON'T create the whisper fallback at all (saves the ~1.5GB model).
    proc.userdata["vad"] = silero.VAD.load()
    proc.userdata["stt"] = None if USE_DEEPGRAM else WhisperSTT()


def _make_stt(proc):
    """Return the per-meeting STT engine. Deepgram (cloud, streaming, most accurate, ~zero local compute)
    when a key is set; otherwise self-hosted faster-whisper wrapped in a VAD StreamAdapter (free)."""
    if USE_DEEPGRAM:
        try:
            from livekit.plugins import deepgram
            log.info("STT engine: Deepgram %s (lang=%s, cloud)", DEEPGRAM_MODEL, DEEPGRAM_LANG)
            # smart_format = punctuation/capitalisation/numbers; interim_results streams partials→finals.
            return deepgram.STT(model=DEEPGRAM_MODEL, language=DEEPGRAM_LANG,
                                api_key=DEEPGRAM_API_KEY, smart_format=True, interim_results=True)
        except Exception as e:                                    # noqa: BLE001
            log.warning("Deepgram unavailable (%s) — falling back to self-hosted whisper", e)
    log.info("STT engine: self-hosted faster-whisper %s (beam=%d, CPU)", WHISPER_MODEL, WHISPER_BEAM)
    whisper = proc.userdata.get("stt") or WhisperSTT()
    return stt.StreamAdapter(stt=whisper, vad=proc.userdata["vad"])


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

    stt_impl = _make_stt(ctx.proc)   # Deepgram (cloud, most accurate) if keyed, else faster-whisper (free)
    client = httpx.AsyncClient()

    async def transcribe_track(participant, track):
        speaker = getattr(participant, "name", None) or participant.identity or "Speaker"
        log.info("transcribing audio from %s (%s)", speaker, participant.identity)
        # Ask LiveKit for 16 kHz mono at the source (what the VAD + whisper want). Guard the ctor —
        # older livekit-rtc AudioStream signatures don't accept these kwargs.
        try:
            audio_stream = rtc.AudioStream(track, sample_rate=16000, num_channels=1)
        except TypeError:
            audio_stream = rtc.AudioStream(track)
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

    def _maybe_track(participant, track):
        if getattr(track, "kind", None) == rtc.TrackKind.KIND_AUDIO:
            asyncio.create_task(transcribe_track(participant, track))

    ctx.room.on("track_subscribed", lambda track, pub, participant: _maybe_track(participant, track))

    # also handle audio tracks that were already subscribed during connect (before the handler attached)
    try:
        for p in ctx.room.remote_participants.values():
            for pub in p.track_publications.values():
                tr = getattr(pub, "track", None)
                if tr is not None:
                    _maybe_track(p, tr)
    except Exception as e:
        log.warning("existing-track scan failed: %s", e)

    log.info("agent ready — waiting for audio…")


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    # agent_name INTENTIONALLY UNSET → automatic dispatch: the worker auto-joins every new meeting room.
    _kw = dict(
        entrypoint_fnc=entrypoint, prewarm_fnc=prewarm,
        # ONE warm subprocess. Each prewarmed subprocess loads the ~1.5GB whisper model; the default
        # (several) makes them load CONCURRENTLY on CPU → memory/CPU contention → the loads time out and
        # respawn → the endless "loading faster-whisper" loop. One process, one load.
        num_idle_processes=int(os.environ.get("WHISPER_IDLE_PROCS", "1")),
    )
    try:
        # generous init timeout so the model LOAD isn't killed mid-load (the other half of the loop)
        wo = WorkerOptions(**_kw, initialize_process_timeout=float(os.environ.get("WHISPER_INIT_TIMEOUT", "300")))
    except TypeError:
        wo = WorkerOptions(**_kw)   # older livekit-agents may not accept initialize_process_timeout
    cli.run_app(wo)
