"""The Wire agent's IDENTITY — @Vernais as a first-class chat member.

WHY A REAL `atmos_auth` USER ROW, and not a synthetic id.
`livechat/store.roster()` (store.py:1243) is EXACTLY `workspace_members ⋈ users` — nothing else
feeds it. Every identity surface in Wire resolves through that one list:

  · mention autocomplete   Composer.js:110  `[@everyone, @here].concat(roster)` filtered by name
  · mention id attachment  Composer.js:182  requires `rosterMap[id]` or the id is DROPPED
  · DM / group creation    api_routes.py:401 non-member peer → 403
  · member list            DetailsRail.js   `.filter(Boolean)` → a synthetic id is silently invisible

So a real row buys all of that for free, and a synthetic id would need a special-case branch in each.
The cost is honest and bounded: the agent shows up in Team and Settings→Members. It is excluded from
SEAT COUNTING via the `is_agent` flag (see `auth.store` callers) and rendered with an "AI" chip.

`is_agent` is a schemaless boolean on the user doc — the same pattern as `workspaces.role_permissions`
(§0z), so there is no schema migration.

LOGIN IS IMPOSSIBLE BY CONSTRUCTION. The row carries a real Argon2 hash of a 64-byte secret that is
generated, hashed, and immediately discarded — never stored, never logged, never returned. That keeps
`verify_password` on its normal path (a malformed hash string would be a different, worse failure mode)
while leaving no password that anyone, including us, can present.

ROLE. The agent is a `viewer`. It never needs to write through its own principal — every answer is
posted by the livechat layer, and any future mutation is a PROPOSE→human-clicks flow (§5.4 of the
design), so the agent never holds a write credential.

Flag: LC_AGENT_ENABLED (default 1). Off → `ensure()` provisions NOTHING and `descriptor()` reports
`enabled: false`; the frontend then renders no agent anywhere.
"""

import os
import re
import secrets
import threading

from auth import db as _auth_db
from auth import store as _auth_store
from auth.context import active_workspace_id
from auth.security import hash_password

AGENT_EMAIL = os.environ.get("LC_AGENT_EMAIL", "vernais-agent@vernais.local")
AGENT_NAME = os.environ.get("LC_AGENT_NAME", "Vernais")
# The agent's reserved avatar id. MUST match `AGENT_AVATAR_ID` in frontend/lib/avatars.js — that is
# what turns a stored id into the brand mark on every people surface in the app. Deliberately not an
# env knob: the two halves have to agree, and a deployment that changed one would silently give the
# AI a human cartoon face everywhere outside live chat.
AGENT_AVATAR_ID = "vernais"
# Sorted LONGEST-FIRST: regex alternation is first-match-wins, so `vern` listed before `vernais` would
# match the prefix and leave "ais" dangling in the stripped text.
AGENT_HANDLES = tuple(sorted(
    (h.strip().lower().lstrip("@")
     for h in os.environ.get("LC_AGENT_HANDLES", "vernais,vern,ai").split(",")
     if h.strip()),
    key=len, reverse=True,
))


def enabled():
    return os.environ.get("LC_AGENT_ENABLED", "1") == "1"


# The user row is global (one agent across the deployment); the member row is per workspace.
# Both lookups are cached because `ensure()` is called on every bootstrap.
_lock = threading.RLock()
_agent_uid = None                     # str | None
_member_ready = set()                 # workspace_ids already provisioned


def _find_agent_user():
    try:
        return _auth_store.get_user_by_email(AGENT_EMAIL)
    except Exception:
        return None


def _create_agent_user():
    """Create the row. The password is a discarded random secret — see the module docstring."""
    throwaway = secrets.token_urlsafe(64)
    u = _auth_store.create_user(AGENT_EMAIL, hash_password(throwaway), name=AGENT_NAME)
    del throwaway
    return u


def _stamp_agent_flags(uid):
    """Mark the row as an agent, pre-verify it so no verification gate ever holds it up, and give it
    its own avatar.

    THE AVATAR IS NOT COSMETIC. The agent is a real member row, so it appears in the Team table, the
    activity feed, profile cards, mention chips and calendar guests — and every one of those renders
    from `users.avatar` through the shared component in `lib/avatars`. That component is handed an
    avatar id, not a user id, so it has no way to know it is drawing the AI: with the column empty it
    fell through to the seed-derived default and invented a HUMAN CARTOON FACE for Vernais in all of
    them. `AGENT_AVATAR_ID` is a reserved id that renders the brand mark instead. It is safe to store
    on a user row because `auth/routes.py::_valid_avatar` accepts only `a1…a100` and `ph:<32 hex>`,
    so no person can set it on themselves and pose as the AI.

    Separate from creation so an EXISTING row (created before this module, or by a future migration)
    is repaired on the next call rather than left half-provisioned.
    """
    try:
        _auth_db.ac(
            "UPDATE users SET is_agent = true, email_verified = true, code_verified = true, "
            "onboarded = true, avatar = :agentav WHERE id = :id",
            {"id": uid, "agentav": AGENT_AVATAR_ID},
        )
    except Exception as e:
        print("[lc-agent] could not stamp agent flags:", e, flush=True)


