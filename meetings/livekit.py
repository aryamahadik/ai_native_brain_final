"""LiveKit access tokens, room admin, and webhook verification — PyJWT + httpx only (no LiveKit SDK).

A LiveKit access token is a JWT (HS256, signed with the API SECRET) carrying a `video` grant. Room admin
(end-for-all via DeleteRoom, kick-one via RemoveParticipant) is a signed Twirp HTTP call. Webhooks arrive
with an Authorization JWT whose `sha256` claim must equal the base64 SHA-256 of the raw body. All of this is
reproducible with PyJWT, so we avoid the heavier `livekit-api` dependency.

Fully env-gated: `is_configured()` is False until LIVEKIT_URL + LIVEKIT_API_KEY + LIVEKIT_API_SECRET are
set, and every function no-ops/returns None when not configured — the app never breaks for lack of keys.

REVOCATION MODEL (SOC 2). The SFU accepts any unexpired token and LiveKit has NO server-side token
blocklist, so a join token can reconnect to the room until it expires even after the meeting ends or the
holder is removed. We defend on two fronts here: (1) `meeting_ttl()` / `access_token(ends_at=…)` mint
tokens whose lifetime is bound to the meeting window plus only a SMALL grace, so the post-end/post-removal
reconnect window is minutes, not hours; (2) `delete_room()` (end-for-all) and `remove_participant()`
(kick-one) forcibly disconnect the live session immediately. Callers SHOULD invoke `remove_participant`
when an attendee is removed and `delete_room` when a meeting ends, and MUST stop minting new tokens for an
ended meeting / removed identity (the join endpoint already refuses ended meetings). True token revocation
would require an SFU-side blocklist LiveKit does not expose — the tight `ends_at`-bound TTL is the
in-process mitigation for the residual reconnect window.
"""
import os
import time
import json
import base64
import hashlib
from pathlib import Path

import httpx
from dotenv import load_dotenv

# load .env so LIVEKIT_* are present even if this module is imported standalone (the main server already
# loads it before importing meetings; this is belt-and-suspenders). load_dotenv never overrides real env.
load_dotenv(Path(__file__).resolve().parent.parent / ".env")

LIVEKIT_URL = (os.environ.get("LIVEKIT_URL") or "").strip()           # wss://<project>.livekit.cloud
LIVEKIT_API_KEY = (os.environ.get("LIVEKIT_API_KEY") or "").strip()
LIVEKIT_API_SECRET = (os.environ.get("LIVEKIT_API_SECRET") or "").strip()
# Default token lifetime (fallback only — meeting joins should pass `ends_at=` so the token is bound to the
# meeting window). Lowered from 6h to bound the window in which an already-issued join token can be reused to
# reconnect to the SFU after a meeting is ended or a participant is removed (the app only enforces join authz
# at mint time; the SFU accepts any unexpired token). 2h comfortably covers a long meeting with no known end.
LIVEKIT_TOKEN_TTL = int(os.environ.get("LIVEKIT_TOKEN_TTL", "7200"))  # 2h default (was 6h)
# Grace added past a meeting's `ends_at` when minting a meeting-bound token. Small on purpose: it is the
# entire post-end reconnect window a leaked/retained token buys, so keep it tight (default 5 min). It absorbs
# clock skew + a meeting running slightly over, without leaving the room reachable for hours after it ends.
LIVEKIT_TOKEN_GRACE = int(os.environ.get("LIVEKIT_TOKEN_GRACE", "300"))  # 5 min
# Absolute ceiling on ANY minted token, even a caller-supplied ttl — a defense-in-depth cap so no code path
# can accidentally mint a multi-hour join token (the residual-rejoin window the audit flagged). 3h > the 2h
# default so it never truncates a normal long meeting; override via env only if you genuinely need longer.
LIVEKIT_TOKEN_TTL_MAX = int(os.environ.get("LIVEKIT_TOKEN_TTL_MAX", "10800"))  # 3h hard cap

try:
    import jwt as _pyjwt
except Exception:   # pragma: no cover
    _pyjwt = None


def is_configured():
    return bool(LIVEKIT_URL and LIVEKIT_API_KEY and LIVEKIT_API_SECRET and _pyjwt)


def meeting_ttl(ends_at, grace=None):
    """Seconds from now until `ends_at` + a SMALL grace (LIVEKIT_TOKEN_GRACE), floored to 60s so a token
    minted right at/after the end still works briefly. `ends_at` may be an ISO-8601 string (optionally with a
    trailing 'Z') or epoch seconds. Returns None if it can't be parsed (caller then falls back to the default
    TTL). This is the canonical way to bind a join token to the meeting window so an already-issued token
    can't reconnect to the SFU long after the meeting is over (LiveKit has no token revocation)."""
    if ends_at is None or ends_at == "":
        return None
    try:
        if isinstance(ends_at, (int, float)):
            end_epoch = float(ends_at)
        else:
            from datetime import datetime, timezone
            dt = datetime.fromisoformat(str(ends_at).replace("Z", "+00:00"))
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            end_epoch = dt.timestamp()
    except Exception:
        return None
    remaining = int(end_epoch - time.time())
    g = LIVEKIT_TOKEN_GRACE if grace is None else int(grace)
    return max(60, remaining + g)


