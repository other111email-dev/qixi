#!/usr/bin/env bash
# setup-appimage-check.sh: the packaged Setup's check on Linux (Qixi Q0049, batch 39 n1b), on a fake home (HOME,
# XDG_*, LOCALAPPDATA, APPDATA in one temp folder, removed afterwards). Never touches the real home.
#   1. Setup (the AppImage, hidden) installs the Qixi it carries: ~/.local/opt/qixi/app, install.json, the menu entry;
#   2. the installed Qixi starts (its smoke check, as `pnpm desktop:check`) over a knowledge base in Documents/Qixi and
#      simulates a divider with its own ngspice (ZHINU_SMOKE_SIM), with every other ngspice hidden from PATH;
#   3. Setup upgrades over that install (install.json set to an older version first), and Qixi starts again;
#   4. Setup's --mcp face answers (its four tools; carried = the version inside);
#   5. Qixi's own bridge (batch 40 c2): Setup's "Switch to Qixi's own bridge" writes it into a fake Claude Code config
#      (~/.claude.json); that exact command runs with Qixi not running, starts Qixi in the background, lists the tools,
#      calls list_cells (Zhinü) and niulang_cells (Niulang), and with no git user name creates a cell and places a
#      resistor (batch 40 q3); /niulang/ opens on that server; server.json goes on quit;
#   6. Setup uninstalls, keeping the knowledge base.
#   scripts/setup-appimage-check.sh <Qixi-Setup-…-linux-x64.AppImage> [--keep]   (--keep leaves the fake home)
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
appimage=$(realpath "${1:?usage: setup-appimage-check.sh <AppImage> [--keep]}"); keep=${2:-}
export NVM_DIR="$HOME/.nvm"
# shellcheck disable=SC1091
[ -s "$NVM_DIR/nvm.sh" ] && { . "$NVM_DIR/nvm.sh" >/dev/null; nvm use 24 >/dev/null; }
tmp=$(mktemp -d "${TMPDIR:-/tmp}/qixi-setup-appimage-XXXXXX")
# The Qixi the bridge starts (step 5) runs on its own: stopped on the way out, whatever happened.
stop_bg() { pkill -9 -f "^$tmp/home/.local/opt/qixi/app/qixi --background\$" 2>/dev/null || true; local pid; pid=$(node -e 'try{console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).pid)}catch{}' "$tmp/home/.config/zhinu/server.json" 2>/dev/null || true); [ -n "$pid" ] && kill "$pid" 2>/dev/null || true; }
[ "$keep" = --keep ] && { echo "fake home kept in $tmp/home"; trap stop_bg EXIT; } || trap 'stop_bg; rm -rf "$tmp"' EXIT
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

echo "== 5. Qixi's own bridge"
cfg="$home/.config/zhinu"
[ ! -e "$cfg/server.json" ] || fail "a server.json is left from an earlier Qixi"
echo '{}' >"$home/.claude.json"   # Claude Code is "on this computer"
"${fake[@]}" "$(command -v node)" --no-warnings "$here/apps/setup/src/bridge-probe.ts" connect claude-code || fail "Setup couldn't write the bridge entry"
node -e 'const e=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).mcpServers.qixi; if (e.command!==process.argv[2]||e.env?.ELECTRON_RUN_AS_NODE!=="1"||!e.args[0].startsWith(process.argv[3])) { console.error(JSON.stringify(e)); process.exit(1) }' \
  "$home/.claude.json" "$opt/app/qixi" "$opt/app/resources/app/qixi/packages/mcp/" || fail "the bridge entry isn't the installed Qixi's program on its bridge"
