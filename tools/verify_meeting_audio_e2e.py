#!/usr/bin/env python3
"""
GATE (OPT-IN): remote meeting audio is audible THROUGH A REAL SFU, between TWO REAL BROWSERS.

    python3 tools/verify_meeting_audio_e2e.py                 # needs a reachable LiveKit SFU
    python3 tools/verify_meeting_audio_e2e.py --mutate        # prove the checks can go red

WHY THIS EXISTS -- it closes a limitation that was written down and then bit us.
`tools/verify_meeting_audio.py` measures the shipped functions against an RTCPeerConnection
LOOPBACK in one page. That is the right instrument for the orphaned-stream bug and it caught it.
But its own report said, plainly:

    "No end-to-end run against a real LiveKit SFU or two real browsers. The reproduction uses the
     same primitive LiveKit does and the shipped function, but it is not the product end to end."

A fix shipped on that evidence and the user still could not hear anyone. So this gate does the run
that was missing: participant A publishes a microphone into a REAL room on a REAL SFU, participant
B is a SEPARATE BROWSER CONTEXT that subscribes through the real `livekit-client`, and we measure
the audio energy reaching the <audio> element B actually hears. A number, not an impression.

⚠️ NOT IN `run_all_gates`. It needs a reachable SFU and ~30s of network; the suite must stay
hermetic. Point it at one with LIVEKIT_URL / LIVEKIT_API_KEY / LIVEKIT_API_SECRET. A local one is
one command:

    docker run --rm -d --name atmos-lk-e2e -p 7880:7880 -p 7881:7881 -p 7882:7882/udp \
        livekit/livekit-server:latest --dev --bind 0.0.0.0
    LIVEKIT_URL=ws://127.0.0.1:7880 LIVEKIT_API_KEY=devkey LIVEKIT_API_SECRET=secret \
        python3 tools/verify_meeting_audio_e2e.py
    docker rm -f atmos-lk-e2e

⚠️ NO REACHABLE SFU => EXIT 2 (INCONCLUSIVE), never 0. A gate that cannot reach the thing it
measures has not passed, and reporting "0 failed" there is how a green suite hides a dead check.

⚠️ The functions under test are LIFTED FROM THE REAL FILE at run time (brace-matched), never
re-implemented -- a re-implementation only ever proves the re-implementation correct.
"""
from __future__ import annotations

import argparse
import asyncio
import http.server
import re
import socket
import socketserver
import sys
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
SRC = ROOT / "frontend" / "components" / "calendar" / "MeetingRoom.js"
LK_UMD = ROOT / "frontend" / "node_modules" / "livekit-client" / "dist" / "livekit-client.umd.js"

# Measured on this stack against a real SFU with Chrome's fake device (a pulsed tone):
#   raw remote stream ~0.31,  boosted ~0.58,  the orphaned-stream bug 0.000.
# These bounds sit far from all three, so they separate "audio" from "silence" without being
# sensitive to codec, jitter or SFU timing.
AUDIBLE_RMS = 0.05
BOOST_MIN = 1.15

PASS: list[str] = []
FAIL: list[str] = []


def check(ok: bool, group: str, msg: str) -> None:
    (PASS if ok else FAIL).append(f"{group}: {msg}")
    print(("PASS " if ok else "FAIL ") + f"[{group}] {msg}")


