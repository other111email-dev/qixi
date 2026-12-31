#!/bin/sh
# Tries Qixi Connect's wall on a person's own Mac (Qixi Q0480), with stand-ins for an AI and for a Qixi: no real AI, no account, no message to anybody.
# From the internet it gets Node.js (nodejs.org, its checksum is below) and the test tools that this repository's lockfile names (registry.npmjs.org), all
# into this folder. It makes one more folder, ~/qixi-trial-…, and for a minute an entry that starts at sign-in; both go again. At the end this folder is deleted.
#
#   sh ~/qixi-connect-test/apps/connect/test/mac-trial.sh
#
# What it prints between the two lines of === is all that there is to pass on: which tries went as they must, with no file, name or secret of the person's.
set -u
main() {
  [ "$(uname -s)" = Darwin ] || { echo "This is for a Mac."; exit 1; }
  [ "$(id -u)" != 0 ] || { echo "Not as root (sudo): it is for your own account."; exit 1; }
  root=$HOME/qixi-connect-test
  [ "$(cd "$(dirname "$0")/../../.." && pwd -P)" = "$(cd "$root" 2>/dev/null && pwd -P)" ] || { echo "It must lie in ~/qixi-connect-test, which it deletes at the end."; exit 1; }
  cd "$root" || exit 1
  own=$root/.trial version=24.24.0
  mkdir -p "$own/home" "$own/tmp" || exit 1
  case $(uname -m) in
    arm64) arch=arm64 sum=a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14 ;;
    *) arch=x64 sum=584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272 ;;
  esac
  name=node-v$version-darwin-$arch said=$own/said.txt
  echo "Getting Node.js and the test tools into ~/qixi-connect-test …"
  if curl -fsS --proto '=https' -o "$own/node.tar.gz" "https://nodejs.org/dist/v$version/$name.tar.gz" && echo "$sum  $own/node.tar.gz" | shasum -a 256 -c >/dev/null && tar -xzf "$own/node.tar.gz" -C "$own"; then
    PATH=$own/$name/bin:/usr/bin:/bin:/usr/sbin:/sbin; export PATH
    # A home folder of its own for this, so that its settings and stores don't come to the person's.
    if HOME=$own/home COREPACK_HOME=$own/corepack COREPACK_ENABLE_DOWNLOAD_PROMPT=0 CI=1 corepack pnpm install --frozen-lockfile --filter "@qixi/connect..." --store-dir "$own/store" >"$own/install.txt" 2>&1; then
      cd apps/connect || exit 1
      QIXI_CONNECT_TRIAL=1 QIXI_CONNECT_KIT=1 QIXI_CONNECT_TRIAL_WEB=https://nodejs.org/dist/index.json; export QIXI_CONNECT_TRIAL QIXI_CONNECT_KIT QIXI_CONNECT_TRIAL_WEB
      echo "Trying to get out of the wall (a few minutes) …"
      { echo "## the wall"; NO_COLOR=1 node node_modules/vitest/vitest.mjs run --maxWorkers=1 --reporter=verbose src/breakout.test.ts; echo "ended with $?"; } >"$said" 2>&1
      echo "From the pasted line to its removal (a few minutes) …"
      { echo "## setup, with this Node.js"; node test/trial.ts; echo "ended with $?"; echo "## setup, without Node.js"; node test/trial.ts --fetch-node; echo "ended with $?"; } >>"$said" 2>&1
    else { echo "The test tools couldn't be installed:"; tail -15 "$own/install.txt"; } >"$said"; fi
  else echo "Node.js couldn't be fetched, or its checksum was wrong." >"$said"; fi
  echo "=== Qixi Connect on a Mac: report"
  echo "macOS $(sw_vers -productVersion) ($(sw_vers -buildVersion)), $(uname -m)"
  # The person's folder and name are taken out, should a message have them. Shorter names than three letters would take out parts of words.
  me=$(id -un); [ ${#me} -gt 2 ] || me=$HOME
  sed -e "s|$HOME|~|g" -e "s|/private/var/folders/[^ \"':]*|(temporary folder)|g" -e "s|/var/folders/[^ \"':]*|(temporary folder)|g" "$said" | awk -v me="$me" '{ while (i = index($0, me)) $0 = substr($0, 1, i - 1) "(name)" substr($0, i + length(me)); print }' | grep -v '^ *$' | tail -150
  cd "$HOME" || exit 1
  rm -rf "$HOME/qixi-connect-test"
  left=
  for f in "$HOME/qixi-connect-test" "$HOME"/qixi-trial-*; do [ ! -e "$f" ] || left=1; done
  launchctl print "gui/$(id -u)/app.qixi.connect" >/dev/null 2>&1 && left=1
  [ -z "$left" ] && echo "Everything was removed again." || echo "NOT OK: something of the test is still there (~/qixi-connect-test, ~/qixi-trial-…, or the entry app.qixi.connect)."
  echo "=== end of the report"
  exit 0
}
# All of it is read before anything runs: it deletes itself.
main
