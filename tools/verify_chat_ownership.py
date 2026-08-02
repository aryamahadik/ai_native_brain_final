"""Gate: a chat thread's owner is identified by ID, never by a profile snapshot.

WHY THIS EXISTS. `_chat_uid()` used to return `auth.context.active_user()` — the whole user record —
and that value was both STORED on every conversation and COMPARED against on every read. A user
record is mutable: it carries `avatar`, `title`, `bio` and `last_login_at`. So the identity a thread
was filed under changed every time the person signed in, and `stored == current` went false for
everything they had ever written. On the live workspace that was 107 threads filed under FIVE
different snapshots of one account; a deploy forces a fresh login, and the entire sidebar read as
empty. The data was never lost — it was unreachable.

The rules below are what stops that shape coming back:
  1. `_chat_uid()` must not hand out the user record.
  2. Every ownership comparison must go through `_uid_of`, which reduces any shape to an id.
  3. `_uid_of` must keep reading the LEGACY whole-record shape, or threads written before the fix
     become unreachable again the moment someone drops the compatibility path.
  4. None must survive as None: `_chat_uid()` returning None means UNSCOPED (no gate at all), and
     collapsing it to '' would silently apply an owner filter that matches nothing.

Run: python3 -m tools.verify_chat_ownership      (no LLM, no DB, no network)
"""
import ast
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SERVER = ROOT / "server.py"

_ok = _fail = 0


def check(label, cond, detail=""):
    global _ok, _fail
    if cond:
        _ok += 1
        print(f"  ok    {label}")
    else:
        _fail += 1
        print(f"  FAIL  {label}" + (f"\n          {detail}" if detail else ""))


def _fn_src(src, name):
    tree = ast.parse(src)
    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name == name:
            return ast.get_source_segment(src, node) or ""
    return ""


def main():
    src = SERVER.read_text()

    print("\nG1  the identity is an id, not a user record")
    chat_uid = _fn_src(src, "_chat_uid")
    check("_chat_uid exists", bool(chat_uid))
    check("_chat_uid does NOT return active_user() directly",
          not re.search(r"return\s+_auth_ctx\.active_user\(\)", chat_uid),
          "returning the user record is the bug: it changes on every login (last_login_at).")
    check("_chat_uid reduces it through _uid_of", "_uid_of(" in chat_uid)

    print("\nG2  _uid_of accepts every shape that exists in the data")
    ns = {}
    uid_of_src = _fn_src(src, "_uid_of")
    check("_uid_of exists", bool(uid_of_src))
    exec(uid_of_src, ns)
    f = ns.get("_uid_of")
    cases = [
        ("a plain id",                       "abc",                      "abc"),
        ("a user record",                    {"id": "abc", "name": "n"}, "abc"),
        ("the legacy whole-record user_id",  {"id": "abc", "avatar": "a9", "last_login_at": "x"}, "abc"),
        ("a row keyed user_id",              {"user_id": "abc"},         "abc"),
        ("surrounding whitespace",           "  abc  ",                  "abc"),
        ("no owner (None)",                  None,                       None),
        ("no owner (empty string)",          "",                         None),
        ("no owner (empty dict)",            {},                         None),
    ]
    for label, given, want in cases:
        check(f"_uid_of({label}) -> {want!r}", f(given) == want, f"got {f(given)!r}")

    print("\nG3  the SAME account resolves identically across profile edits")
    base = {"id": "u1", "email": "a@b.c", "name": "A", "avatar": "a2",
            "title": "eng", "bio": "x", "last_login_at": "2026-01-01T00:00:00"}
    drifted = dict(base, avatar="a9", title="pm", bio="y",
                   last_login_at="2026-08-02T02:00:00")   # a re-login + a profile edit
    check("a re-login does not change the identity", f(base) == f(drifted) == "u1",
          "this is the exact drift that emptied the sidebar")
    check("a different account still differs", f(dict(base, id="u2")) != f(base))

    print("\nG4  no ownership comparison bypasses _uid_of")
    raw = [(i, l.strip()) for i, l in enumerate(src.split("\n"), 1)
           if "user_id" in l and "==" in l and "_uid" in l and "_uid_of" not in l]
    check("no raw `user_id == uid` comparisons remain", not raw,
          "; ".join(f"line {i}: {l[:80]}" for i, l in raw))
    for fn in ("_thread_owned", "list_threads"):
        body = _fn_src(src, fn)
        check(f"{fn} compares through _uid_of", "_uid_of(" in body, f"{fn} still compares raw values")

    print("\n" + "=" * 70)
    print(f"{_ok} passed, {_fail} failed")
    print("=" * 70)
    return 1 if _fail else 0


if __name__ == "__main__":
    sys.exit(main())
