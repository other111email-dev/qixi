#!/usr/bin/env bash
# Signs the file for Google Play with the owner's upload key (Q0410, PLAY.md). Only this meets the key: no Gradle, no plugin.
#   sign-bundle.sh <unsigned.aab> <signed.aab>    sign-bundle.sh --unsign <bundle.aab>: takes a signature away
#   sign-bundle.sh --self-test: with a key made here and thrown away
# From the environment: QIXI_UPLOAD_KEY (the key's file as base64) and QIXI_UPLOAD_PASSWORD. Neither is printed, given as an
# argument, or left on the disk. The key inside is called "upload".
set -euo pipefail
umask 077
java=${JAVA_HOME:+$JAVA_HOME/bin/}
tmp=$(mktemp -d); trap 'rm -rf -- "$tmp"' EXIT
self=$(realpath "$0")
keytool() { command "${java}keytool" -J-Duser.language=en "$@"; }
jarsigner() { "${java}java" -Duser.language=en -m jdk.jartool/sun.security.tools.jarsigner.Main "$@"; }
SIGNS='^META-INF/([^/]+\.(SF|RSA|DSA|EC)|MANIFEST\.MF)$'
# Everything in it but a signature: size, sum and name.
inside() { unzip -v "$1" | awk 'NF==8 && $7 ~ /^[0-9a-f]{8}$/ { print $1, $7, $8 }' | grep -vE ' META-INF/([^/]+\.(SF|RSA|DSA|EC)|MANIFEST\.MF)$' | grep -vE ' META-INF/$' | sort; }
unsign() {
  local had
  had=$(unzip -Z1 "$1" | grep -E "$SIGNS" || true)
  [ -z "$had" ] || zip -qd "$1" $had
}
print256() { sed -n 's/^[[:space:]]*SHA256: *//p' | head -1; }

sign() {
  local in=$1 out=$2 key=$tmp/upload.p12 want has said
  [ -n "${QIXI_UPLOAD_KEY:-}" ] && [ -n "${QIXI_UPLOAD_PASSWORD:-}" ] || { echo "The key or its password is missing"; return 1; }
  export QIXI_UPLOAD_PASSWORD
  base64 -d <<< "$QIXI_UPLOAD_KEY" > "$key" 2>/dev/null || { echo "QIXI_UPLOAD_KEY isn't base64: copy it again"; return 1; }
  said=$(keytool -list -v -keystore "$key" -storepass:env QIXI_UPLOAD_PASSWORD -alias upload 2>/dev/null) || { echo "The key can't be opened: another password, or none in it called \"upload\""; return 1; }
  # What Google asks: RSA, 2048 bits or more.
  [[ "$said" =~ ([0-9]+)-bit\ RSA ]] && [ "${BASH_REMATCH[1]}" -ge 2048 ] || { echo "Google Play takes an RSA key of 2048 bits or more, and this is another"; return 1; }
  want=$(print256 <<< "$said")
  cp "$in" "$tmp/signed.aab"
  unsign "$tmp/signed.aab"
  jarsigner -keystore "$key" -storepass:env QIXI_UPLOAD_PASSWORD -sigalg SHA256withRSA -digestalg SHA-256 "$tmp/signed.aab" upload > "$tmp/said" 2>&1 || { echo "Signing didn't work"; return 1; }
  rm -f -- "$key"
  said=$(jarsigner -verify "$tmp/signed.aab" 2>&1) || true
  grep -q '^jar verified\.' <<< "$said" && ! grep -qi 'unsigned entries' <<< "$said" || { echo "The signature doesn't hold"; return 1; }
  has=$(keytool -printcert -jarfile "$tmp/signed.aab" | print256)
  [ -n "$want" ] && [ "$has" = "$want" ] || { echo "It is signed with another key"; return 1; }
  [ -n "$(inside "$in")" ] && [ "$(inside "$in")" = "$(inside "$tmp/signed.aab")" ] || { echo "Signing changed what is in it"; return 1; }
  cp "$tmp/signed.aab" "$out" && chmod 644 "$out"
  echo "Signed. The upload key's fingerprint (no secret, Play Console shows the same), SHA-256: $has"
}

case "${1:-}" in
--unsign) unsign "$2" ;;
--self-test)
  mkdir "$tmp/in" && echo one > "$tmp/in/BundleConfig.pb" && mkdir -p "$tmp/in/base/dex" && echo two > "$tmp/in/base/dex/classes.dex"
  (cd "$tmp/in" && zip -qr "$tmp/in.aab" .)
  export QIXI_UPLOAD_PASSWORD=made-up-password
  made() { rm -f "$tmp/k"; keytool -genkeypair -storetype PKCS12 -keystore "$tmp/k" -storepass "${4:-$QIXI_UPLOAD_PASSWORD}" -alias "$1" -keyalg "$2" $3 -validity 30 -dname "CN=Self-test" 2>/dev/null; base64 -w0 "$tmp/k"; }
  good=$(made upload RSA "-keysize 2048") second=$(made upload RSA "-keysize 2048")
  no() { if QIXI_UPLOAD_KEY=$2 bash "$self" "$tmp/in.aab" "$tmp/no.aab" > "$tmp/no" 2>&1; then echo "self-test: $1 passed"; exit 1; fi; [ ! -e "$tmp/no.aab" ] || { echo "self-test: $1 left a file"; exit 1; }; }
  no "no key" ""; no "no base64" "%%%"; no "another file" "$(base64 -w0 "$tmp/in.aab")"
  no "another password" "$(made upload RSA "-keysize 2048" other-password)"
  no "another name" "$(made qixi RSA "-keysize 2048")"
  no "a short key" "$(made upload RSA "-keysize 1024")"
  no "another kind" "$(made upload EC "-groupname secp256r1")"
  said=$(QIXI_UPLOAD_KEY=$good bash "$self" "$tmp/in.aab" "$tmp/out.aab") || { echo "self-test: a good key was refused: $said"; exit 1; }
  # What a throwaway key signed before is signed anew, with the one key only.
  again=$(QIXI_UPLOAD_KEY=$second bash "$self" "$tmp/out.aab" "$tmp/again.aab") || { echo "self-test: signing anew failed: $again"; exit 1; }
  [ "$(unzip -Z1 "$tmp/again.aab" | grep -cE '\.RSA$')" = 1 ] && [ "$said" != "$again" ] || { echo "self-test: the old signature stayed"; exit 1; }
  if grep -qF -e "$QIXI_UPLOAD_PASSWORD" -e "$good" <<< "$said"; then echo "self-test: a secret was printed"; exit 1; fi
  bash "$self" --unsign "$tmp/again.aab"
  if unzip -Z1 "$tmp/again.aab" | grep -qE "$SIGNS"; then echo "self-test: a signature stayed"; exit 1; fi
  echo "self-test passed" ;;
*) sign "$1" "$2" ;;
esac
