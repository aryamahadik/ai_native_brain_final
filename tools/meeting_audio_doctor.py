#!/usr/bin/env python3
"""
DOCTOR: why can't I hear anyone in a meeting? Walks the chain and reports a value at each hop.

    python3 tools/meeting_audio_doctor.py
    python3 tools/meeting_audio_doctor.py --bundle-dir frontend/.next   # also check a built bundle

This is a DIAGNOSTIC, not a gate -- it inspects THIS machine's configuration and build, which are
gitignored local state, so it is deliberately not in `run_all_gates` (it would go red on one
developer's laptop for a reason no commit could fix).

WHY IT EXISTS. "I can't hear anyone" has several root causes that look identical from the UI, and
the audio code being correct does not make any of them go away:

  1. the SFU refuses our API key      -> nobody joins at all (loud error, but people report it as
                                         "the meeting doesn't work" / "no sound")
  2. the served bundle predates the   -> the code is fixed in git and the browser is running the
     audio fix                           old orphaned-stream bug
  3. the config files disagree        -> .env and deploy/livekit.yaml must carry the SAME key pair

Each hop prints OK / PROBLEM / UNKNOWN. ⚠️ UNKNOWN is never reported as OK: a hop that could not be
measured has not passed.
"""
from __future__ import annotations

import argparse
import re
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

# The fix's signature. It exists nowhere else in the codebase, so its presence in a built bundle is
# a reliable "this build has the fix".
FIX_MARKER = "data-atmos-audio-pump"
# Present in BOTH the pre-fix and post-fix code -- the CONTROL. If this is absent from a bundle we
# simply never reached the meeting chunk, and the absence of FIX_MARKER proves nothing.
CONTROL_MARKER = "createDynamicsCompressor"

OK, PROBLEM, UNKNOWN = "OK     ", "PROBLEM", "UNKNOWN"
rows: list[tuple[str, str, str]] = []


def say(state: str, hop: str, detail: str) -> None:
    rows.append((state, hop, detail))
    print(f"  [{state}] {hop}\n           {detail}")


def hop_config():
    from meetings import livekit as lk
    if not lk.is_configured():
        missing = [n for n, v in (("LIVEKIT_URL", lk.LIVEKIT_URL),
                                  ("LIVEKIT_API_KEY", lk.LIVEKIT_API_KEY),
                                  ("LIVEKIT_API_SECRET", lk.LIVEKIT_API_SECRET)) if not v]
        say(PROBLEM, "1. LiveKit configured",
            f"missing {', '.join(missing) or 'PyJWT'} -- meetings cannot start at all")
        return None
    say(OK, "1. LiveKit configured", f"url={lk.LIVEKIT_URL} key={lk.LIVEKIT_API_KEY}")
    return lk


def hop_reachable(lk):
    import httpx
    base = lk._http_base()
    try:
        r = httpx.get(base + "/", timeout=10)
        say(OK, "2. SFU reachable", f"GET {base}/ -> HTTP {r.status_code}")
        return True
    except Exception as e:
        say(PROBLEM, "2. SFU reachable", f"{base} unreachable: {type(e).__name__}: {e}")
        return False


def hop_key_accepted(lk):
    """The decisive one. A rejected key means NOBODY can join -- no amount of audio work helps."""
    import httpx
    tok = lk.access_token("doctor", "", room_create=True, can_publish=False,
                          can_subscribe=False, ttl=120)
    if not tok:
        say(UNKNOWN, "3. SFU accepts our API key", "could not mint a probe token")
        return
    try:
        r = httpx.post(lk._http_base() + "/twirp/livekit.RoomService/ListRooms",
                       headers={"Authorization": "Bearer " + tok,
                                "Content-Type": "application/json"},
                       json={}, timeout=15)
    except Exception as e:
        say(UNKNOWN, "3. SFU accepts our API key", f"probe failed: {type(e).__name__}: {e}")
        return
    if r.status_code == 200:
        say(OK, "3. SFU accepts our API key", f"ListRooms -> 200 (key {lk.LIVEKIT_API_KEY} valid)")
    else:
        say(PROBLEM, "3. SFU accepts our API key",
            f"ListRooms -> {r.status_code} {r.text.strip()[:120]}\n"
            f"           => every join fails with 'Couldn't connect to the meeting'.\n"
            f"           Fix: make LIVEKIT_API_KEY/_SECRET in .env match a key pair in the SFU's\n"
            f"           own config (deploy/livekit.yaml on the box serving {lk.LIVEKIT_URL}).")


