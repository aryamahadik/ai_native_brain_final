"""LiveKit access tokens, room admin, and webhook verification — PyJWT + httpx only (no LiveKit SDK).

A LiveKit access token is a JWT (HS256, signed with the API SECRET) carrying a `video` grant. Room admin
(end-for-all) is a signed Twirp HTTP call. Webhooks arrive with an Authorization JWT whose `sha256` claim
must equal the base64 SHA-256 of the raw body. All of this is reproducible with PyJWT, so we avoid the
heavier `livekit-api` dependency.

Fully env-gated: `is_configured()` is False until LIVEKIT_URL + LIVEKIT_API_KEY + LIVEKIT_API_SECRET are
set, and every function no-ops/returns None when not configured — the app never breaks for lack of keys.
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
# Default token lifetime. Lowered from 6h to bound the window in which an already-issued join token can be
# reused to reconnect to the SFU after a meeting is ended or a participant is removed (the app only enforces
# join authz at mint time; the SFU accepts any unexpired token). Callers SHOULD pass an even tighter,
# meeting-bound ttl (e.g. seconds until the event's ends_at + a small grace). 2h comfortably covers long
# meetings while cutting the post-end/post-removal rejoin window by 3x; override via env if needed.
LIVEKIT_TOKEN_TTL = int(os.environ.get("LIVEKIT_TOKEN_TTL", "7200"))  # 2h default (was 6h)

try:
    import jwt as _pyjwt
except Exception:   # pragma: no cover
    _pyjwt = None


def is_configured():
    return bool(LIVEKIT_URL and LIVEKIT_API_KEY and LIVEKIT_API_SECRET and _pyjwt)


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
        "exp": now + int(ttl or LIVEKIT_TOKEN_TTL), "jti": f"{identity}:{now}",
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
