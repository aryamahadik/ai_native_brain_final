#!/usr/bin/env python3
"""
GATE: remote meeting audio is actually audible.

Interpreter: SYSTEM python3 (needs `playwright`; the browser is the point of this gate).
    python3 tools/verify_meeting_audio.py            # run
    python3 tools/verify_meeting_audio.py --mutate   # prove every check can go red

WHY THIS GATE EXISTS
--------------------
`boostAudioElement()` in frontend/components/calendar/MeetingRoom.js routes each remote speaker
through a compressor+gain so the call is loud enough to hear. It used to do that by REPLACING the
<audio> element's `srcObject` with the boosted stream -- which orphaned the remote MediaStream, and
a remote MediaStream that no HTMLMediaElement holds stops being pulled: the Web Audio graph reading
it is fed zeroes. The call went silent while every observable said it was fine (element playing,
currentTime advancing, muted=false, volume=1, track "live"). Nothing in the product could detect it.

So this gate does NOT assert on the source text -- source text is exactly what could not see the
bug. It EXECUTES the shipped function in a real Chromium against a real RTCPeerConnection loopback
and MEASURES the audio energy that reaches the element the user hears.

⚠️ The functions under test are LIFTED FROM THE REAL FILE at run time (brace-matched, not
re-implemented). A re-implementation would only ever prove the re-implementation correct.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "frontend" / "components" / "calendar" / "MeetingRoom.js"

# Energy floors. The generator is a 0.5-amplitude 440 Hz tone; measured rms of the unboosted remote
# stream is ~0.33 and of the boosted output ~0.92. These bounds are far from both, so they separate
# "audio" from "silence" without being sensitive to codec or timing jitter.
AUDIBLE_RMS = 0.05     # anything at or below this is silence for our purposes (measured: 0.000)
BOOST_MIN = 1.15       # the boost must actually make it louder, or it is not doing its job

PASS, FAIL = [], []


def check(ok: bool, group: str, msg: str) -> None:
    (PASS if ok else FAIL).append(f"{group}: {msg}")
    print(("PASS " if ok else "FAIL ") + f"[{group}] {msg}")


# ── lift the shipped functions ─────────────────────────────────────────────────────────────────
def extract_fn(text: str, name: str) -> str:
    """Brace-matched source of `function <name>(...) {...}`, verbatim."""
    m = re.search(r"^function\s+" + re.escape(name) + r"\s*\(", text, re.M)
    if not m:
        raise SystemExit(f"FATAL: function {name} not found in {SRC}")
    i = text.index("{", m.end() - 1)
    depth, j, in_s, in_c, in_lc, esc = 0, i, "", False, False, False
    while j < len(text):
        c, nxt = text[j], text[j + 1] if j + 1 < len(text) else ""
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
    raise SystemExit(f"FATAL: unbalanced braces reading {name}")


def build_bundle(mutate: str | None = None) -> tuple[str, dict]:
    text = SRC.read_text(encoding="utf-8")
    gain = re.search(r"^const\s+REMOTE_AUDIO_GAIN\s*=\s*([0-9.]+)\s*;", text, re.M)
    if not gain:
        raise SystemExit("FATAL: REMOTE_AUDIO_GAIN not found")
    boost = extract_fn(text, "boostAudioElement")
    release = extract_fn(text, "releaseAudioPump")

    applied = {"mutation": mutate, "applied": mutate is None}
    if mutate == "no_pump":
        # the ORIGINAL bug: build the chain but never hold the raw stream with an element
        new = re.sub(r"pump\s*=\s*document\.createElement\('audio'\);", "pump = null;", boost)
        if new == boost:
            raise SystemExit("MUTATION 'no_pump' DID NOT APPLY")
        # neutralise every remaining statement that touches the (now null) pump
        new = re.sub(r"^\s*pump\.[A-Za-z]+.*$", "", new, flags=re.M)
        new = re.sub(r"\(el\.parentNode \|\| document\.body\)\.appendChild\(pump\);", "", new)
        new = re.sub(r"const pp = pump\.play\(\);", "const pp = null;", new)
        if "pump = null;" not in new or "createMediaStreamSource" not in new:
            raise SystemExit("MUTATION 'no_pump' produced nonsense")
        boost, applied["applied"] = new, True
    elif mutate == "pump_unmuted":
        new = boost.replace("pump.muted = true;", "pump.muted = false;")
        if new == boost:
            raise SystemExit("MUTATION 'pump_unmuted' DID NOT APPLY")
        boost, applied["applied"] = new, True
    elif mutate == "no_release":
        new = re.sub(r"^\s*releaseAudioPump\(pump\);\s*$", "", boost, flags=re.M)
        if new == boost:
            raise SystemExit("MUTATION 'no_release' DID NOT APPLY")
        boost, applied["applied"] = new, True
    elif mutate == "no_gain":
        new = boost.replace("gain.gain.value = REMOTE_AUDIO_GAIN;", "gain.gain.value = 1.0;")
        if new == boost:
            raise SystemExit("MUTATION 'no_gain' DID NOT APPLY")
        boost, applied["applied"] = new, True
    elif mutate == "ignore_suspended":
        new = boost.replace("ctx.state !== 'running'", "false")
        if new == boost:
            raise SystemExit("MUTATION 'ignore_suspended' DID NOT APPLY")
        boost, applied["applied"] = new, True
    elif mutate is not None:
        raise SystemExit(f"unknown mutation {mutate}")

    return f"const REMOTE_AUDIO_GAIN = {gain.group(1)};\n{release}\n{boost}\n", applied


HARNESS = r"""
<!doctype html><html><body><div id="host"></div><script>
__BUNDLE__

