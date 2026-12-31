#!/bin/sh
# Qixi Connect: your own Codex (or Claude Code, where your Qixi offers that) answers in your Qixi chat. This one file is the program and what installs it.
#
# Copyright the Qixi authors. AGPL-3.0-or-later, without any warranty: https://www.gnu.org/licenses/agpl-3.0.html
# Its source: apps/connect in Qixi's, linked from https://qixi.app
#
# It writes in your own folders only, needs no administrator, and starts nothing by itself until you say yes:
#   ~/.local/share/qixi-connect   the program (and Node.js, if you have none and say yes to it)
#   ~/.local/bin/qixi-connect     its command
# (on a Mac the first is ~/Library/Application Support/qixi-connect)
# "qixi-connect remove" takes all of it away again.
set -eu
umask 077
no() { echo "$*" >&2; exit 1; }

NODE_IS=24.24.0
NODE_X64=dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937
NODE_ARM64=b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8
MAC_X64=584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272
MAC_ARM64=a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14

# Before anything can go wrong: the file that the pasted line fetched isn't left lying in the home folder.
me=$(mktemp "${TMPDIR:-/tmp}/qixi-connect.XXXXXX")
trap 'rm -f -- "$me"' EXIT
trap 'exit 1' INT TERM HUP
cat -- "$0" > "$me"
[ "$0" != "$HOME/.qixi-connect-setup" ] || rm -f -- "$0"

# A Mac only in its trials, until the wall has passed there (docs/decisions/0480).
case $(uname -s)${QIXI_CONNECT_TRIAL:-} in
  Linux*) os=linux ;;
  Darwin1) os=darwin NODE_X64=$MAC_X64 NODE_ARM64=$MAC_ARM64 ;;
  *) no "Qixi Connect runs on Linux only for now. Nothing was changed." ;;
esac
[ "$(id -u)" != 0 ] || no "Paste it into a terminal of your own, without sudo and not as root. Nothing was changed."
cpu=$(uname -m)
# In a terminal that runs under Rosetta an Apple silicon Mac calls itself x86_64.
[ "$os" != darwin ] || [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" != 1 ] || cpu=arm64
case $cpu in
  x86_64) arch=x64 sum=$NODE_X64 ;;
  aarch64 | arm64) arch=arm64 sum=$NODE_ARM64 ;;
  *) no "Qixi Connect doesn't run on this kind of computer ($cpu) yet. Nothing was changed." ;;
esac

case ${XDG_DATA_HOME:-} in /*) data=$XDG_DATA_HOME/qixi-connect ;; *) data=$HOME/.local/share/qixi-connect ;; esac
[ $os = linux ] || data="$HOME/Library/Application Support/qixi-connect/program"
command=$HOME/.local/bin/qixi-connect
mark="# Qixi Connect's own command"
if [ -e "$command" ] || [ -L "$command" ]; then
  grep -qF "$mark" "$command" 2>/dev/null || no "$command is there already and isn't from here, so nothing was changed. Move it away, then copy a new line in Qixi."
fi

checked() { if [ $os = linux ]; then sha256sum -c --status; else shasum -a 256 -c -s; fi; }
good() { [ -x "$1" ] && "$1" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' 2>/dev/null; }
node=$(command -v node) || node=
good "$node" || node=$data/node/bin/node
if ! good "$node"; then
  echo "Qixi Connect needs Node.js 22 or newer, a free program that runs it, and it isn't here."
  printf 'Fetch it from nodejs.org, for Qixi Connect alone? About 55 MB. (yes/no) '
  read -r answer || answer=
  case $answer in [Yy] | [Yy][Ee][Ss]) ;; *) no "Nothing was changed." ;; esac
  mkdir -p "$data"
  rm -rf -- "$data/node.new" && mkdir "$data/node.new"
  name=node-v$NODE_IS-$os-$arch
  curl -fS --proto '=https' --progress-bar -o "$data/node.new/it.tar.gz" "https://nodejs.org/dist/v$NODE_IS/$name.tar.gz" || no "It couldn't be fetched. Copy a new line in Qixi and try again."
  echo "$sum  $data/node.new/it.tar.gz" | checked || { rm -rf -- "$data/node.new"; no "What came isn't the Node.js that it should be, so it was thrown away."; }
  tar -xzf "$data/node.new/it.tar.gz" -C "$data/node.new" --strip-components=1 "$name/bin/node" "$name/LICENSE"
  rm -f -- "$data/node.new/it.tar.gz"
  good "$data/node.new/bin/node" || { rm -rf -- "$data/node.new"; no "Node.js doesn't start on this computer. Install Node.js 22 or newer from your system, then copy a new line in Qixi."; }
  rm -rf -- "$data/node" && mv "$data/node.new" "$data/node"
fi

mkdir -p "$data" "${command%/*}"
sed '1,/^#=RULE$/d; /^#=PROGRAM$/,$d' "$me" > "$data/bwrap.apparmor.new"
sed '1,/^#=PROGRAM$/d' "$me" > "$data/qixi-connect.mjs.new"
if [ $os = linux ]; then mv "$data/bwrap.apparmor.new" "$data/bwrap.apparmor"; else rm -f -- "$data/bwrap.apparmor.new"; fi
mv "$data/qixi-connect.mjs.new" "$data/qixi-connect.mjs"
quoted() { printf "'%s'" "$(printf %s "$1" | sed "s/'/'\\\\''/g")"; }
{
  echo '#!/bin/sh'
  echo "$mark (it is made anew with each install)"
  echo "[ -x $(quoted "$node") ] || { echo \"The Node.js that Qixi Connect ran with is gone: $(printf %s "$node" | tr -d '"\\$`'). Copy a new line in Qixi's chat to install it again.\" >&2; exit 1; }"
  echo "exec $(quoted "$node") $(quoted "$data/qixi-connect.mjs") \"\$@\""
} > "$command.new"
chmod 700 "$command.new"
mv "$command.new" "$command"
: > "$data/installed"
case ":$PATH:" in *":${command%/*}:"*) ;; *) if [ $os = linux ]; then echo "(Its command is $command. Your terminal finds it by its short name after you signed in to this computer again.)"; else echo "(Its command is $command)"; fi ;; esac
rm -f -- "$me"
trap - EXIT INT TERM HUP
exec "$node" "$data/qixi-connect.mjs" setup
exit 1
#=RULE
