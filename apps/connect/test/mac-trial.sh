#!/bin/sh
# Tries Qixi Connect's wall on a person's own Mac (Qixi Q0480), with stand-ins for an AI and for a Qixi: no real AI, no account, no message to anybody.
# From the internet it gets Node.js (nodejs.org, its checksum is below) and the test tools that this repository's lockfile names (registry.npmjs.org), all
# into this folder, where its temporary files lie too. It makes one more folder, ~/qixi-trial-…, and for some minutes an entry that starts at sign-in, with
# the program that this starts. All of it goes again at the end, also when it is stopped before (Ctrl+C, a closed window).
#
#   sh ~/qixi-connect-test/apps/connect/test/mac-trial.sh
#
# What it prints between the two lines of === is all that there is to pass on: which tries went as they must, with no file, name or secret of the person's.
set -u
label=app.qixi.connect pid=
installed() { launchctl print "gui/$(id -u)/$label" >/dev/null 2>&1; }
trials() { for f in "$HOME"/qixi-trial-*; do [ ! -e "$f" ] || return 0; done; return 1; }

# Runs one thing in a group of its own, so that all it started can be ended with it, and so that a signal is heard at once and not after it.
go() {
  "$@" </dev/null &
  pid=$!
  wait "$pid"
  code=$?
  pid=
  return "$code"
}
# Ends the group of a process whose number was written down, when it is still the one that began then.
end_noted() {
  [ -f "$1" ] || return 0
  p=${1##*/}
  case $p in '' | *[!0-9]*) return 0 ;; esac
  [ "$p" -gt 1 ] || return 0
  now=$(LC_ALL=C ps -o lstart= -p "$p" | sed -e 's/^ *//' -e 's/ *$//')
  [ -z "$now" ] || [ "$now" != "$(cat "$1")" ] || kill -KILL -- "-$p" 2>/dev/null || true
}
# Takes everything away. Both kinds of folder and the entry weren't there before: that is looked at before anything begins.
clean() {
  if [ -n "$pid" ] && [ "$pid" -gt 1 ]; then kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null; sleep 2; kill -KILL -- "-$pid" 2>/dev/null || kill -KILL "$pid" 2>/dev/null; pid=; fi
  ! installed || launchctl bootout "gui/$(id -u)/$label" >/dev/null 2>&1
  for f in "$root"/.trial/tmp/*/data/ai/wall/runs/* "$HOME"/qixi-trial-*/h/Library/Application\ Support/qixi-connect/data/ai/wall/runs/*; do end_noted "$f"; done
  cd "$HOME" || return
  # What still ends may write once more.
  for i in 1 2 3 4 5; do
    rm -rf "$root" "$HOME"/qixi-trial-* 2>/dev/null
    [ -e "$root" ] || trials || break
    sleep 1
  done
  if [ -e "$root" ] || trials || installed; then
    echo "NOT OK: something of the test is still there (~/qixi-connect-test, ~/qixi-trial-…, or the entry $label)."
  else echo "Everything was removed again."; fi
}
stopped() {
  trap '' INT TERM HUP
  # What is running just now may have its output in a file.
  exec >&3 2>&1
  echo "It was stopped before its end."
  clean
  exit 130
}
# What this Mac and its person are called, one a line, longest first, also in small letters as a network writes them. "Mac" alone names nobody.
names() {
  { scutil --get ComputerName; scutil --get LocalHostName; scutil --get HostName; hostname; hostname -s; id -F; } 2>/dev/null | { while IFS= read -r n; do
    case $n in Mac | mac | MacBook | iMac | localhost | '') ;; *) printf '%s\n' "$n"; printf '%s\n' "$n" | tr '[:upper:]' '[:lower:]' ;; esac
  done; } | awk '{ print length($0) "\t" $0 }' | sort -rn | cut -f 2-
}
# The person's folders and name, the computer's names and the network's addresses are taken out, should a message have them, each in one pass. Shorter names
# than three letters would take out parts of words. 127.0.0.1 is every computer's own.
plain() {
  ME=$(id -un) NAMES=$(names) awk '
    function without(s, what, as,   out, i) {
      if (length(what) < 3) return s
      out = ""
      while (i = index(s, what)) { out = out substr(s, 1, i - 1) as; s = substr(s, i + length(what)) }
      return out s
    }
    BEGIN { many = split(ENVIRON["NAMES"], called, "\n") }
    {
      s = without($0, ENVIRON["HOME"], "~")
      for (i_ = 1; i_ <= many; i_++) s = without(s, called[i_], "(this Mac)")
      print without(s, ENVIRON["ME"], "(name)")
    }' | sed -E -e 's/127\.0\.0\.1/@own@/g' -e 's/[0-9]{1,3}(\.[0-9]{1,3}){3}/(address)/g' -e 's/@own@/127.0.0.1/g' -e 's/[0-9A-Fa-f]{1,4}(::?[0-9A-Fa-f]{1,4}){3,7}(%[a-z0-9]+)?/(address)/g' \
    -e 's/[0-9A-Za-z_-]+\.(local|lan|home|internal|fritz\.box|home\.arpa)([^0-9A-Za-z_-]|$)/(a computer)\2/g' -e "s|/private/var/folders/[^ \"':]*|(temporary folder)|g" -e "s|/var/folders/[^ \"':]*|(temporary folder)|g"
}
# How each try went, always; of the rest only the end.
shown() { awk 'NR == FNR { n = FNR; next } NF && (FNR > n - 120 || /✓|×|↓|^ok |^NOT OK|^## |ended with|Error:|behind the wall|"behind":|": (true|false)/)' "$1" "$1" | plain; }

main() {
  [ "$(uname -s)" = Darwin ] || { echo "This is for a Mac."; exit 1; }
  [ "$(id -u)" != 0 ] || { echo "Not as root (sudo): it is for your own account."; exit 1; }
  root=$HOME/qixi-connect-test
  [ "$(cd "$(dirname "$0")/../../.." && pwd -P)" = "$(cd "$root" 2>/dev/null && pwd -P)" ] || { echo "It must lie in ~/qixi-connect-test, which it deletes at the end."; exit 1; }
  ! installed || { echo "Qixi Connect is installed on this Mac already, so nothing was tried. Delete ~/qixi-connect-test."; exit 1; }
  ! trials || { echo "A folder ~/qixi-trial-… is there from before, so nothing was tried. Delete it and ~/qixi-connect-test."; exit 1; }
  exec 3>&1
  trap stopped INT TERM HUP
  set -m
  cd "$root" || exit 1
  own=$root/.trial version=24.24.0
  mkdir -p "$own/home" "$own/tmp" || exit 1
  # Its temporary files too lie in here.
  TMPDIR=$own/tmp; export TMPDIR
  # In a terminal that runs under Rosetta an Apple silicon Mac calls itself x86_64.
  arch=$(uname -m) mac=Intel
  if [ "$arch" = arm64 ] || [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = 1 ]; then mac="Apple silicon"; [ "$arch" = arm64 ] || mac="$mac, from a terminal under Rosetta"; arch=arm64; fi
  case $arch in
    arm64) arch=arm64 sum=a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14 ;;
    *) arch=x64 sum=584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272 ;;
  esac
  name=node-v$version-darwin-$arch wall=$own/wall.txt setup=$own/setup.txt
  : >"$wall"; : >"$setup"
  echo "Getting Node.js and the test tools into ~/qixi-connect-test …"
  if go curl -fsS --proto '=https' -o "$own/node.tar.gz" "https://nodejs.org/dist/v$version/$name.tar.gz" && echo "$sum  $own/node.tar.gz" | shasum -a 256 -c >/dev/null && tar -xzf "$own/node.tar.gz" -C "$own"; then
    PATH=$own/$name/bin:/usr/bin:/bin:/usr/sbin:/sbin; export PATH
    # A home folder of its own for this, so that its settings and stores don't come to the person's.
    if go env HOME="$own/home" COREPACK_HOME="$own/corepack" COREPACK_ENABLE_DOWNLOAD_PROMPT=0 CI=1 corepack pnpm install --frozen-lockfile --filter "@qixi/connect..." --store-dir "$own/store" >"$own/install.txt" 2>&1; then
      cd apps/connect || exit 1
      QIXI_CONNECT_TRIAL=1 QIXI_CONNECT_KIT=1 QIXI_CONNECT_TRIAL_WEB=https://nodejs.org/dist/index.json; export QIXI_CONNECT_TRIAL QIXI_CONNECT_KIT QIXI_CONNECT_TRIAL_WEB
      echo "Trying to get out of the wall (a few minutes) …"
      echo "## the wall" >"$wall"
      go env NO_COLOR=1 node node_modules/vitest/vitest.mjs run --maxWorkers=1 --reporter=verbose src/breakout.test.ts src/attempts.test.ts src/elsewhere.test.ts >>"$wall" 2>&1
      echo "ended with $?" >>"$wall"
      echo "From the pasted line to its removal (a few minutes) …"
      echo "## setup, with this Node.js" >"$setup"
      go node test/trial.ts >>"$setup" 2>&1
      echo "ended with $?" >>"$setup"
      echo "## setup, without Node.js" >>"$setup"
      go node test/trial.ts --fetch-node >>"$setup" 2>&1
      echo "ended with $?" >>"$setup"
    else { echo "NOT OK: the test tools couldn't be installed:"; tail -15 "$own/install.txt"; } >"$wall"; fi
  else echo "NOT OK: Node.js couldn't be fetched, or its checksum was wrong." >"$wall"; fi
  echo "=== Qixi Connect on a Mac: report"
  echo "macOS $(sw_vers -productVersion) ($(sw_vers -buildVersion)), $mac"
  shown "$wall"
  [ ! -s "$setup" ] || shown "$setup"
  clean
  echo "=== end of the report"
  exit 0
}
# All of it is read before anything runs: it deletes itself.
main
