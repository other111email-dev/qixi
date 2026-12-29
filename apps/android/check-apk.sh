#!/usr/bin/env bash
# What an APK says of itself (`aapt2 dump badging`, as a file): exactly the app's four permissions, and not debuggable.
#   check-apk.sh <badging.txt>    check-apk.sh --self-test: shows that it fails when it should
set -euo pipefail
WANT=$(printf 'android.permission.%s\n' CAMERA INTERNET MODIFY_AUDIO_SETTINGS RECORD_AUDIO)
check() {
  local has
  has=$(sed -n "s/^uses-permission[^:]*: name='\([^']*\)'.*/\1/p" "$1" | sort)
  # A new permission is a decision (Q0180).
  if [ "$has" != "$WANT" ]; then echo "Other permissions than agreed:"; diff <(echo "$WANT") <(echo "$has") || true; return 1; fi
  # In an if: a plain "! grep" is no failure for bash -e.
  if grep -q '^application-debuggable' "$1"; then echo "The APK is debuggable"; return 1; fi
}
if [ "${1:-}" = --self-test ]; then
  f=$(mktemp); trap 'rm -f -- "$f"' EXIT
  good() { echo "package: name='app.qixi.mobile'"; for p in $WANT; do echo "uses-permission: name='$p'"; done; }
  good > "$f"; check "$f" || { echo "self-test: a good one was refused"; exit 1; }
  { good; echo "application-debuggable"; } > "$f"; if check "$f"; then echo "self-test: a debuggable one passed"; exit 1; fi
  { good; echo "uses-permission: name='android.permission.READ_CONTACTS'"; } > "$f"; if check "$f"; then echo "self-test: one more permission passed"; exit 1; fi
  { good; echo "uses-permission-sdk-23: name='android.permission.READ_CONTACTS'"; } > "$f"; if check "$f"; then echo "self-test: one more permission of the other kind passed"; exit 1; fi
  echo "self-test passed"
else
  check "$1"; echo "permissions as agreed, not debuggable"
fi
