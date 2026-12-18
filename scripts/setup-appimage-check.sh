#!/usr/bin/env bash
# setup-appimage-check.sh: the packaged Setup's check on Linux (Qixi Q0049, batch 39 n1b), on a fake home (HOME,
# XDG_*, LOCALAPPDATA, APPDATA in one temp folder, removed afterwards). Never touches the real home.
#   1. Setup (the AppImage, hidden) installs the Qixi it carries: ~/.local/opt/qixi/app, install.json, the menu entry;
#   2. the installed Qixi starts (its smoke check, as `pnpm desktop:check`) over a knowledge base in Documents/Qixi and
#      simulates a divider with its own ngspice (ZHINU_SMOKE_SIM), with every other ngspice hidden from PATH;
#   3. Setup upgrades over that install (install.json set to an older version first), and Qixi starts again;
#   4. Setup's --mcp face answers (its four tools; carried = the version inside);
#   5. Setup uninstalls, keeping the knowledge base.
#   scripts/setup-appimage-check.sh <Qixi-Setup-…-linux-x64.AppImage> [--keep]   (--keep leaves the fake home)
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
appimage=$(realpath "${1:?usage: setup-appimage-check.sh <AppImage> [--keep]}"); keep=${2:-}
export NVM_DIR="$HOME/.nvm"
# shellcheck disable=SC1091
[ -s "$NVM_DIR/nvm.sh" ] && { . "$NVM_DIR/nvm.sh" >/dev/null; nvm use 24 >/dev/null; }
tmp=$(mktemp -d "${TMPDIR:-/tmp}/qixi-setup-appimage-XXXXXX")
[ "$keep" = --keep ] && echo "fake home kept in $tmp/home" || trap 'rm -rf "$tmp"' EXIT
home="$tmp/home"
mkdir -p "$home/Documents" "$tmp/bin"
# PATH without any ngspice (or KiCad / FreeCAD that bring one): only the basic programs Qixi and Setup call.
for p in sh bash env tar gzip xdg-open python3 git uname which cat; do q=$(command -v "$p" || true); [ -n "$q" ] && ln -sf "$q" "$tmp/bin/$p"; done
fake=(env -i "HOME=$home" "USER=${USER:-user}" "LANG=${LANG:-C.UTF-8}" "PATH=$tmp/bin" "DISPLAY=${DISPLAY:-}" "WAYLAND_DISPLAY=${WAYLAND_DISPLAY:-}"
  "XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-}" "DBUS_SESSION_BUS_ADDRESS=${DBUS_SESSION_BUS_ADDRESS:-}"
  "XDG_CONFIG_HOME=$home/.config" "XDG_DATA_HOME=$home/.local/share" "XDG_STATE_HOME=$home/.local/state" "XDG_CACHE_HOME=$home/.cache"
  "LOCALAPPDATA=$home/AppData/Local" "APPDATA=$home/AppData/Roaming" "TMPDIR=$tmp")
fail() { echo "setup-appimage-check: FAILED: $*" >&2; exit 1; }
setup() { "${fake[@]}" QIXI_SETUP_SMOKE=1 QIXI_SETUP_SMOKE_FLOW="$1" "$appimage" 2>"$tmp/setup-$1.err" | tee "$tmp/setup-$1.out"; grep -q "QIXI_SETUP_SMOKE ok" "$tmp/setup-$1.out" || { tail -20 "$tmp/setup-$1.err" >&2; fail "Setup $1"; }; }
opt="$home/.local/opt/qixi"
qixi() { # the installed Qixi's own smoke check (all of it: page, browser tabs, capture, pop-out; exit 0); $1 = sim or nosim
  local sim=0 try; [ "$1" = sim ] && sim=1
  for try in 1 2; do
    if "${fake[@]}" ZHINU_SMOKE=1 ZHINU_SMOKE_SIM=$sim ZHINU_KB="$home/Documents/Qixi" ZHINU_CONFIG_DIR="$home/.config/zhinu" \
      "$opt/app/qixi" 2>"$tmp/qixi.err" >"$tmp/qixi.out"; then grep "ZHINU_SMOKE" "$tmp/qixi.out"; break; fi
    grep "ZHINU_SMOKE" "$tmp/qixi.out" || true
    # One retry, said out loud: the hidden window's page capture sometimes comes back empty (seen once in n1b).
    [ "$try" = 1 ] && echo "setup-appimage-check: Qixi's smoke check failed; trying once more" || { tail -30 "$tmp/qixi.err" >&2; fail "Qixi's smoke check"; }
  done
  if [ "$sim" = 1 ]; then
    grep -q "^ZHINU_SMOKE_SIM ok .*path=$opt/app/resources/ngspice/bin/ngspice" "$tmp/qixi.out" || fail "the divider didn't simulate with Qixi's own ngspice"
  fi
}
record() { node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); console.log(process.argv[2].split(".").reduce((o,k)=>o?.[k], r))' "$opt/install.json" "$1"; }

echo "== 1. install"
setup install
[ -x "$opt/app/qixi" ] || fail "no $opt/app/qixi"
[ -f "$home/.local/share/applications/qixi.desktop" ] || fail "no menu entry"
version=$(record version); echo "installed Qixi $version"

echo "== 2. Qixi starts and simulates a divider with its own ngspice"
qixi sim
[ -d "$home/Documents/Qixi/_kb" ] || fail "Qixi made no knowledge base in Documents/Qixi"

echo "== 3. upgrade over the install"
node -e 'const f=process.argv[1], fs=require("fs"); const r=JSON.parse(fs.readFileSync(f,"utf8")); r.version="0.0.1"; fs.writeFileSync(f, JSON.stringify(r,null,2))' "$opt/install.json"
setup install
[ "$(record version)" = "$version" ] || fail "install.json says $(record version) after the upgrade"
node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); const h=r.history.at(-1); if (h.action!=="upgrade"||h.from!=="0.0.1") { console.error(JSON.stringify(h)); process.exit(1) }' "$opt/install.json" || fail "the last action wasn't an upgrade from 0.0.1"
qixi nosim

echo "== 4. Setup's --mcp face"
"${fake[@]}" "$(command -v node)" --no-warnings "$here/apps/setup/src/mcp-probe.ts" "$appimage" --mcp | tee "$tmp/mcp.out"
grep -q "carried=$version" "$tmp/mcp.out" || fail "--mcp doesn't report the carried Qixi $version"

echo "== 5. uninstall, keeping the knowledge base"
setup uninstall
[ ! -e "$opt/app" ] || fail "the app is still there"
[ ! -e "$home/.local/share/applications/qixi.desktop" ] || fail "the menu entry is still there"
[ -d "$home/Documents/Qixi/_kb" ] || fail "the knowledge base was touched"
echo "setup-appimage-check: ok (installed $version, Qixi started, divider simulated with its own ngspice, upgraded, --mcp answered, uninstalled, knowledge base kept)"
