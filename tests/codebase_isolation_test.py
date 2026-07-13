"""Focused security regression checks for temporary codebase analysis storage.

Run from the repository root:
    PYTHONPATH=. python3 tests/codebase_isolation_test.py

No network, model, database, or clone is needed.  These prove the capability boundary that matters:
there is no local fallback, repository authority is exact, and one user's temporary checkout cannot be
resolved from another user's scope.
"""
import os
import shutil
import tempfile
import time

from agentloop import tools_code as tc
from iam import authz


def check(label, condition):
    print(f"  [{'PASS' if condition else 'FAIL'}] {label}")
    return bool(condition)


def main():
    failures = 0
    failures += not check("codebase permission is catalogued", "codebase.analyze" in authz.PERMISSION_KEYS
                          and "codebase.manage" in authz.PERMISSION_KEYS)
    failures += not check("Power seats cannot retain code analysis", "codebase.analyze" not in
                          authz.apply_seat_ceiling({"codebase.analyze", "codebase.manage"}, "power"))
    # Registry membership is not authorization. Simulate a malicious provider emitting a structured call to
    # a registered tool that was NOT offered for this turn; the loop must block it before its handler runs.
    from agentloop import loop, registry
    ran = {"denied": False}
    def denied_handler(_args, _trace):
        ran["denied"] = True
        yield ("__result__", "should not run")
    registry.register("_test_denied_code_tool", description="test", parameters={"type": "object", "properties": {}},
                      handler=denied_handler)
    original_stream = loop.providers.stream_turn_nvidia
    turns = {"n": 0}
    def fake_stream(_spec, _messages, tools=None, tool_choice="auto", light=False):
        turns["n"] += 1
        if turns["n"] == 1:
            yield "tool_calls", [{"id": "x", "name": "_test_denied_code_tool", "arguments": "{}"}]
        else:
            yield "content", "done"
    loop.providers.stream_turn_nvidia = fake_stream
    try:
        list(loop.run({"provider": "nvidia"}, [{"role": "user", "content": "test"}], tool_names=[]))
        failures += not check("unexposed registered tool is blocked", not ran["denied"])
    finally:
        loop.providers.stream_turn_nvidia = original_stream
    # No authenticated checkout must never become the server application's cwd/source tree.
    failures += not check("no local/server fallback", tc._active_root() is None)

    store_root = tempfile.mkdtemp(prefix="atmos-codebase-test-")
    original_repos_dir = tc.REPOS_DIR
    tc.REPOS_DIR = store_root
    temp = None
    try:
        with tc.analysis_scope(workspace_id="w-a", user_id="u-a", thread_id="t-a",
                               allowed_urls=["https://github.com/acme/product"], github_repo="acme/product"):
            key = tc._scope_key()
            temp = os.path.join(store_root, key, "repo")
            os.makedirs(temp, exist_ok=True)
            tc._ACTIVE_REPOS[key] = {"root": temp, "expires_at": time.time() + 60,
                                     "url": "https://github.com/acme/product"}
            failures += not check("explicit URL is authorized", tc._scope_allows_url("https://github.com/acme/product")
                                  == "https://github.com/acme/product")
            failures += not check("model-invented URL is refused", not tc._scope_allows_url("https://github.com/other/repo"))
            failures += not check("owner scope resolves only its checkout", tc._active_root() == temp)

        with tc.analysis_scope(workspace_id="w-b", user_id="u-b", thread_id="t-a",
                               allowed_urls=["https://github.com/acme/product"]):
            failures += not check("other user cannot resolve first user's checkout", tc._active_root() is None)

        with tc.analysis_scope(workspace_id="w-a", user_id="u-a", thread_id="t-a",
                               allowed_urls=["https://github.com/acme/product"]):
            key = tc._scope_key()
            from brain.code import index as code_index
            idx = code_index.get_index(temp)
            os.makedirs(idx.cache, exist_ok=True)
            with open(os.path.join(idx.cache, "retention-test"), "w", encoding="utf-8") as f:
                f.write("source-derived cache")
            tc._ACTIVE_REPOS[key] = {"root": temp, "expires_at": time.time() - 1,
                                     "url": "https://github.com/acme/product"}
            failures += not check("expired checkout is unavailable", tc._active_root() is None)
            failures += not check("expired checkout is deleted", not os.path.exists(temp))
            failures += not check("expired semantic index is deleted", not os.path.exists(idx.cache))
    finally:
        tc.REPOS_DIR = original_repos_dir
        shutil.rmtree(store_root, ignore_errors=True)
        tc._ACTIVE_REPOS.clear()

    print(f"\n{'ALL PASS' if not failures else f'{failures} FAILED'} — codebase authority remains explicit, user-scoped and temporary.")
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
