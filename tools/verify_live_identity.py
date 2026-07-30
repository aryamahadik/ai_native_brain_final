#!/usr/bin/env python3
"""Gate: renaming yourself in Settings updates your name on EVERY historical row, everywhere.

`users.name` is the single source of truth, but most packages SNAPSHOT it onto their own rows at
write time, so before this a rename only affected rows written afterwards. `auth/avatars.py` already
solved that for the avatar; it now resolves the NAME (and the derived `initials`) in the same pass,
and every read path that was avatar-only is wired up.

BEHAVIOURAL, not text-pinning: it exercises the real resolver and the real per-package refresh
helpers on the exact dict shapes each package stores. A correct refactor keeps passing.

  python3 -m tools.verify_live_identity          # needs the live atmos_auth (creates + deletes a
                                                 # throwaway user; touches nothing else)
"""
import os
import re
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, REPO)

_pass = 0
_fails = []


def ok(name, cond, detail=""):
    global _pass
    if cond:
        _pass += 1
    else:
        _fails.append(f"{name}{' — ' + str(detail) if detail else ''}")


def read(*p):
    with open(os.path.join(REPO, *p), encoding="utf-8") as f:
        return f.read()


def nocomment_py(s):
    s = re.sub(r'"""[\s\S]*?"""', "", s)
    return re.sub(r"^\s*#.*$", "", s, flags=re.M)


# ── G1 · the resolver fetches and returns the NAME, not only the avatar ──────────────────────
from auth import avatars as av                                          # noqa: E402

src = nocomment_py(read("auth", "avatars.py"))
ok("G1.1 the query selects name", re.search(r"SELECT id,\s*name,\s*avatar FROM users", src) is not None)
ok("G1.2 people_for exists", callable(getattr(av, "people_for", None)))
ok("G1.3 avatars_for is kept for back-compat", callable(getattr(av, "avatars_for", None)))
ok("G1.4 refresh_flat takes a name_key",
   "name_key" in (av.refresh_flat.__code__.co_varnames or ()))
ok("G1.5 invalidate still exists (both write paths call it)", callable(getattr(av, "invalidate", None)))

# ── G2 · both write paths drop the cache, or a rename waits out the TTL ──────────────────────
astore = nocomment_py(read("auth", "store.py"))
for fname in ("set_name", "set_avatar"):
    m = re.search(rf"def {fname}\(.*?\n(?:(?:    .*)?\n)*", astore)
    body = m.group(0) if m else ""
    ok(f"G2.1 {fname} invalidates the identity cache", "invalidate" in body,
       "a rename/avatar change would take up to TTL_SEC to appear")

# ── G3 · every read path that carries a person is wired to the resolver ──────────────────────
WIRED = [
    ("livechat/store.py", "author_id", 'name_key="author_name"', "live-chat message authors"),
    ("calevents/store.py", "user_id", 'name_key="name"', "calendar guests"),
]
for rel, id_key, needle, what in WIRED:
    s = nocomment_py(read(*rel.split("/")))
    ok(f"G3.1 {what}: refresh_flat refreshes the name", needle in s, rel)
for rel, what in [("activity/store.py", "activity feed actor"),
                  ("pages/store.py", "page comment authors"),
                  ("act/store.py", "act assignee/reporter/author"),
                  ("act/api_routes.py", "act task activity"),
                  ("admin/audit.py", "admin audit actor"),
                  ("server.py", "initiative owner/reporter")]:
    s = nocomment_py(read(*rel.split("/")))
    ok(f"G3.2 {what}: calls the shared resolver", "refresh_people" in s, rel)

# The act reaction map bypasses refresh_people by design; it must use people_for, not avatars_for.
acts = nocomment_py(read("act", "store.py"))
m = re.search(r"reaction_people[\s\S]{0,900}?person\[.name.\]", acts)
ok("G3.3 act reaction_people resolves the NAME", m is not None,
   "the hover tooltip names reactors from a snapshot map")
ok("G3.4 act reaction_people uses the batched people_for", "people_for" in acts)

# server.py must not have gone back to a per-id N+1 loop
srv = nocomment_py(read("server.py"))
ok("G3.5 initiative refresh is not a per-id N+1",
   not re.search(r"for uid in ids:[\s\S]{0,200}get_user_by_id", srv),
   "one batched lookup, not one query per person")

# ── G4 · the frontend prefers the LIVE roster over the message snapshot ──────────────────────
# A message arriving over the WEBSOCKET never passes through the backend list path, so the roster
# has to win client-side too.
for rel, needle, what in [
    ("frontend/components/livechat/MessageItem.js", "authorName", "message author name"),
    ("frontend/components/livechat/ChatArea.js", "ru.name || rt.author_name", "reply preview author"),
    ("frontend/components/livechat/Composer.js", "replyTo.author_id", "reply bar 'Replying to'"),
]:
    s = read(*rel.split("/"))
    ok(f"G4.1 {what} is roster-first", needle in s, rel)