def public_url():
    """The wss:// URL the browser connects to (safe to expose — it's the SFU endpoint, not a secret)."""
    return LIVEKIT_URL


def _http_base():
    u = LIVEKIT_URL
    if u.startswith("wss://"):
        u = "https://" + u[len("wss://"):]
    elif u.startswith("ws://"):
        u = "http://" + u[len("ws://"):]
    return u.rstrip("/")


def access_token(identity, room, *, name="", metadata="", can_publish=True, can_subscribe=True,
                 room_admin=False, room_create=False, ttl=None):
    """Mint a LiveKit JWT for `identity` (our stable user id) scoped to `room`. None if not configured."""
    if not is_configured() or not identity:
        return None
    now = int(time.time())
    grant = {
        "room": room or "", "roomJoin": bool(room), "canPublish": bool(can_publish),
        "canSubscribe": bool(can_subscribe), "canPublishData": True,
    }
    if room_admin:
        grant["roomAdmin"] = True
    if room_create:
        grant["roomCreate"] = True
    claims = {
        "iss": LIVEKIT_API_KEY, "sub": str(identity), "nbf": now - 10,
        # V2: enforce the LIVEKIT_TOKEN_TTL_MAX hard cap (was dead code) — a caller-supplied ttl can never
        # mint a token that outlives the cap, bounding how long a removed/uninvited participant's token works.
        "exp": now + min(int(ttl or LIVEKIT_TOKEN_TTL), LIVEKIT_TOKEN_TTL_MAX), "jti": f"{identity}:{now}",
        "name": (name or str(identity))[:120], "metadata": (metadata or "")[:2000],
        "video": grant,
    }
    try:
        tok = _pyjwt.encode(claims, LIVEKIT_API_SECRET, algorithm="HS256")
        return tok.decode("utf-8") if isinstance(tok, bytes) else tok   # PyJWT<2 returns bytes
    except Exception as e:
        print("[livekit] token mint failed:", e)
        return None


def delete_room(room):
    """End a meeting for everyone — disconnects all participants. Best-effort; safe if the room is gone.
    NOTE: LiveKit's RoomService/DeleteRoom requires the roomCreate grant (NOT roomAdmin — that only gates
    per-participant ops), so the admin token is minted with room_create=True."""
    if not is_configured() or not room:
        return False
    tok = access_token("server-admin", room, room_create=True, can_publish=False, can_subscribe=False, ttl=120)
    if not tok:
        return False
    try:
        r = httpx.post(f"{_http_base()}/twirp/livekit.RoomService/DeleteRoom",
                       json={"room": room}, headers={"Authorization": f"Bearer {tok}"}, timeout=10)
        return r.status_code == 200
    except Exception as e:
        print("[livekit] delete_room failed:", e)
        return False


def room_participant_identities(room):
    """WHO is currently in `room`, as a list of identities — or None when LiveKit can't answer (not
    configured, room already gone, network).

    A COUNT cannot answer the question end-of-meeting finalization actually asks. Finalize allows the
    caller to still be counted (it is sent just before the disconnect completes), so a count of 1 means
    EITHER "only the leaver is left" OR "one other person is still talking" — and those two must not be
    treated the same, because the second one ends somebody else's live meeting. Identities let the
    caller subtract ITSELF specifically, which is what the `<= 1` allowance was always trying to
    express. Needs the roomAdmin grant (ListParticipants)."""
    if not is_configured() or not room:
        return None
    tok = access_token("server-admin", room, room_admin=True, can_publish=False, can_subscribe=False, ttl=120)
    if not tok:
        return None
    try:
        r = httpx.post(f"{_http_base()}/twirp/livekit.RoomService/ListParticipants",
                       json={"room": room}, headers={"Authorization": f"Bearer {tok}"}, timeout=6)
        if r.status_code != 200:
            return None
        return [str(p.get("identity") or "") for p in ((r.json() or {}).get("participants") or [])]
    except Exception as e:
        print("[livekit] room_participant_identities failed:", e)
        return None


def room_participant_count(room):
    """How many participants are CURRENTLY in `room` → the authoritative "is everyone gone?" signal for
    end-of-meeting transcript finalization. Returns -1 when LiveKit can't answer (not configured, room
    already gone, network) so the caller can fall back to the client's own view instead of guessing 0
    and closing a meeting that is still running. Needs the roomAdmin grant (ListParticipants)."""
    ids = room_participant_identities(room)
    return -1 if ids is None else len(ids)


def verify_webhook(body_bytes, auth_header):
    """Verify a LiveKit webhook (the Authorization JWT's `sha256` claim == base64(sha256(body))) and return
    the parsed event dict, or None if it can't be trusted."""
    if not is_configured() or not auth_header:
        return None
    token = auth_header.replace("Bearer ", "").replace("bearer ", "").strip()
    try:
        claims = _pyjwt.decode(token, LIVEKIT_API_SECRET, algorithms=["HS256"],
                               options={"verify_aud": False, "verify_exp": True})
    except Exception as e:
        print("[livekit] webhook auth decode failed:", e)
        return None
    want = base64.b64encode(hashlib.sha256(body_bytes).digest()).decode()
    if claims.get("sha256") != want:
        print("[livekit] webhook body hash mismatch — rejected")
        return None
    try:
        return json.loads(body_bytes.decode("utf-8"))
    except Exception:
        return None