def agent_user_id():
    """The agent's user id, provisioning the global user row on first call. None when disabled."""
    global _agent_uid
    if not enabled():
        return None
    if _agent_uid:
        return _agent_uid
    with _lock:
        if _agent_uid:
            return _agent_uid
        try:
            u = _find_agent_user()
            if not u:
                u = _create_agent_user()
                print(f"[lc-agent] provisioned agent user {u.get('id')} <{AGENT_EMAIL}>", flush=True)
            if not u:
                return None
            # Repair on the avatar too, not only the flag — an agent row provisioned before the
            # avatar existed is already flagged, so a flag-only check would never heal it.
            if not u.get("is_agent") or (u.get("avatar") or "") != AGENT_AVATAR_ID:
                _stamp_agent_flags(u.get("id"))
            _agent_uid = u.get("id")
            return _agent_uid
        except Exception as e:
            print("[lc-agent] agent_user_id failed:", e, flush=True)
            return None


def ensure(workspace_id=None):
    """Idempotently make the agent a member of `workspace_id` (defaults to the active workspace).

    Never raises — a livechat bootstrap must not fail because the agent could not be provisioned.
    Returns the descriptor the frontend consumes.
    """
    if not enabled():
        return {"id": "", "name": AGENT_NAME, "enabled": False}
    uid = agent_user_id()
    wid = workspace_id or active_workspace_id()
    if not uid or not wid:
        return {"id": uid or "", "name": AGENT_NAME, "enabled": bool(uid)}
    if wid not in _member_ready:
        with _lock:
            if wid not in _member_ready:
                try:
                    rows = _auth_db.aq(
                        "SELECT FROM workspace_members WHERE user_id = :u AND workspace_id = :w LIMIT 1",
                        {"u": uid, "w": wid},
                    )
                    if not rows:
                        _auth_store.add_member(uid, wid, "viewer", "agent")
                        print(f"[lc-agent] joined workspace {wid}", flush=True)
                    _member_ready.add(wid)
                except Exception as e:
                    print("[lc-agent] ensure member failed:", e, flush=True)
    return descriptor(uid)


def descriptor(uid=None):
    return {
        "id": uid or _agent_uid or "",
        "name": AGENT_NAME,
        "handles": list(AGENT_HANDLES),
        "enabled": enabled(),
    }


def is_agent_id(uid):
    return bool(uid) and uid == _agent_uid


def agent_author():
    """The author identity the agent posts under — the shape `store.create_message(author=…)` wants."""
    uid = agent_user_id()
    if not uid:
        return None
    return {"id": uid, "name": AGENT_NAME, "avatar": AGENT_AVATAR_ID}


def is_agent_user(user):
    """True for the agent's own user row. This is the predicate a SEAT/BILLING counter excludes on —
    the agent occupies a member row so mentions and DMs work, but it is not a person and must never
    consume a paid seat. Matches on the flag OR the reserved email so a row whose flag write failed is
    still not billed."""
    if not isinstance(user, dict):
        return False
    return bool(user.get("is_agent")) or (user.get("email") or "").strip().lower() == AGENT_EMAIL.lower()


# ── mention detection ─────────────────────────────────────────────────────────
# `(?<![\w@])` rejects `me@vernais` and `@@vernais`; the trailing `\b` rejects `@vernaisbot`.
_HANDLE_RX = re.compile(
    r"(?<![\w@])@(?:" + "|".join(re.escape(h) for h in AGENT_HANDLES) + r")\b",
    re.IGNORECASE,
) if AGENT_HANDLES else None


def mentions_agent(content, mention_ids=None):
    """Did this message summon the agent? TWO independent paths, OR'd.

    1. THE ID PATH — `mention_ids` contains the agent's user id, i.e. the sender picked Vernais out of
       the composer autocomplete. `computeMentions` (Composer.js:182) only emits ids that are in
       `mentionIds.current`, which is populated exclusively by picking from the dropdown.

    2. THE TEXT PATH — a word-boundary handle match on the message body. Required, not a nicety:
       hand-typing `@vernais` and pressing send ships **zero** mention ids, so path 1 alone means the
       most natural way to summon the agent silently does nothing.

    Path 2 is also the trustworthy half. `mentions[]` arrives as unauthenticated client input on
    `MessageIn`, so it must never be the ONLY trigger, and it cannot be used to suppress a trigger.
    """
    uid = _agent_uid or (agent_user_id() if enabled() else None)
    if uid and mention_ids:
        try:
            if any(str(m) == str(uid) for m in mention_ids):
                return True
        except Exception:                                     # noqa: BLE001
            pass
    if _HANDLE_RX and content:
        return bool(_HANDLE_RX.search(str(content)))
    return False


def strip_mention(content):
    """The request with the summoning handle removed, so the model reads what was actually asked
    instead of opening on its own name. Also drops a literal `@Vernais` (the rendered form of the
    autocomplete path)."""
    if not content:
        return ""
    out = str(content)
    if _HANDLE_RX:
        out = _HANDLE_RX.sub(" ", out)
    out = re.sub(r"(?<![\w@])@" + re.escape(AGENT_NAME) + r"\b", " ", out, flags=re.IGNORECASE)
    return re.sub(r"\s{2,}", " ", out).strip()


def roster_entry(uid=None):
    """The agent as a roster row. Merged into `store.roster()` so mention autocomplete, the member
    list, and DM creation all see it with no per-surface special case."""
    uid = uid or _agent_uid
    if not uid:
        return None
    return {"id": uid, "name": AGENT_NAME, "email": "", "avatar": AGENT_AVATAR_ID,
            "role": "viewer", "tag": "agent", "is_agent": True}