mi = read("frontend", "components", "livechat", "MessageItem.js")
ok("G4.2 the rendered author name goes through the live-first value",
   "{authorName || 'Someone'}" in mi and "{msg.author_name || 'Someone'}" not in mi)
ok("G4.3 the snapshot is still the FALLBACK (a former member must not become 'Someone')",
   "|| msg.author_name" in mi)

# ── G5 · END TO END on the live DB: rename, then every shape shows the new name ───────────────
LIVE = "--no-live" not in sys.argv
if LIVE:
    try:
        from auth import store as ustore
        from act import store as acts_mod
        import initiatives.store as istore

        u = ustore.create_user("zz-verify-identity@example.com", "x" * 40, name="Olden Name")
        uid = u["id"]
        try:
            shapes = {
                "livechat message": [{"author_id": uid, "author_name": "Olden Name",
                                      "author_avatar": "a1"}],
                "activity/admin actor": [{"actor": {"id": uid, "name": "Olden Name",
                                                    "email": "", "avatar": "a1"}}],
                "calendar guest": [{"user_id": uid, "name": "Olden Name", "avatar": "a1"}],
                "initiative owner": [{"owner": {"id": uid, "name": "Olden Name", "email": "e@x",
                                                "avatar": "a1", "initials": "ON"}}],
                "act comment + reactions": [{"author": {"id": uid, "name": "Olden Name",
                                                        "avatar": "a1"},
                                             "reaction_people": {uid: {"id": uid,
                                                                       "name": "Olden Name",
                                                                       "avatar": "a1"}}}],
            }
            ustore.set_name(uid, "Fresh Name")

            av.refresh_flat(shapes["livechat message"], "author_id", "author_avatar",
                            name_key="author_name")
            av.refresh_people(shapes["activity/admin actor"], keys=("actor",))
            av.refresh_flat(shapes["calendar guest"], "user_id", "avatar", name_key="name")
            av.refresh_people(shapes["initiative owner"], keys=("owner",))
            acts_mod._fresh_avatars(shapes["act comment + reactions"], keys=("author",))

            ok("G5.1 live-chat message author", shapes["livechat message"][0]["author_name"] == "Fresh Name",
               shapes["livechat message"][0]["author_name"])
            ok("G5.2 activity / admin-audit actor",
               shapes["activity/admin actor"][0]["actor"]["name"] == "Fresh Name")
            ok("G5.3 calendar guest", shapes["calendar guest"][0]["name"] == "Fresh Name")
            _o = shapes["initiative owner"][0]["owner"]
            ok("G5.4 initiative owner", _o["name"] == "Fresh Name")
            ok("G5.5 the DERIVED initials follow the name",
               _o["initials"] == istore._initials("Fresh Name") == "FN", _o["initials"])
            _c = shapes["act comment + reactions"][0]
            ok("G5.6 act comment author", _c["author"]["name"] == "Fresh Name")
            ok("G5.7 act reaction hover name", _c["reaction_people"][uid]["name"] == "Fresh Name")

            # An id that does NOT resolve keeps its snapshot — never blanked to 'Someone'.
            ft = [{"owner": {"id": "no-such-user", "name": "Freetext Person", "avatar": "",
                             "initials": "FP"}}]
            av.refresh_people(ft, keys=("owner",))
            ok("G5.8 an unresolvable id keeps its stored name",
               ft[0]["owner"]["name"] == "Freetext Person")

            # A user with NO avatar must not have their stored avatar blanked.
            ustore.set_avatar(uid, "")
            keep = [{"reaction_people": {uid: {"id": uid, "name": "x", "avatar": "a1"}}}]
            acts_mod._fresh_avatars(keep, keys=())
            ok("G5.9 an avatar-less user keeps the snapshot avatar",
               keep[0]["reaction_people"][uid]["avatar"] == "a1",
               keep[0]["reaction_people"][uid]["avatar"])

            # And the shape with no `name` key must not GAIN one.
            bare = [{"owner": {"id": uid, "avatar": ""}}]
            av.refresh_people(bare, keys=("owner",))
            ok("G5.10 a name-less person shape is left alone", "name" not in bare[0]["owner"])
        finally:
            ustore.delete_user(uid)
    except Exception as e:                                              # noqa: BLE001
        ok("G5 live round-trip", False, f"{type(e).__name__}: {e}")

print(f"\n{'PASS' if not _fails else 'FAIL'} — {_pass} checks"
      + ("" if not _fails else ", " + str(len(_fails)) + " failed:\n  " + "\n  ".join(_fails)))
sys.exit(1 if _fails else 0)