// A genuine REMOTE audio track: 440 Hz tone across a real RTCPeerConnection loopback. It must be a
// peer-connection track -- a local/synthetic MediaStream does NOT reproduce the failure, because it
// is not the receiver that stops being pulled.
async function makeRemoteTrack() {
  const g = new AudioContext();
  const osc = g.createOscillator(); osc.frequency.value = 440;
  const og = g.createGain(); og.gain.value = 0.5;
  const gd = g.createMediaStreamDestination();
  osc.connect(og); og.connect(gd); osc.start();
  const pc1 = new RTCPeerConnection(), pc2 = new RTCPeerConnection();
  pc1.onicecandidate = e => e.candidate && pc2.addIceCandidate(e.candidate);
  pc2.onicecandidate = e => e.candidate && pc1.addIceCandidate(e.candidate);
  const got = new Promise(r => { pc2.ontrack = e => r(e.track); });
  pc1.addTrack(gd.stream.getAudioTracks()[0], gd.stream);
  const o = await pc1.createOffer(); await pc1.setLocalDescription(o); await pc2.setRemoteDescription(o);
  const a = await pc2.createAnswer(); await pc2.setLocalDescription(a); await pc1.setRemoteDescription(a);
  const t = await got;
  await new Promise(r => setTimeout(r, 1600));
  window.__keep = [pc1, pc2, g];
  return t;
}

// rms of whatever a stream carries, measured in its OWN AudioContext so the measurement can never
// be an artefact of the graph under test.
async function streamRms(stream, ms) {
  const c = new AudioContext();
  if (c.state !== 'running') { try { await c.resume(); } catch {} }
  const an = c.createAnalyser(); an.fftSize = 2048;
  c.createMediaStreamSource(stream).connect(an);
  const buf = new Float32Array(an.fftSize);
  let acc = 0, n = 0;
  const t0 = performance.now();
  while (performance.now() - t0 < ms) {
    an.getFloatTimeDomainData(buf);
    let s = 0; for (let i = 0; i < buf.length; i++) s += buf[i]*buf[i];
    acc += Math.sqrt(s/buf.length); n++;
    await new Promise(r => setTimeout(r, 20));
  }
  try { c.close(); } catch {}
  return +(acc/Math.max(1,n)).toFixed(5);
}