# ── lift the shipped functions verbatim ────────────────────────────────────────────────────────
def extract_fn(text: str, name: str) -> str:
    """Brace-matched source of `function <name>(...) {...}`, verbatim (comments/strings aware)."""
    m = re.search(r"^function\s+" + re.escape(name) + r"\s*\(", text, re.M)
    if not m:
        raise SystemExit(f"FATAL: function {name} not found in {SRC}")
    i = text.index("{", m.end() - 1)
    depth, j, in_s, in_c, in_lc, esc = 0, i, "", False, False, False
    while j < len(text):
        c = text[j]
        nxt = text[j + 1] if j + 1 < len(text) else ""
        if in_lc:
            if c == "\n":
                in_lc = False
        elif in_c:
            if c == "*" and nxt == "/":
                in_c, j = False, j + 1
        elif in_s:
            if esc:
                esc = False
            elif c == "\\":
                esc = True
            elif c == in_s:
                in_s = ""
        elif c == "/" and nxt == "*":
            in_c, j = True, j + 1
        elif c == "/" and nxt == "/":
            in_lc, j = True, j + 1
        elif c in "\"'`":
            in_s = c
        elif c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                return text[m.start(): j + 1]
        j += 1
    raise SystemExit(f"FATAL: unbalanced braces extracting {name}")


def lifted_js(mutate: str = "") -> str:
    txt = SRC.read_text(encoding="utf-8")
    gain = re.search(r"^const\s+REMOTE_AUDIO_GAIN\s*=\s*([0-9.]+)\s*;", txt, re.M)
    if not gain:
        raise SystemExit("FATAL: REMOTE_AUDIO_GAIN not found in MeetingRoom.js")
    boost = extract_fn(txt, "boostAudioElement")
    if mutate == "nopump":
        # Re-introduce the ORIGINAL bug: the graph is built, but no media element ever holds the
        # raw remote stream, so the receiver stops being pulled and the graph reads zeroes.
        before = boost
        boost = re.sub(r"pump\.srcObject\s*=\s*raw;", "pump.srcObject = null;", boost)
        if boost == before:
            raise SystemExit("FATAL: mutation 'nopump' did not apply -- verdict would be meaningless")
    return (f"const REMOTE_AUDIO_GAIN = {gain.group(1)};\n"
            + boost + "\n" + extract_fn(txt, "releaseAudioPump") + "\n")


