#!/usr/bin/env bash
# Opens the dashboard in a headless browser at the tablet's resolution and
# prints the layout self-check. Nothing appears on screen. The host must be
# running. Usage: tools/selftest.sh [url]
set -euo pipefail
URL="${1:-http://localhost:8787/}"
PROFILE="$(mktemp -d)"
trap 'rm -rf "$PROFILE"' EXIT
# The headless window loses 87 px to browser chrome, so ask for 887 to get 800.
timeout 60 google-chrome --headless=new --no-first-run --disable-gpu \
  --user-data-dir="$PROFILE" --window-size=1280,887 --hide-scrollbars \
  --virtual-time-budget=9000 --dump-dom "${URL}#selftest" 2>/dev/null |
python3 -c '
import sys, re, json, html
dom = sys.stdin.read()
m = re.search(r"<pre id=\"selftest\">(.*?)</pre>", dom, re.S)
if not m:
    sys.exit("The page did not finish its self-check.")
bad = 0
for r in json.loads(html.unescape(m.group(1))):
    problems = r.get("problems", []) + r.get("errors", [])
    bad += len(problems)
    print(("FAIL " if problems else "ok   ") + r["label"] + (": " + "; ".join(problems) if problems else ""))
    if "--verbose" in sys.argv:
        print("     ", json.dumps({k: r[k] for k in r if k not in ("label", "problems", "errors")}))
sys.exit(1 if bad else 0)
' -- "${VERBOSE:+--verbose}"
