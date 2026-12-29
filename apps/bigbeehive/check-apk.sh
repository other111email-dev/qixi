#!/usr/bin/env bash
# What BigBeehive's APK says of itself (`aapt2 dump badging`, as a file): exactly its two permissions, not debuggable, its own id.
#   check-apk.sh <badging.txt>    check-apk.sh --self-test: shows that it fails when it should
set -euo pipefail
WANT=$(printf 'android.permission.%s\n' INTERNET POST_NOTIFICATIONS)
check() {
  local has
  has=$(sed -n "s/^uses-permission[^:]*: name='\([^']*\)'.*/\1/p" "$1" | sort)
  if [ "$has" != "$WANT" ]; then echo "Other permissions than agreed (Q0200):"; diff <(echo "$WANT") <(echo "$has") || true; return 1; fi
  if grep -q '^application-debuggable' "$1"; then echo "The APK is debuggable"; return 1; fi
  if ! grep -q "^package: name='app.qixi.bigbeehive' " "$1"; then echo "Not BigBeehive"; return 1; fi
}
if [ "${1:-}" = --self-test ]; then
  f=$(mktemp); trap 'rm -f -- "$f"' EXIT
  good() { echo "package: name='${1:-app.qixi.bigbeehive}' versionCode='1'"; for p in $WANT; do echo "uses-permission: name='$p'"; done; }
  good > "$f"; check "$f" || { echo "self-test: a good one was refused"; exit 1; }
  { good; echo "application-debuggable"; } > "$f"; if check "$f"; then echo "self-test: a debuggable one passed"; exit 1; fi
  { good; echo "uses-permission-sdk-23: name='android.permission.READ_SMS'"; } > "$f"; if check "$f"; then echo "self-test: one more permission passed"; exit 1; fi
  good app.qixi.madeup > "$f"; if check "$f"; then echo "self-test: the made-up app passed"; exit 1; fi
  echo "self-test passed"
else
  check "$1"; echo "permissions as agreed, not debuggable"
fi
