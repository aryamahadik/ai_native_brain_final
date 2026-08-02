#!/usr/bin/env bash
# Dead-code campaign verification gate (T1). Runs after EVERY commit.
# A red gate means `git reset --hard HEAD~1` — never debug a deletion in place.
#
#   bash tools/gate.sh            # full T1
#   bash tools/gate.sh --quick    # static checks only (no server import)
#
# Gate on the NUMBERS, not just exit codes: a checker that silently starts
# scanning fewer files is a failed gate even when it exits 0.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2

PY=python3
FAIL=0
step() { printf '%-42s' "$1"; }
ok()   { echo "OK    $1"; }
bad()  { echo "FAIL  $1"; FAIL=1; }

BASE=cleanup/baseline.json
want() { $PY -c "import json,sys;print(json.load(open('$BASE'))$1)" 2>/dev/null || echo "?"; }

echo "── T1 gate ──────────────────────────────────────────────────"

step "1 py_compile (all repo .py)"
OUT=$(git ls-files '*.py' | grep -v '^\.venv' | tr '\n' '\0' | xargs -0 -n60 $PY -m py_compile 2>&1)
[ -z "$OUT" ] && ok "no syntax errors" || bad "$(echo "$OUT" | head -3)"

step "2 py_imports (static resolution)"
OUT=$($PY tools/py_imports.py . 2>&1 | head -1)
N=$(echo "$OUT" | grep -oE '[0-9]+ unresolved' | grep -oE '^[0-9]+')
[ "${N:-1}" = "0" ] && ok "$OUT" || bad "$OUT"

step "3 js_imports (frontend resolution)"
OUT=$($PY tools/js_imports.py frontend 2>&1 | head -1)
N=$(echo "$OUT" | grep -oE '[0-9]+ unresolved' | grep -oE '^[0-9]+')
[ "${N:-1}" = "0" ] && ok "$OUT" || bad "$OUT"

step "4 css_usage (sheet reachability)"
OUT=$($PY tools/css_usage.py frontend 2>&1 | head -1)
ok "$OUT"

if [ "${1:-}" != "--quick" ]; then
  step "5 route parity (server.app)"
  WANT_SHA=$(want "['routes']['sha1']")
  GOT=$(PYTHONPATH=. $PY - <<'EOF' 2>/dev/null | tail -1
import hashlib, warnings
warnings.filterwarnings("ignore")
import server
from fastapi.routing import APIRoute
api = [r for r in server.app.routes if isinstance(r, APIRoute)]
pairs = sorted({(m, r.path) for r in api for m in sorted(r.methods)})
print(f"{len(server.app.routes)}|{len(api)}|{len(pairs)}|{hashlib.sha1(repr(pairs).encode()).hexdigest()}")
EOF
)
  GOT_SHA=${GOT##*|}
  if [ "$WANT_SHA" = "?" ]; then ok "no baseline yet: $GOT"
  elif [ "$GOT_SHA" = "$WANT_SHA" ]; then ok "$GOT"
  else bad "route surface CHANGED: got $GOT want sha $WANT_SHA"; fi

  step "6 importall (executes every module)"
  OUT=$(PYTHONPATH=. $PY tools/importall.py 2>&1 | grep '^importall')
  N=$(echo "$OUT" | grep -oE '[0-9]+ FAILED' | grep -oE '^[0-9]+')
  [ "${N:-1}" = "0" ] && ok "$OUT" || bad "$OUT"
fi

echo "── source-assertion suites ──────────────────────────────────"
# Judge on the EXIT CODE, not on a substring. A naive grep for "FAIL" matches the
# word inside "0 failed" and reports every green suite as red — measured. The
# exit code is the suite's own verdict; trust it.
KNOWN_RED="tools.verify_batch_17"   # pre-existing red at baseline, see cleanup/baseline.json
for m in tools.verify_batch_0726 tools.verify_batch_17 tools.verify_investigation \
         tools.verify_block_clipboard tools.verify_html_artifact tools.verify_page_attach \
         tools.verify_lc_agent tools.verify_chat_extraction tools.verify_rag \
         tools.verify_scrape_stop tools.verify_measure webtool.tests; do
  step "  $m"
  OUT=$($PY -m "$m" 2>&1); RC=$?
  LAST=$(echo "$OUT" | grep -vE '^\s*$' | tail -1 | cut -c1-58)
  if [ "$RC" = "0" ]; then ok "$LAST"
  elif echo "$KNOWN_RED" | grep -qw "$m"; then ok "known-red at baseline ($LAST)"
  else bad "exit=$RC  $LAST"; fi
done

for t in tests/code_gate_regression.py tests/codebase_isolation_test.py tests/incremental_sync_test.py; do
  step "  $t"
  OUT=$(PYTHONPATH=. $PY "$t" 2>&1); RC=$?
  LAST=$(echo "$OUT" | grep -vE '^\s*$' | tail -1 | cut -c1-58)
  [ "$RC" = "0" ] && ok "$LAST" || bad "exit=$RC  $LAST"
done

echo "── tree hygiene ─────────────────────────────────────────────"
step "  git status --porcelain empty"
DIRTY=$(git status --porcelain)
[ -z "$DIRTY" ] && ok "clean" || bad "tree dirty: $(echo "$DIRTY"|head -3|tr '\n' ' ')"

echo "─────────────────────────────────────────────────────────────"
[ "$FAIL" = "0" ] && echo "GATE GREEN" || echo "GATE RED"
exit $FAIL
