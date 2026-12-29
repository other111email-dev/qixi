#!/usr/bin/env bash
# What an APK says of itself (`aapt2 dump badging`, as a file): exactly the app's four permissions, and not debuggable.
#   check-apk.sh <badging.txt>    check-apk.sh --self-test: shows that it fails when it should
#   check-apk.sh --trial <badging.txt> <apk>: the ChatGPT trial (Q0190): two permissions more, and OpenAI's own addresses in
#   it, none of the tests' made-up ones.   --made-up instead of --trial: the build for tests, the other way round.
set -euo pipefail
WANT=$(printf 'android.permission.%s\n' CAMERA INTERNET MODIFY_AUDIO_SETTINGS RECORD_AUDIO)
MORE=$(printf 'android.permission.%s\n' FOREGROUND_SERVICE FOREGROUND_SERVICE_DATA_SYNC)
check() {
  local has
  has=$(sed -n "s/^uses-permission[^:]*: name='\([^']*\)'.*/\1/p" "$1" | sort)
  # A new permission is a decision (Q0180).
  if [ "$has" != "$WANT" ]; then echo "Other permissions than agreed:"; diff <(echo "$WANT") <(echo "$has") || true; return 1; fi
  # In an if: a plain "! grep" is no failure for bash -e.
  if grep -q '^application-debuggable' "$1"; then echo "The APK is debuggable"; return 1; fi
}
# The words in an APK's code: names of hosts are in it as they are.
code() { unzip -p "$1" 'classes*.dex' | grep -aoE '(auth|api)\.openai\.com|[a-z]+\.test:[0-9]+|127\.0\.0\.1:[0-9]+|10\.0\.2\.2|localhost' | sort -u | tr '\n' ' '; }
if [ "${1:-}" = --trial ] || [ "${1:-}" = --made-up ]; then
  WANT=$(printf '%s\n%s\n' "$WANT" "$MORE" | sort)
  check "$2"
  has=$(code "$3"); [ "$1" = --trial ] && good="api.openai.com auth.openai.com " || good="other.test:7446 "
  if [ "$has" != "$good" ]; then echo "Addresses in the code: $has, not $good"; exit 1; fi
  echo "permissions as agreed, not debuggable, addresses in the code: $has"
elif [ "${1:-}" = --self-test ]; then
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