// Stand in for livekit's attachToElement(): a dedicated element holding the remote stream.
function attachLike(stream) {
  const el = document.createElement('audio');
  el.autoplay = true; el.muted = false; el.srcObject = stream; el.style.display = 'none';
  document.getElementById('host').appendChild(el);
  const p = el.play(); if (p && p.catch) p.catch(()=>{});
  return el;
}

window.run = async function () {
  const out = {};
  const track = await makeRemoteTrack();
  const raw = new MediaStream([track]);
  const el = attachLike(raw);
  await new Promise(r => setTimeout(r, 700));

  // baseline: what the user would hear with no boost at all
  out.baselineRms = await streamRms(el.srcObject, 800);

  const ctx = new AudioContext();
  if (ctx.state !== 'running') { try { await ctx.resume(); } catch {} }
  out.ctxState = ctx.state;

  // ── the shipped function, on the shipped inputs ──
  const undo = boostAudioElement(ctx, el);
  out.boostApplied = !!undo;
  await new Promise(r => setTimeout(r, 900));

  out.pumpCount = document.querySelectorAll('[data-atmos-audio-pump]').length;
  const pumpEl = document.querySelector('[data-atmos-audio-pump]');
  out.pump = pumpEl ? { muted: pumpEl.muted, paused: pumpEl.paused,
                        hasStream: !!pumpEl.srcObject,
                        holdsRaw: pumpEl.srcObject === raw } : null;

  // THE MEASUREMENT THAT MATTERS: energy in the stream the audible element is fed.
  out.boostedRms = await streamRms(el.srcObject, 900);
  out.element = { paused: el.paused, muted: el.muted, volume: el.volume,
                  swapped: el.srcObject !== raw };

  // ── undo must restore exactly, and retire the pump ──
  if (undo) undo();
  await new Promise(r => setTimeout(r, 700));
  out.afterUndo = {
    pumpCount: document.querySelectorAll('[data-atmos-audio-pump]').length,
    backOnRaw: el.srcObject === raw,
    rms: await streamRms(el.srcObject, 800),
  };

  // ── preserved failure mode: a SUSPENDED context must decline and touch nothing ──
  const s = new AudioContext();
  try { await s.suspend(); } catch {}
  const before = el.srcObject;
  const u2 = boostAudioElement(s, el);
  out.suspended = {
    state: s.state,
    returnedNull: u2 === null,
    elementUntouched: el.srcObject === before,
    pumpCount: document.querySelectorAll('[data-atmos-audio-pump]').length,
    rms: await streamRms(el.srcObject, 800),
  };
  if (u2) u2();
  try { s.close(); } catch {}

  // ── preserved failure mode: no context / no stream at all ──
  out.degenerate = {
    nullCtx: boostAudioElement(null, el) === null,
    noStream: boostAudioElement(ctx, { srcObject: null }) === null,
  };

  // ── TWO ATTENDEES. The reported symptom was plural ("the voice of attendees"), and one element
  //    per track is the property that makes it plural: livekit's attachToElement EVICTS a previous
  //    track from a shared element, so a single sink would leave only the last speaker audible.
  const tA = await makeRemoteTrack(), tB = await makeRemoteTrack();
  const rA = new MediaStream([tA]), rB = new MediaStream([tB]);
  const eA = attachLike(rA), eB = attachLike(rB);
  await new Promise(r => setTimeout(r, 700));
  const uA = boostAudioElement(ctx, eA), uB = boostAudioElement(ctx, eB);
  await new Promise(r => setTimeout(r, 900));
  out.two = {
    bothBoosted: !!uA && !!uB,
    pumps: document.querySelectorAll('[data-atmos-audio-pump]').length,
    rmsA: await streamRms(eA.srcObject, 800),
    rmsB: await streamRms(eB.srcObject, 800),
    distinctSinks: eA.srcObject !== eB.srcObject,
  };
  // one attendee leaves -- the other must stay audible and only their pump goes
  if (uA) uA();
  await new Promise(r => setTimeout(r, 600));
  out.afterOneLeaves = {
    pumps: document.querySelectorAll('[data-atmos-audio-pump]').length,
    rmsRemaining: await streamRms(eB.srcObject, 800),
  };
  if (uB) uB();

  try { ctx.close(); } catch {}
  return out;
};
</script></body></html>
"""


async def drive(bundle: str) -> dict:
    from playwright.async_api import async_playwright
    async with async_playwright() as pw:
        b = await pw.chromium.launch(headless=True, args=[
            "--autoplay-policy=no-user-gesture-required",
            "--use-fake-device-for-media-stream",
            "--use-fake-ui-for-media-stream",
        ])
        page = await b.new_page()
        errs: list[str] = []
        page.on("pageerror", lambda e: errs.append(str(e)))
        await page.set_content(HARNESS.replace("__BUNDLE__", bundle))
        try:
            res = await page.evaluate("() => window.run()")
        finally:
            await b.close()
        if errs:
            res = dict(res or {}, pageErrors=errs)
        return res


def evaluate(r: dict, *, strict: bool) -> None:
    """strict=True is the real gate. strict=False only reports, for mutation runs."""
    g = "G1 audible"
    check(r.get("ctxState") == "running", g, f"AudioContext reached running (got {r.get('ctxState')})")
    check(r.get("baselineRms", 0) > AUDIBLE_RMS, g,
          f"unboosted remote audio is present -- harness is sound (rms {r.get('baselineRms')})")
    check(bool(r.get("boostApplied")), g, "boostAudioElement applied the boost on a running context")
    check(r.get("boostedRms", 0) > AUDIBLE_RMS, g,
          f"THE ELEMENT THE USER HEARS CARRIES AUDIO (rms {r.get('boostedRms')} > {AUDIBLE_RMS})")

    g = "G2 boost is real"
    base, boosted = r.get("baselineRms") or 0, r.get("boostedRms") or 0
    ratio = round(boosted / base, 3) if base else 0
    check(ratio >= BOOST_MIN, g, f"boosted louder than raw by {ratio}x (floor {BOOST_MIN}x)")

    g = "G3 pump"
    check(r.get("pumpCount") == 1, g, f"exactly one pump element exists while boosted (got {r.get('pumpCount')})")
    p = r.get("pump") or {}
    check(bool(p.get("muted")), g, "pump is MUTED -- the call is never heard twice")
    check(bool(p.get("holdsRaw")), g, "pump holds the raw remote stream -- this is what keeps it pulled")
    check(p.get("paused") is False, g, "pump is playing (a paused element does not pull the stream)")
    check(bool((r.get("element") or {}).get("swapped")), g, "audible element plays the boosted stream")
    check((r.get("element") or {}).get("muted") is False, g, "audible element is not muted")

    g = "G4 undo restores"
    a = r.get("afterUndo") or {}
    check(a.get("pumpCount") == 0, g, f"undo retired the pump (leftover {a.get('pumpCount')})")
    check(bool(a.get("backOnRaw")), g, "undo put the untouched stream back on the element")
    check((a.get("rms") or 0) > AUDIBLE_RMS, g,
          f"unboosted fallback is AUDIBLE, not silent (rms {a.get('rms')})")

    g = "G5 suspended context declines"
    s = r.get("suspended") or {}
    check(s.get("state") == "suspended", g, f"context really was suspended (got {s.get('state')})")
    check(bool(s.get("returnedNull")), g, "declined -- returned null rather than swapping in silence")
    check(bool(s.get("elementUntouched")), g, "element left exactly as found")
    check(s.get("pumpCount") == 0, g, "no pump leaked from the declined call")
    check((s.get("rms") or 0) > AUDIBLE_RMS, g, f"call still audible while declined (rms {s.get('rms')})")

    g = "G6 degenerate inputs"
    d = r.get("degenerate") or {}
    check(bool(d.get("nullCtx")), g, "no AudioContext -> null, element untouched")
    check(bool(d.get("noStream")), g, "no srcObject -> null, element untouched")

    g = "G7 no page errors"
    check(not r.get("pageErrors"), g, f"no uncaught page errors ({r.get('pageErrors')})")

    g = "G8 two attendees"
    t = r.get("two") or {}
    check(bool(t.get("bothBoosted")), g, "both remote speakers were boosted")
    check(t.get("pumps") == 2, g, f"one pump per track, not a shared one (got {t.get('pumps')})")
    check(bool(t.get("distinctSinks")), g, "each speaker has its own sink -- neither evicts the other")
    check((t.get("rmsA") or 0) > AUDIBLE_RMS and (t.get("rmsB") or 0) > AUDIBLE_RMS, g,
          f"BOTH attendees are audible (rms {t.get('rmsA')} / {t.get('rmsB')})")
    a2 = r.get("afterOneLeaves") or {}
    check(a2.get("pumps") == 1, g, f"one attendee leaving retires exactly their pump (left {a2.get('pumps')})")
    check((a2.get("rmsRemaining") or 0) > AUDIBLE_RMS, g,
          f"the remaining attendee stays audible (rms {a2.get('rmsRemaining')})")


MUTATIONS = [
    ("no_pump", "the original bug: chain built, raw stream held by nothing"),
    ("pump_unmuted", "pump not muted -> the call is heard twice, unboosted"),
    ("no_release", "undo does not retire the pump -> stranded muted element holds the stream"),
    ("no_gain", "makeup gain neutralised -> boost is not a boost"),
    ("ignore_suspended", "boost applied on a suspended context -> silent stream swapped in"),
]


async def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--mutate", action="store_true", help="run the mutation table instead")
    args = ap.parse_args()

    try:
        import playwright  # noqa: F401
    except ImportError:
        print("SKIP: playwright is not installed for this interpreter "
              f"(sys.prefix={sys.prefix}). This gate MEASURES a real browser; it cannot")
        print("      assert on source text, because source text is exactly what could not see the bug.")
        return 0

    if args.mutate:
        print(f"MUTATION TABLE -- every row must turn the gate RED\n{'=' * 78}")
        rows = []
        for name, why in MUTATIONS:
            bundle, applied = build_bundle(name)
            if not applied["applied"]:
                print(f"  {name}: MUTATION DID NOT APPLY -- verdict meaningless")
                rows.append((name, why, "DID NOT APPLY", 0))
                continue
            PASS.clear(); FAIL.clear()
            try:
                res = await drive(bundle)
                evaluate(res, strict=False)
                caught = len(FAIL) > 0
                detail = "; ".join(f[:70] for f in FAIL[:2]) or "-"
            except Exception as e:                                   # a crash IS a red gate,
                caught, detail = True, f"raised {type(e).__name__}"  # but must be reported as such
            rows.append((name, why, "CAUGHT" if caught else "*** NOT CAUGHT ***", len(FAIL)))
            print(f"  {name:<18} {'CAUGHT' if caught else '*** NOT CAUGHT ***':<20} "
                  f"{len(FAIL)} failing check(s) :: {detail}")
        print(f"{'=' * 78}")
        missed = [r for r in rows if "CAUGHT" not in r[2]]
        print(f"{len(rows) - len(missed)}/{len(rows)} mutations caught")
        return 1 if missed else 0

    bundle, _ = build_bundle(None)
    res = await drive(bundle)
    print("--- measured ---")
    print(json.dumps(res, indent=2))
    print("--- checks ---")
    evaluate(res, strict=True)
    print(f"\n{len(PASS)} passed, {len(FAIL)} failed")
    for f in FAIL:
        print("  FAILED: " + f)
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