# ── the page: the SHIPPED wiring from MeetingRoom.js onAudio/boostOne/offAudio ──────────────────
PAGE = r"""<!doctype html><meta charset=utf-8><title>meeting-audio-e2e</title>
<body><div id="audioHost"></div><script src="/livekit.umd.js"></script><script>
%LIFTED%
const LK = window.LivekitClient || window.LiveKitClient;
window.__errs = [];
addEventListener('error', (e) => window.__errs.push(String(e.message)));

let audioCtx = null;
const audioEls = new Map();
const boosts = new Map();
const host = document.getElementById('audioHost');

function ensureCtx() {
  if (audioCtx) return audioCtx;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  try { audioCtx = new AC(); if (audioCtx.state !== 'running') audioCtx.resume().catch(() => {}); }
  catch { audioCtx = null; }
  return audioCtx;
}
function boostOne(track, el) {
  if (boosts.has(track)) return;
  const undo = boostAudioElement(ensureCtx(), el);
  if (undo) boosts.set(track, undo);
}
function onAudio(track) {
  if (track.kind !== 'audio') return;
  const el = track.attach();
  el.autoplay = true; el.style.display = 'none';
  host.appendChild(el);
  audioEls.set(track, el);
  boostOne(track, el);
}
function offAudio(track) {
  if (track.kind !== 'audio') return;
  const undo = boosts.get(track);
  if (undo) { boosts.delete(track); try { undo(); } catch {} }
  try { track.detach().forEach((e) => e.remove()); } catch {}
  const el = audioEls.get(track);
  if (el) { audioEls.delete(track); try { el.remove(); } catch {} }
}

window.__room = null;
window.joinRoom = async (url, token, publish) => {
  const room = new LK.Room({ adaptiveStream: true, dynacast: true });
  window.__room = room;
  room.on(LK.RoomEvent.TrackSubscribed, (t) => { try { onAudio(t); } catch (e) { window.__errs.push('onAudio ' + e); } });
  room.on(LK.RoomEvent.TrackUnsubscribed, (t) => { try { offAudio(t); } catch (e) {} });
  await room.connect(url, token);
  if (publish) await room.localParticipant.setMicrophoneEnabled(true);
  return { state: room.state, canPlaybackAudio: room.canPlaybackAudio };
};
window.subscribedAudio = () => {
  const r = window.__room; if (!r) return 0;
  let n = 0;
  r.remoteParticipants.forEach((p) => p.trackPublications.forEach((pub) => {
    if (pub.kind === 'audio' && pub.isSubscribed && pub.track) n++; }));
  return n;
};
/* WHAT THE USER HEARS. The element's CURRENT srcObject is by definition what goes to the speaker,
   so tap exactly that -- not the track, not the graph. PEAK rms over a window, because Chrome's
   fake device is a pulsed tone: a mean would read low purely from the gaps. */
window.measure = async (ms) => {
  const ac = new (window.AudioContext || window.webkitAudioContext)();
  if (ac.state !== 'running') { try { await ac.resume(); } catch {} }
  const out = [], taps = [];
  for (const [track, el] of audioEls) {
    const rec = { sid: track.sid || '(nosid)' };
    const tap = (stream, key) => {
      if (!stream) { rec[key] = null; return; }
      try {
        const s = ac.createMediaStreamSource(stream);
        const an = ac.createAnalyser(); an.fftSize = 2048; s.connect(an);
        taps.push({ rec, key, an, buf: new Float32Array(an.fftSize), peak: 0 });
      } catch (e) { rec[key] = 'ERR:' + e.name; }
    };
    tap(el.srcObject, 'heard');
    tap(track.mediaStreamTrack ? new MediaStream([track.mediaStreamTrack]) : null, 'raw');
    rec.el = { paused: el.paused, muted: el.muted, volume: el.volume, readyState: el.readyState,
               currentTime: el.currentTime, inDom: document.contains(el),
               sinkId: el.sinkId === undefined ? '(unsupported)' : (el.sinkId || '(default)') };
    rec.trackState = track.mediaStreamTrack ? track.mediaStreamTrack.readyState : '(none)';
    rec.boosted = boosts.has(track);
    out.push(rec);
  }
  const t0 = performance.now();
  await new Promise((res) => {
    const tick = () => {
      for (const t of taps) {
        t.an.getFloatTimeDomainData(t.buf);
        let s = 0; for (let i = 0; i < t.buf.length; i++) s += t.buf[i] * t.buf[i];
        const rms = Math.sqrt(s / t.buf.length);
        if (rms > t.peak) t.peak = rms;
      }
      if (performance.now() - t0 < ms) requestAnimationFrame(tick); else res();
    };
    tick();
  });
  for (const t of taps) t.rec[t.key] = Math.round(t.peak * 1000) / 1000;
  try { ac.close(); } catch {}
  return { tracks: out, ctxState: audioCtx ? audioCtx.state : '(none)',
           pumps: document.querySelectorAll('[data-atmos-audio-pump]').length,
           els: document.querySelectorAll('#audioHost audio').length,
           canPlaybackAudio: window.__room ? window.__room.canPlaybackAudio : null,
           errs: window.__errs.slice() };
};
window.switchSpeaker = async () => {
  const outs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audiooutput');
  if (!outs.length) return { skipped: true };
  try { return { ok: await window.__room.switchActiveDevice('audiooutput', outs[0].deviceId) }; }
  catch (e) { return { threw: String(e) }; }
};
window.suspendCtx = async () => {                 // mirrors MeetingRoom's onstatechange handler
  for (const [, undo] of boosts) { try { undo(); } catch {} }
  boosts.clear();
  try { await audioCtx.suspend(); } catch {}
};
window.resumeCtx = async () => {
  try { await audioCtx.resume(); } catch {}
  for (const [track, el] of audioEls) boostOne(track, el);
};
window.dropAll = () => { for (const [track] of audioEls) offAudio(track); };
</script>"""


