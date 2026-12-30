#!/usr/bin/env bash
# What a built Qixi.app says of itself and has in it (Q0310): the questions agreed on and no other, https only, and no way
# into pages. On a Mac: check-app.sh <Qixi.app>. As apps/android/check-apk.sh.
set -euo pipefail
app=$1; fail() { echo "$1"; exit 1; }
all=$(plutil -convert json -o - "$app/Info.plist")
has=$(grep -oE '"NS[A-Za-z]*UsageDescription"' <<<"$all" | sort | tr -d '"' | tr '\n' ' ' || true)
[ "$has" = "NSCameraUsageDescription NSMicrophoneUsageDescription " ] || fail "It asks for something else than agreed: $has"   # a new one is a decision
for no in NSAppTransportSecurity CFBundleURLTypes UIBackgroundModes WKAppBoundDomains UIFileSharingEnabled; do
  if grep -q "\"$no\"" <<<"$all"; then fail "Info.plist has $no"; fi
done
[ "$(plutil -extract CFBundleIdentifier raw "$app/Info.plist")" = app.qixi.mobile ] || fail "Another app's id"
[ -f "$app/PrivacyInfo.xcprivacy" ] || fail "PrivacyInfo.xcprivacy is missing"
[ -f "$app/Assets.car" ] || fail "The icon is missing"
[ ! -d "$app/Frameworks" ] || [ -z "$(ls "$app/Frameworks")" ] || fail "It brings frameworks of others"
# The names of the methods that the code calls are in it as they are.
grep -aq requestMediaCapturePermissionForOrigin "$app/Qixi" || fail "That isn't the app's code"
for no in addScriptMessageHandler addUserScript setInspectable setURLSchemeHandler; do
  if grep -aq "$no" "$app/Qixi"; then fail "The code has $no"; fi
done
# In the code as written: what is built names every method that a web view's helper could have.
if grep -rq URLAuthenticationChallenge "$(dirname "$0")/src"; then fail "It decides about certificates itself"; fi
echo "two questions, https only, nothing of the app's in pages, no code of others"
