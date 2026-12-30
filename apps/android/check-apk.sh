#!/usr/bin/env bash
# What an APK says of itself (`aapt2 dump badging`, as a file): exactly the permissions agreed on (Q0180, Q0260), and not debuggable.
#   check-apk.sh <badging.txt>    check-apk.sh --self-test: shows that it fails when it should
#   check-apk.sh --closed <manifest.txt> <apk>: no object of the app's for pages, and no place for other apps' windows in its
#   task (`aapt2 dump xmltree --file AndroidManifest.xml`)
set -euo pipefail
WANT=$(printf 'android.permission.%s\n' ACCESS_NETWORK_STATE CAMERA FOREGROUND_SERVICE FOREGROUND_SERVICE_DATA_SYNC INTERNET MODIFY_AUDIO_SETTINGS POST_NOTIFICATIONS RECEIVE_BOOT_COMPLETED RECORD_AUDIO)
check() {
  local has
  has=$(sed -n "s/^uses-permission[^:]*: name='\([^']*\)'.*/\1/p" "$1" | sort)
  # A new permission is a decision (Q0180).
  if [ "$has" != "$WANT" ]; then echo "Other permissions than agreed:"; diff <(echo "$WANT") <(echo "$has") || true; return 1; fi
  # In an if: a plain "! grep" is no failure for bash -e.
  if grep -q '^application-debuggable' "$1"; then echo "The APK is debuggable"; return 1; fi
}
# The names of the methods an APK's code calls are in it as they are.
closed() {
  local has
  if ! grep -q ':taskAffinity([^)]*)=""' "$1"; then echo "The window has a task affinity"; return 1; fi
  # One thing of the app is open to other apps: its window.
  if [ "$(grep -c ':exported([^)]*)=true' "$1" || true)" != 1 ]; then echo "Not just the window is open to other apps"; return 1; fi
  has=$(grep -aoE 'addJavascriptInterface|addWebMessageListener|createWebMessageChannel|setWebContentsDebuggingEnabled' "$2" | sort -u | tr '\n' ' ' || true)
  if [ -n "$has" ]; then echo "The code has a way into pages: $has"; return 1; fi
  if ! grep -aq shouldOverrideUrlLoading "$2"; then echo "That isn't the app's code"; return 1; fi
}
if [ "${1:-}" = --closed ]; then
  code=$(mktemp); trap 'rm -f -- "$code"' EXIT
  unzip -p "$3" 'classes*.dex' > "$code"
  closed "$2" "$code"
  echo "no object for pages, no task affinity"
elif [ "${1:-}" = --self-test ]; then
  f=$(mktemp); trap 'rm -f -- "$f"' EXIT
  good() { echo "package: name='app.qixi.mobile'"; for p in $WANT; do echo "uses-permission: name='$p'"; done; }
  good > "$f"; check "$f" || { echo "self-test: a good one was refused"; exit 1; }
  { good; echo "application-debuggable"; } > "$f"; if check "$f"; then echo "self-test: a debuggable one passed"; exit 1; fi
  { good; echo "uses-permission: name='android.permission.READ_CONTACTS'"; } > "$f"; if check "$f"; then echo "self-test: one more permission passed"; exit 1; fi
  { good; echo "uses-permission-sdk-23: name='android.permission.READ_CONTACTS'"; } > "$f"; if check "$f"; then echo "self-test: one more permission of the other kind passed"; exit 1; fi
  m=$(mktemp); trap 'rm -f -- "$f" "$m"' EXIT
  echo 'A: http://schemas.android.com/apk/res/android:taskAffinity(0x01010012)="" (Raw: "")' > "$m"; echo 'A: http://schemas.android.com/apk/res/android:exported(0x01010010)=true' >> "$m"; echo shouldOverrideUrlLoading > "$f"
  closed "$m" "$f" || { echo "self-test: good code was refused"; exit 1; }
  echo addJavascriptInterface >> "$f"; if closed "$m" "$f"; then echo "self-test: an object for pages passed"; exit 1; fi
  echo shouldOverrideUrlLoading > "$f"; echo 'A: launchMode=2' > "$m"; if closed "$m" "$f"; then echo "self-test: a task affinity passed"; exit 1; fi
  { for i in 1 2; do echo 'A: android:exported(0x01010010)=true'; done; echo 'A: android:taskAffinity(0x01010012)=""'; } > "$m"; if closed "$m" "$f"; then echo "self-test: a second open part passed"; exit 1; fi
  echo "self-test passed"
else
  check "$1"; echo "permissions as agreed, not debuggable"
fi