def hop_config_agreement(lk):
    """.env and deploy/livekit.yaml must carry the same pair -- the yaml IS the SFU's key list."""
    y = ROOT / "deploy" / "livekit.yaml"
    if not y.exists():
        say(UNKNOWN, "4. .env agrees with deploy/livekit.yaml",
            "deploy/livekit.yaml not present locally (it is gitignored; normal on a fresh checkout)")
        return
    pairs, inkeys = [], False
    for ln in y.read_text(encoding="utf-8").split("\n"):
        if re.match(r"^keys\s*:", ln):
            inkeys = True
            continue
        if inkeys:
            if ln.strip() == "" or ln.lstrip().startswith("#"):
                continue
            if not ln.startswith((" ", "\t")):
                inkeys = False
                continue
            m = re.match(r"^\s+([A-Za-z0-9_\-]+)\s*:\s*(\S+)", ln)
            if m:
                pairs.append((m.group(1), m.group(2)))
    if not pairs:
        say(UNKNOWN, "4. .env agrees with deploy/livekit.yaml", "no `keys:` entries found in the yaml")
        return
    match = [(k, s) for k, s in pairs if k == lk.LIVEKIT_API_KEY]
    if not match:
        say(PROBLEM, "4. .env agrees with deploy/livekit.yaml",
            f".env key {lk.LIVEKIT_API_KEY!r} is NOT in the yaml (which lists "
            f"{', '.join(k for k, _ in pairs)}).\n"
            f"           These two files must carry the SAME pair -- the yaml is what the SFU loads.")
    elif match[0][1] != lk.LIVEKIT_API_SECRET:
        say(PROBLEM, "4. .env agrees with deploy/livekit.yaml",
            f"key {lk.LIVEKIT_API_KEY!r} matches but the SECRETS differ between .env and the yaml")
    else:
        say(OK, "4. .env agrees with deploy/livekit.yaml", f"both carry {lk.LIVEKIT_API_KEY}")


def hop_bundle(bundle_dir: Path | None):
    """Is the code the browser runs actually the fixed code?"""
    if bundle_dir is None:
        say(UNKNOWN, "5. served bundle has the audio fix",
            "no --bundle-dir given (a `next dev` server compiles from source and always has it;\n"
            "           a `next start` server serves a PRE-BUILT .next that may predate the fix)")
        return
    if not bundle_dir.exists():
        say(UNKNOWN, "5. served bundle has the audio fix", f"{bundle_dir} does not exist")
        return
    files = list(bundle_dir.rglob("*.js"))
    has_fix = has_ctl = False
    for f in files:
        try:
            t = f.read_text(encoding="utf-8", errors="ignore")
        except Exception:
            continue
        if FIX_MARKER in t:
            has_fix = True
        if CONTROL_MARKER in t:
            has_ctl = True
        if has_fix and has_ctl:
            break
    if not has_ctl:
        say(UNKNOWN, "5. served bundle has the audio fix",
            f"scanned {len(files)} js files in {bundle_dir} but the CONTROL marker "
            f"{CONTROL_MARKER!r} was never found -- the meeting code is not in this directory, so\n"
            f"           the absence of the fix marker proves nothing.")
    elif has_fix:
        say(OK, "5. served bundle has the audio fix", f"{FIX_MARKER!r} present in {bundle_dir}")
    else:
        say(PROBLEM, "5. served bundle has the audio fix",
            f"the meeting code IS in {bundle_dir} (control found) but {FIX_MARKER!r} is ABSENT.\n"
            f"           => this build predates the audio fix and still has the orphaned-stream bug.\n"
            f"           Fix: rebuild (`npm run build`) and redeploy, then hard-reload the browser.")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--bundle-dir", default="", help="a built .next dir to scan for the fix")
    args = ap.parse_args()

    print("\nMEETING AUDIO DOCTOR\n" + "=" * 74)
    lk = hop_config()
    if lk:
        if hop_reachable(lk):
            hop_key_accepted(lk)
        else:
            say(UNKNOWN, "3. SFU accepts our API key", "skipped -- the SFU is unreachable")
        hop_config_agreement(lk)
    hop_bundle(Path(args.bundle_dir) if args.bundle_dir else None)

    bad = [r for r in rows if r[0] == PROBLEM]
    unk = [r for r in rows if r[0] == UNKNOWN]
    print("=" * 74)
    print(f"{len(rows) - len(bad) - len(unk)} ok, {len(bad)} problem, {len(unk)} unknown")
    if bad:
        print("\nSTART HERE:")
        for _, hop, detail in bad:
            print(f"  - {hop}: {detail.splitlines()[0]}")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
