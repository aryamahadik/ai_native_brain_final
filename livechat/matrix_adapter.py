"""livechat.matrix_adapter — OPTIONAL bridge to a Matrix homeserver (Tuwunel) for federation +
standards-based END-TO-END ENCRYPTION.

WHY THIS IS AN ADAPTER, NOT THE CORE
------------------------------------
The default live-chat path (native WebSockets + at-rest AES + audit, see LIVECHAT.md §Security) is
what the app ships with, because this product runs AI / search / investigations OVER the chat
content — true E2EE would make the server unable to read messages and break those features. So
real E2EE is an opt-in, per-room capability for teams that need the server to be blind (typically
1:1 / group DMs). When you want that, point this adapter at a Matrix homeserver and the bridged
rooms get Olm/Megolm E2EE handled by the Matrix client SDK on the FRONTEND (matrix-js-sdk);
the server stores only ciphertext for those rooms.

WHAT YOU MUST SUPPLY (env / .env) — the "bring your own infra" seam
-------------------------------------------------------------------
    LIVECHAT_MATRIX=1                         # turn the adapter on (default off → no-op)
    MATRIX_BASE_URL=https://matrix.you.com    # the Client-Server API base (Tuwunel)
    MATRIX_SERVER_NAME=you.com                # the :server half of every @user:server MXID
    MATRIX_ACCESS_TOKEN=...                   # a homeserver access token for the service account
                                              # (provision rooms / invite), OR
    MATRIX_AS_TOKEN / MATRIX_HS_TOKEN         # if running as a Matrix application-service
    MATRIX_REGISTRATION_TOKEN=...             # token-gated user creation (optional)

RUN TUWUNEL (single Rust binary + RocksDB — no Postgres/Redis), e.g. docker:
    docker run -d --name tuwunel -p 8448:8008 \
      -e TUWUNEL_SERVER_NAME=you.com \
      -e TUWUNEL_ALLOW_REGISTRATION=false \
      -e TUWUNEL_REGISTRATION_TOKEN=<token> \
      -v tuwunel_data:/var/lib/tuwunel \
      ghcr.io/matrix-construct/tuwunel:latest
Front it with a TLS reverse proxy (Caddy auto-TLS) exposing 443 + 8448, and publish the two
delegation files /.well-known/matrix/{client,server}. For a closed deployment leave federation off.

MAPPING
-------
    workspace  -> Matrix Space
    channel    -> Matrix room (preset private_chat; m.room.encryption set for E2EE rooms)
    DM / group -> Matrix room with is_direct / m.direct account-data
    member     -> m.room.member ; livechat role -> m.room.power_levels

This module is intentionally dependency-light (httpx only) and SAFE-BY-DEFAULT: every method
no-ops and returns None when LIVECHAT_MATRIX is unset, so importing it never affects the native
path. It does NOT implement the E2EE crypto itself — Olm/Megolm lives in the browser SDK; this
server-side adapter only provisions rooms / membership / power levels and relays plaintext events
for NON-encrypted bridged rooms.
"""
import os
import time
import uuid

import httpx


def enabled():
    return os.environ.get("LIVECHAT_MATRIX", "0") == "1"


class MatrixAdapter:
    def __init__(self):
        self.base = (os.environ.get("MATRIX_BASE_URL", "") or "").rstrip("/")
        self.server_name = os.environ.get("MATRIX_SERVER_NAME", "")
        self.token = os.environ.get("MATRIX_ACCESS_TOKEN", "") or os.environ.get("MATRIX_AS_TOKEN", "")

    def _ok(self):
        return enabled() and self.base and self.token

    def _headers(self):
        return {"Authorization": f"Bearer {self.token}", "Content-Type": "application/json"}

    def _url(self, path):
        return f"{self.base}/_matrix/client/v3{path}"

    # ── provisioning ─────────────────────────────────────────────────────────
    def create_room(self, name, *, is_direct=False, e2ee=False, invite_mxids=None, topic=""):
        """Create a Matrix room for a livechat channel/DM. Returns the room_id or None.
        When e2ee=True, sets the m.room.encryption state so the browser SDK negotiates Megolm and
        the server stores only ciphertext for this room."""
        if not self._ok():
            return None
        body = {
            "name": name, "topic": topic or "",
            "preset": "private_chat" if (is_direct or e2ee) else "private_chat",
            "is_direct": bool(is_direct),
            "invite": list(invite_mxids or []),
            "creation_content": {"m.federate": False},
        }
        if e2ee:
            body["initial_state"] = [{
                "type": "m.room.encryption", "state_key": "",
                "content": {"algorithm": "m.megolm.v1.aes-sha2"},
            }]
        try:
            r = httpx.post(self._url("/createRoom"), json=body, headers=self._headers(), timeout=20)
            r.raise_for_status()
            return r.json().get("room_id")
        except Exception as e:
            print("[livechat.matrix] create_room failed:", e)
            return None

    def invite(self, room_id, mxid):
        if not self._ok():
            return False
        try:
            r = httpx.post(self._url(f"/rooms/{room_id}/invite"), json={"user_id": mxid},
                           headers=self._headers(), timeout=20)
            return r.status_code < 300
        except Exception as e:
            print("[livechat.matrix] invite failed:", e)
            return False

    def send_text(self, room_id, body):
        """Relay a PLAINTEXT message into a bridged NON-encrypted room. (Encrypted rooms are sent
        by the browser SDK directly; the server never holds their plaintext.) Returns event_id."""
        if not self._ok():
            return None
        txn = uuid.uuid4().hex
        try:
            r = httpx.put(self._url(f"/rooms/{room_id}/send/m.room.message/{txn}"),
                          json={"msgtype": "m.text", "body": body},
                          headers=self._headers(), timeout=20)
            r.raise_for_status()
            return r.json().get("event_id")
        except Exception as e:
            print("[livechat.matrix] send_text failed:", e)
            return None

    def mxid(self, local_part):
        """Build a Matrix user id from a local part + the configured server name."""
        lp = "".join(c for c in (local_part or "").lower() if c.isalnum() or c in "._-=/")
        return f"@{lp}:{self.server_name}" if self.server_name else None

    def whoami(self):
        if not self._ok():
            return None
        try:
            r = httpx.get(self._url("/account/whoami"), headers=self._headers(), timeout=10)
            r.raise_for_status()
            return r.json().get("user_id")
        except Exception:
            return None


# module-level singleton (cheap; reads env each construct)
adapter = MatrixAdapter()