def serve(port: int, lifted: str):
    page = PAGE.replace("%LIFTED%", lifted).encode()
    umd = LK_UMD.read_bytes()

    class H(http.server.BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def do_GET(self):
            body, ct = ((umd, "application/javascript") if self.path.startswith("/livekit.umd.js")
                        else (page, "text/html; charset=utf-8"))
            self.send_response(200)
            self.send_header("Content-Type", ct)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    class S(socketserver.TCPServer):
        allow_reuse_address = True

    srv = S(("127.0.0.1", port), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


async def run(mutate: str) -> None:
    from meetings import livekit as lk

    if not lk.is_configured():
        print("INCONCLUSIVE: LiveKit is not configured (LIVEKIT_URL/_API_KEY/_API_SECRET).")
        raise SystemExit(2)
    if not LK_UMD.exists():
        print(f"INCONCLUSIVE: {LK_UMD} missing -- run `npm install` in frontend/.")
        raise SystemExit(2)

    room_name = f"atmos-audio-e2e-{int(time.time())}"
    url = lk.LIVEKIT_URL
    tok_a = lk.access_token("e2e-speaker", room_name, name="Speaker")
    tok_b = lk.access_token("e2e-listener", room_name, name="Listener")
    if not tok_a or not tok_b:
        print("INCONCLUSIVE: could not mint join tokens.")
        raise SystemExit(2)
    print(f"SFU  {url}\nroom {room_name}\n")

    s = socket.socket(); s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]; s.close()
    srv = serve(port, lifted_js(mutate))
    base = f"http://127.0.0.1:{port}/"

    try:
        from playwright.async_api import async_playwright
    except Exception:
        print("INCONCLUSIVE: playwright not installed for this interpreter.")
        raise SystemExit(2)

    g_conn, g_heard, g_paths, g_clean = "G1 connect", "G2 audible", "G3 paths", "G4 teardown"
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True, args=[
            "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"])
        try:
            ca = await browser.new_context(permissions=["microphone", "camera"])
            cb = await browser.new_context(permissions=["microphone", "camera"])
            pa, pb = await ca.new_page(), await cb.new_page()
            for pg in (pa, pb):
                await pg.goto(base)
                await pg.wait_for_function("!!(window.LivekitClient||window.LiveKitClient)")

            try:
                ra = await pa.evaluate("([u,t]) => window.joinRoom(u,t,true)", [url, tok_a])
                rb = await pb.evaluate("([u,t]) => window.joinRoom(u,t,false)", [url, tok_b])
            except Exception as e:
                # A rejected token / unreachable SFU is an ENVIRONMENT verdict, not a code verdict.
                print(f"INCONCLUSIVE: could not join the SFU -- {e}")
                raise SystemExit(2)

            check(ra.get("state") == "connected", g_conn, "publisher connected to the real SFU")
            check(rb.get("state") == "connected", g_conn, "listener connected to the real SFU")

            try:
                await pb.wait_for_function("() => window.subscribedAudio() > 0", timeout=25000)
                subscribed = True
            except Exception:
                subscribed = False
            check(subscribed, g_conn, "listener SUBSCRIBED to the publisher's audio track")
            if not subscribed:
                return
            await asyncio.sleep(1.2)          # let the tone settle through the SFU

            async def measure(secs=2.5):
                r = await pb.evaluate("(ms) => window.measure(ms)", int(secs * 1000))
                return r, (r["tracks"][0] if r["tracks"] else {})

            r, t = await measure(3.0)
            el = t.get("el") or {}
            heard, raw = t.get("heard") or 0, t.get("raw") or 0
            print(f"\n   heard rms={heard}  raw rms={raw}  boosted={t.get('boosted')} "
                  f"pumps={r.get('pumps')}\n")

            # THE HEADLINE: what a real second participant actually hears.
            check(heard > AUDIBLE_RMS, g_heard,
                  f"a real second participant HEARS audio (rms {heard}, floor {AUDIBLE_RMS})")
            check(raw > AUDIBLE_RMS, g_heard, f"the raw remote stream carries audio (rms {raw})")
            ratio = round(heard / raw, 2) if raw else 0
            check(ratio >= BOOST_MIN, g_heard, f"boost makes it louder: {ratio}x (floor {BOOST_MIN}x)")
            check(r.get("pumps") == 1, g_heard, f"exactly one pump holds the stream (got {r.get('pumps')})")
            # The silent-failure signature: these all look healthy even when rms is 0, which is
            # precisely why they are asserted ALONGSIDE the number and never instead of it.
            check(el.get("paused") is False and el.get("muted") is False and el.get("volume") == 1,
                  g_heard, "element playing, unmuted, full volume")
            check(el.get("inDom") is True, g_heard, "element is in the document")
            check(t.get("trackState") == "live", g_heard, "remote track is live")
            check(r.get("canPlaybackAudio") is True, g_heard, "room reports audio playback allowed")
            check(not r.get("errs"), g_heard, f"no uncaught page errors ({r.get('errs')})")

            # G3 -- the product paths MeetingRoom.js takes that a loopback test cannot reach.
            sw = await pb.evaluate("() => window.switchSpeaker()")
            if sw.get("skipped"):
                check(True, g_paths, "no audiooutput device to switch to (skipped, reported)")
            else:
                await asyncio.sleep(0.5)
                _, t2 = await measure(2.0)
                check((t2.get("heard") or 0) > AUDIBLE_RMS, g_paths,
                      f"still audible after switchActiveDevice('audiooutput') (rms {t2.get('heard')})")

            await pb.evaluate("() => window.suspendCtx()")
            await asyncio.sleep(0.5)
            r3, t3 = await measure(2.0)
            # THE FALLBACK MUST BE QUIETER, NEVER SILENT. A suspended context is the documented
            # degrade path; if it silences the call it is worse than never boosting at all.
            check((t3.get("heard") or 0) > AUDIBLE_RMS, g_paths,
                  f"suspended context degrades to AUDIBLE-unboosted, not silence (rms {t3.get('heard')})")
            check(r3.get("pumps") == 0, g_paths, "unboosting retired the pump")

            await pb.evaluate("() => window.resumeCtx()")
            await asyncio.sleep(0.5)
            r4, t4 = await measure(2.0)
            check((t4.get("heard") or 0) > AUDIBLE_RMS and t4.get("boosted") is True, g_paths,
                  f"boost is re-applied when the context resumes (rms {t4.get('heard')})")
            check(r4.get("pumps") == 1, g_paths, "exactly one pump after re-boost (no duplicate)")

            # G4 -- unsubscribe leaves nothing behind. A stranded pump is MUTED, so it would never
            # be noticed, and it would hold a remote stream pulled for the life of the page.
            await pb.evaluate("() => window.dropAll()")
            r5, _ = await measure(0.2)
            check(r5.get("els") == 0, g_clean, f"no orphan <audio> after unsubscribe (got {r5.get('els')})")
            check(r5.get("pumps") == 0, g_clean, f"no orphan pump after unsubscribe (got {r5.get('pumps')})")
        finally:
            await browser.close()
            srv.shutdown()
            try:
                lk.delete_room(room_name)     # never leave a live room behind
            except Exception:
                pass


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--mutate", action="store_true",
                    help="re-introduce the orphaned-stream bug; every audibility check must go red")
    args = ap.parse_args()

    asyncio.run(run("nopump" if args.mutate else ""))

    print(f"\n{len(PASS)} passed, {len(FAIL)} failed")
    if args.mutate:
        # The mutation must be CAUGHT. "0 failed" under --mutate means the gate is asleep.
        caught = any("HEARS audio" in f or "raw remote stream" in f for f in FAIL)
        print("MUTATION CAUGHT" if caught else "MUTATION NOT CAUGHT -- the gate is vacuous")
        return 0 if caught else 1
    if FAIL:
        print("FAILED:\n  " + "\n  ".join(FAIL))
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