[ -n "$(ls -A "$home/.config/qixi-setup/backups/claude-code" 2>/dev/null)" ] || fail "no backup of ~/.claude.json in Setup's folder"
# A tester's first AI request on a fresh install (review rq): no knowledge base chosen yet, so the Qixi the bridge
# starts asks where to keep the designs (a dialog) before its server starts. The request must fail with words that
# tell the person to answer that question and ask again, not hang and not start a second Qixi.
"${fake[@]}" QIXI_PORT=0 "$(command -v node)" --no-warnings "$here/apps/setup/src/bridge-probe.ts" "$home/.claude.json" "$tmp/bridge-first.err" | tee "$tmp/bridge-first.out" || true
grep -q "isn't ready yet: the first time Qixi runs it asks where to keep your designs" "$tmp/bridge-first.out" || { cat "$tmp/bridge-first.err" >&2; fail "the first request on a fresh install didn't say to answer Qixi's question"; }
asking=$(pgrep -f "^$opt/app/qixi --background\$" || true)
[ "$(echo "$asking" | grep -c .)" = 1 ] || fail "expected one Qixi asking its question, found: ${asking:-none}"
[ ! -e "$cfg/server.json" ] || fail "server.json written before the designs folder was chosen"
# Its question is a modal dialog that holds Electron's main thread, so a polite SIGTERM waits for an answer: stop it
# by force after a moment (this is the check's cleanup, not a test of quitting; the lock is Chromium's, pid-checked).
kill "$asking" 2>/dev/null || true
for _ in $(seq 1 10); do kill -0 "$asking" 2>/dev/null || break; sleep 0.5; done
kill -0 "$asking" 2>/dev/null && kill -9 "$asking" 2>/dev/null || true
for _ in $(seq 1 20); do kill -0 "$asking" 2>/dev/null || break; sleep 0.5; done
! kill -0 "$asking" 2>/dev/null || fail "the asking Qixi didn't stop"
pkill -9 -f "^$opt/app/qixi --type=" 2>/dev/null || true   # any of its helper processes left behind
echo "first request on a fresh install: Qixi started and asked where to keep the designs; the bridge said to answer it"
# QIXI_PORT=0: the Qixi it starts takes a free port and the bridge never falls back to 5173 (a person's own Qixi).
# ZHINU_KB: the knowledge base Qixi would otherwise ask for on its first start.
# No git user name on the fake home (batch 40 q3, the trial's finding 1: most testers have none): the bridge's agent
# acts for the person the pages name ("Guest") and must still place parts (the probe creates a cell and places R1).
# Run from the fake home, not the repo: inside a checkout `git config user.name` also reads the repo's own config.
cd "$home"
! "${fake[@]}" GIT_CONFIG_NOSYSTEM=1 git config user.name >/dev/null 2>&1 || fail "the fake home has a git user name"
"${fake[@]}" GIT_CONFIG_NOSYSTEM=1 ZHINU_KB="$home/Documents/Qixi" QIXI_PORT=0 "$(command -v node)" --no-warnings "$here/apps/setup/src/bridge-probe.ts" "$home/.claude.json" "$tmp/bridge.err" | tee "$tmp/bridge.out"
cd "$here"
grep -q "^bridge-probe: ok" "$tmp/bridge.out" || { cat "$tmp/bridge.err" >&2; fail "Qixi's own bridge"; }
grep "zhinu-mcp:" "$tmp/bridge.err" | head -3
grep -q "started Qixi in the background" "$tmp/bridge.err" || fail "the bridge didn't start Qixi itself"
port=$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).port' "$cfg/server.json") || fail "no server.json while Qixi runs"
bgpid=$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).pid' "$cfg/server.json")
[ "$port" != 5173 ] || fail "the check's Qixi is on 5173"
node -e 'fetch(process.argv[1]).then(async (r) => { const t = await r.text(); if (r.status !== 200 || !t.includes("/niulang/")) { console.error(r.status, t.slice(0, 200)); process.exit(1) } console.log("/niulang/ opens on port " + process.argv[2]) })' "http://127.0.0.1:$port/niulang/" "$port" || fail "/niulang/ didn't open on the installed server"
kill "$bgpid"
for _ in $(seq 1 40); do kill -0 "$bgpid" 2>/dev/null || break; sleep 0.5; done
! kill -0 "$bgpid" 2>/dev/null || fail "Qixi didn't quit"
[ ! -e "$cfg/server.json" ] || fail "server.json is still there after Qixi quit"
echo "bridge: entry written by Setup, Qixi started by it on port $port, both apps' tools answered, a part placed with no git user name, server.json gone on quit"

echo "== 6. uninstall, keeping the knowledge base"
setup uninstall
[ ! -e "$opt/app" ] || fail "the app is still there"
[ ! -e "$home/.local/share/applications/qixi.desktop" ] || fail "the menu entry is still there"
[ -d "$home/Documents/Qixi/_kb" ] || fail "the knowledge base was touched"
echo "setup-appimage-check: ok (installed $version, Qixi started, divider simulated with its own ngspice, upgraded, --mcp answered, Qixi's own bridge started Qixi, answered for Zhinü and Niulang and placed a part with no git user name, uninstalled, knowledge base kept)"
