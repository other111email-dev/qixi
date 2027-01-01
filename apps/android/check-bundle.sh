#!/usr/bin/env bash
# The file for Google Play (an App Bundle, Q0410), held to the same rules as the APK (check-apk.sh) and to being the same app.
#   check-bundle.sh <aapt2> <bundle.aab> <app.apk>    check-bundle.sh --self-test: that it refuses what is no plain bundle
#
# A bundle keeps its manifest and resources in another form (protobuf), which aapt2 reads only as an APK. So the one part
# there is becomes such an APK, aapt2 turns it into an ordinary one, and that is what the checks see. Nothing is downloaded.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d); trap 'rm -rf -- "$tmp"' EXIT

# One part, "base", and no programs for a processor: the app is Java alone.
parts() {
  local names odd
  names=$(unzip -Z1 "$1") || { echo "That is no bundle"; return 1; }
  odd=$(grep -vE '^(base/|BUNDLE-METADATA/|META-INF/|BundleConfig\.pb$)' <<< "$names" || true)
  if [ -n "$odd" ]; then echo "Parts nobody agreed on:"; echo "$odd"; return 1; fi
  if grep -q '^base/lib/' <<< "$names"; then echo "Programs for a processor are in it"; return 1; fi
  for f in BundleConfig.pb base/manifest/AndroidManifest.xml base/resources.pb base/dex/classes.dex; do
    grep -qxF "$f" <<< "$names" || { echo "$f isn't in it"; return 1; }
  done
}
# What the app says of itself: name, numbers, Android versions, permissions, what a phone has to have.
says() { grep -E "^(package:|(min|target|max)?[sS]dkVersion:|uses-)" "$1" | sort; }

if [ "${1:-}" = --self-test ]; then
  mkdir -p "$tmp/good/base/"{manifest,dex} && cd "$tmp/good"
  touch BundleConfig.pb base/manifest/AndroidManifest.xml base/resources.pb base/dex/classes.dex
  zip -qr ../good.aab . && parts "$tmp/good.aab" || { echo "self-test: a good one was refused"; exit 1; }
  mkdir -p other/dex && touch other/dex/classes.dex && zip -qr ../more.aab . && rm -r other
  if parts "$tmp/more.aab"; then echo "self-test: a second part passed"; exit 1; fi
  mkdir -p base/lib/x86_64 && touch base/lib/x86_64/x.so && zip -qr ../lib.aab . && rm -r base/lib
  if parts "$tmp/lib.aab"; then echo "self-test: a program for a processor passed"; exit 1; fi
  rm base/manifest/AndroidManifest.xml && zip -qr ../less.aab .
  if parts "$tmp/less.aab"; then echo "self-test: one without a manifest passed"; exit 1; fi
  echo "self-test passed"
  exit
fi

aapt2=$1 bundle=$(realpath "$2") apk=$(realpath "$3")
parts "$bundle"
mkdir "$tmp/open" "$tmp/proto"
unzip -q "$bundle" 'base/*' -d "$tmp/open"
cp "$tmp/open/base/manifest/AndroidManifest.xml" "$tmp/open/base/resources.pb" "$tmp/open/base/dex/"*.dex "$tmp/proto/"
[ ! -d "$tmp/open/base/res" ] || cp -r "$tmp/open/base/res" "$tmp/proto/"
(cd "$tmp/proto" && zip -qr "$tmp/proto.apk" .)
"$aapt2" convert --output-format binary -o "$tmp/bundle.apk" "$tmp/proto.apk"
"$aapt2" dump badging "$tmp/bundle.apk" > "$tmp/bundle.txt"
"$aapt2" dump badging "$apk" > "$tmp/apk.txt"
"$here/check-apk.sh" "$tmp/bundle.txt"
"$aapt2" dump xmltree --file AndroidManifest.xml "$tmp/bundle.apk" > "$tmp/manifest.txt"
"$here/check-apk.sh" --closed "$tmp/manifest.txt" "$tmp/bundle.apk"
[ -n "$(says "$tmp/apk.txt")" ] || { echo "The APK says nothing of itself"; exit 1; }
diff <(says "$tmp/apk.txt") <(says "$tmp/bundle.txt") || { echo "The bundle and the APK aren't the same app"; exit 1; }
echo "the bundle is the same app as the APK"
