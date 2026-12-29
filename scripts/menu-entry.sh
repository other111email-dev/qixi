#!/usr/bin/env bash
# One "Qixi" in the applications menu for this source checkout (Linux; batch 51 item 1, Q0097). It opens Qixi in the
# browser, starting the server when it isn't running (scripts/qixi-server.sh), and has "Stop Qixi" in its own menu.
#   menu-entry.sh [--dry-run] [--take-over]
#     --dry-run    says what it would do and changes nothing
#     --take-over  also when the entry there belongs to another checkout that still exists
#
# It writes ~/.local/share/applications/qixi-source.desktop, never the qixi.desktop of an installed Qixi. While an
# installed one is there, this one is called "Qixi (source)"; run it again after installing or removing Qixi. The two
# entries of before, zhinu.desktop and niulang.desktop, go to ~/Desktop/Qixi_backup when they start this checkout, and
# stay when they start anything else. Nothing is deleted. A second run changes nothing.
set -u
REPO="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd -P)"
APPS="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
ENTRY="$APPS/qixi-source.desktop"
BACKUP="$HOME/Desktop/Qixi_backup"
DRY="" TAKE=""
for a in "$@"; do
  case "$a" in
    --dry-run) DRY=1 ;;
    --take-over) TAKE=1 ;;
    *) echo "usage: $0 [--dry-run] [--take-over]" >&2; exit 2 ;;
  esac
done
die() { echo "menu-entry: $1" >&2; exit 1; }
[ "$(uname -s)" = Linux ] || die "only Linux has this kind of menu entry"
# A worktree comes and goes, and the menu would point at nothing.
[ ! -f "$REPO/.git" ] || die "$REPO is a git worktree: run it from the main checkout"

# A value in a .desktop file: a backslash is written twice. In Exec also: % doubled, and quotes with " ` $ \ escaped
# around what isn't plain (the Desktop Entry specification, "The Exec key").
value() { printf '%s' "${1//\\/\\\\}"; }
exec_value() {
  local s="${1//%/%%}"
  if [[ ! "$s" =~ ^[A-Za-z0-9_@%+=:,./-]+$ ]]; then
    s="${s//\\/\\\\}"; s="${s//\"/\\\"}"; s="${s//\`/\\\`}"; s="${s//\$/\\\$}"
    s="\"$s\""
  fi
  value "$s"
}
# The program a menu entry starts: its first Exec line, up to the first space or, in quotes, the closing one.
program() {
  local line
  line=$(sed -n 's/^Exec=//p' "$1" | head -1)
  case "$line" in
    \"*) line="${line#\"}"; printf '%s' "${line%%\"*}" ;;
    *) printf '%s' "${line%% *}" ;;
  esac
}

if [ -e "$ENTRY" ] || [ -L "$ENTRY" ]; then
  of=$(sed -n 's/^X-Qixi-Source=//p' "$ENTRY" 2>/dev/null | head -1)
  [ -n "$of" ] || die "$ENTRY is there and isn't one this script made: left alone"
  of="${of//\\\\/\\}"
  if [ "$of" != "$REPO" ] && [ -x "$of/scripts/qixi-server.sh" ] && [ -z "$TAKE" ]; then
    die "the menu's Qixi is the checkout at $of. To have this one there instead: $0 --take-over"
  fi
fi

name=Qixi
grep -q '^X-Qixi-Setup=1' "$APPS/qixi.desktop" 2>/dev/null && name="Qixi (source)"
run="$(exec_value "$REPO/scripts/qixi-server.sh")"
text="[Desktop Entry]
Type=Application
Version=1.0
Name=$name
Comment=Schematic editor and mechanical CAD on one knowledge base (opens in your browser)
Exec=$run
Icon=$(value "$REPO/apps/zhinu/web/public/icon.svg")
Terminal=false
Categories=Development;Electronics;Engineering;
Keywords=qixi;七夕;zhinu;zhinü;织女;niulang;牛郎;schematic;circuit;electronics;kicad;pcb;layout;simulation;cad;mechanical;enclosure;step;3d;
StartupNotify=false
Actions=stop;
X-Qixi-Source=$(value "$REPO")

[Desktop Action stop]
Name=Stop $name
Exec=$run stop"

if [ -f "$ENTRY" ] && [ "$(cat "$ENTRY")" = "$text" ]; then
  echo "$name is in the menu already ($ENTRY)."
elif [ -n "$DRY" ]; then
  echo "Would write $ENTRY ($name, starting $REPO/scripts/qixi-server.sh)."
else
  mkdir -p "$APPS" || die "can't make $APPS"
  tmp=$(mktemp "$APPS/.qixi-source.XXXXXX") || die "can't write in $APPS"
  { printf '%s\n' "$text" >"$tmp" && chmod 644 "$tmp" && mv -f "$tmp" "$ENTRY"; } || { rm -f "$tmp"; die "couldn't write $ENTRY"; }
  echo "$name is in the menu ($ENTRY)."
fi

# The entries of before, only once the new one is there.
for old in zhinu niulang; do
  f="$APPS/$old.desktop"
  [ -f "$f" ] || continue
  p=$(program "$f")
  if [ "$(readlink -f -- "$p" 2>/dev/null)" != "$REPO/scripts/$old-desktop.sh" ]; then
    echo "Left $f: it starts ${p:-nothing}, not this checkout."
    continue
  fi
  to="$BACKUP/$old.desktop" n=2
  while [ -e "$to" ] || [ -L "$to" ]; do to="$BACKUP/$old-$n.desktop"; n=$((n + 1)); done
  if [ -n "$DRY" ]; then echo "Would move $f to $to."; continue; fi
  { mkdir -p "$BACKUP" && mv -n -- "$f" "$to" && [ ! -e "$f" ]; } || die "couldn't move $f to $BACKUP"
  echo "Moved $f to $to."
done
