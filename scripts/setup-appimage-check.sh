#!/usr/bin/env bash
# setup-appimage-check.sh: the packaged Setup's check on Linux (Qixi Q0049, batch 39 n1b), on a fake home (HOME,
# XDG_*, LOCALAPPDATA, APPDATA in one temp folder, removed afterwards). Never touches the real home.
#   1. Setup (the AppImage, hidden) installs the Qixi it carries: ~/.local/opt/qixi/app, install.json, the menu entry;
#   2. the first request from an AI app, with Qixi never opened (batch 43 a2, Zhinü D0525): Setup's install kept
#      Documents/Qixi as the designs folder; its "Switch to Qixi's own bridge" writes the bridge (batch 40 c2) into a fake
#      Claude Code config (~/.claude.json); that exact command starts Qixi in the background with no question asked,
#      lists the tools, calls list_cells (Zhinü) and niulang_cells (Niulang), and with no git user name creates a cell
#      and places a resistor (batch 40 q3); /niulang/ opens on that server, signed in only; server.json goes on quit;
#   3. the installed Qixi starts (its smoke check, as `pnpm desktop:check`) over that knowledge base and simulates a
#      divider with its own ngspice (ZHINU_SMOKE_SIM), with every other ngspice hidden from PATH;
#   4. Setup upgrades over that install (install.json set to an older version first) and leaves the person's designs
#      setting as it is; Qixi starts again;
#   5. Setup's --mcp face answers (its four tools; carried = the version inside);
#   6. Setup uninstalls, keeping the knowledge base.
# With an AppImage carrying Niulang's native engine worker (a Linux build-setup.sh's default since batch 41 o5), step
# 3b also builds and loads a body with it, and once with it removed (packages/niulang-engine/native/installed-check.mjs).
# Setup and Qixi run under a time limit (batch 40 q4, as setup-package-check.sh): on a timeout their process tree is
# stopped, and on a timeout or failure the tail of their output and the smoke steps Qixi reached are printed.
#   scripts/setup-appimage-check.sh <Qixi-Setup-…-linux-x64.AppImage> [--keep]   (--keep leaves the fake home)
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
appimage=$(realpath "${1:?usage: setup-appimage-check.sh <AppImage> [--keep]}"); keep=${2:-}
export NVM_DIR="$HOME/.nvm"
# shellcheck disable=SC1091
# nvm only when the Node on PATH isn't 24 already (GitHub's runners have nvm without 24; batch 40 g2)
case "$(node --version 2>/dev/null)" in
  v24.*) ;;
  *) [ -s "$NVM_DIR/nvm.sh" ] && { . "$NVM_DIR/nvm.sh" >/dev/null; nvm use 24 >/dev/null; } ;;
esac
tmp=$(mktemp -d "${TMPDIR:-/tmp}/qixi-setup-appimage-XXXXXX")
# The Qixi the bridge starts (step 2) runs on its own: stopped on the way out, whatever happened.
stop_bg() { pkill -9 -f "^$tmp/home/.local/opt/qixi/app/qixi --background\$" 2>/dev/null || true; local pid; pid=$(node -e 'try{console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).pid)}catch{}' "$tmp/home/.config/zhinu/server.json" 2>/dev/null || true); [ -n "$pid" ] && kill "$pid" 2>/dev/null || true; }
[ "$keep" = --keep ] && { echo "fake home kept in $tmp/home"; trap stop_bg EXIT; } || trap 'stop_bg; rm -rf "$tmp"' EXIT
home="$tmp/home"
mkdir -p "$home/Documents" "$tmp/bin"
# PATH without any ngspice (or KiCad / FreeCAD that bring one): only the basic programs Qixi and Setup call.
for p in sh bash env tar gzip xdg-open python3 git uname which cat; do q=$(command -v "$p" || true); [ -n "$q" ] && ln -sf "$q" "$tmp/bin/$p"; done
# XAUTHORITY: xvfb-run (GitHub's Linux runner) gives its display an authorization file; without it the fake home
# can't open the display ("Authorization required", batch 40).
fake=(env -i "HOME=$home" "USER=${USER:-user}" "LANG=${LANG:-C.UTF-8}" "PATH=$tmp/bin" "DISPLAY=${DISPLAY:-}" "XAUTHORITY=${XAUTHORITY:-}" "WAYLAND_DISPLAY=${WAYLAND_DISPLAY:-}"
  "XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-}" "DBUS_SESSION_BUS_ADDRESS=${DBUS_SESSION_BUS_ADDRESS:-}"
  "XDG_CONFIG_HOME=$home/.config" "XDG_DATA_HOME=$home/.local/share" "XDG_STATE_HOME=$home/.local/state" "XDG_CACHE_HOME=$home/.cache"
  "LOCALAPPDATA=$home/AppData/Local" "APPDATA=$home/AppData/Roaming" "TMPDIR=$tmp")
fail() { echo "setup-appimage-check: FAILED: $*" >&2; exit 1; }
LIMIT_SETUP=1200; LIMIT_QIXI=600
descendants() { local c; for c in $(pgrep -P "$1" 2>/dev/null || true); do descendants "$c"; echo "$c"; done; }
limited() { # limited <seconds> <what> <stdout file> <stderr file> <command…>: 124 when it ran out of time (then stopped, with all it started)
  local secs=$1 what=$2 out=$3 err=$4 pid waited=0 all; shift 4
  "$@" >"$out" 2>"$err" &
  pid=$!
  while kill -0 "$pid" 2>/dev/null; do
    if [ "$waited" -ge "$secs" ]; then
      echo "setup-appimage-check: $what still running after ${secs} s: stopping it and everything it started" >&2
      all="$(descendants "$pid") $pid"
      # shellcheck disable=SC2086
      kill -9 $all 2>/dev/null || true
      wait "$pid" 2>/dev/null || true
      return 124
    fi
    sleep 2; waited=$((waited + 2))
  done
  wait "$pid"
}
show() { # show <file>…: the end of each, for a failure
  local f
  for f in "$@"; do
    if [ -s "$f" ]; then echo "----- last 40 lines of $(basename "$f")" >&2; tail -40 "$f" >&2; else echo "----- $(basename "$f"): empty" >&2; fi
  done
}
setup() {
  local rc=0
  limited "$LIMIT_SETUP" "Setup $1" "$tmp/setup-$1.out" "$tmp/setup-$1.err" "${fake[@]}" QIXI_SETUP_SMOKE=1 QIXI_SETUP_SMOKE_FLOW="$1" "$appimage" || rc=$?
  cat "$tmp/setup-$1.out"
  grep -q "QIXI_SETUP_SMOKE ok" "$tmp/setup-$1.out" || { show "$tmp/setup-$1.err"; fail "Setup $1 ($([ "$rc" = 124 ] && echo "timed out" || echo "exit $rc"))"; }
}
opt="$home/.local/opt/qixi"
qixi() { # the installed Qixi's own smoke check (all of it: page, browser tabs, capture, pop-out; exit 0); $1 = sim or nosim
  local sim=0 try rc steps="$tmp/qixi-steps.log"; [ "$1" = sim ] && sim=1
  for try in 1 2; do
    rm -f "$steps"; rc=0
    # ZHINU_SMOKE_LOG: Qixi's smoke steps, each as it starts (main.mjs).
    limited "$LIMIT_QIXI" "Qixi's smoke check" "$tmp/qixi.out" "$tmp/qixi.err" \
      "${fake[@]}" ZHINU_SMOKE=1 ZHINU_SMOKE_SIM=$sim ZHINU_SMOKE_LOG="$steps" ZHINU_KB="$home/Documents/Qixi" ZHINU_CONFIG_DIR="$home/.config/zhinu" "$opt/app/qixi" || rc=$?
    if [ "$rc" = 0 ]; then grep "ZHINU_SMOKE" "$tmp/qixi.out" | grep -v "ZHINU_SMOKE_STEP" || true; break; fi
    echo "setup-appimage-check: Qixi's smoke check $([ "$rc" = 124 ] && echo "timed out" || echo "failed (exit $rc)"); the steps it reached:" >&2
    cat "$steps" >&2 2>/dev/null || echo "(no steps written)" >&2
    grep "ZHINU_SMOKE" "$tmp/qixi.out" | grep -v "ZHINU_SMOKE_STEP" >&2 || true
    show "$tmp/qixi.err"
    # One retry, said out loud: the hidden window's page capture sometimes comes back empty (seen once in n1b). Not after
    # a timeout: a hang would only hang again.
    [ "$try" = 1 ] && [ "$rc" != 124 ] && echo "setup-appimage-check: trying once more" || fail "Qixi's smoke check"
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

echo "== 2. the first request from an AI app, on Qixi's own bridge, with Qixi never opened (D0525)"
kb_setting="$home/.config/zhinu/kb.json"
[ "$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).path' "$kb_setting")" = "$home/Documents/Qixi" ] || fail "Setup's install didn't keep Documents/Qixi as the designs folder"
[ ! -e "$home/Documents/Qixi/_kb" ] || fail "Qixi ran before the first request"
cfg="$home/.config/zhinu"
[ ! -e "$cfg/server.json" ] || fail "a server.json is left from an earlier Qixi"
echo '{}' >"$home/.claude.json"   # Claude Code is "on this computer"
"${fake[@]}" "$(command -v node)" --no-warnings "$here/apps/setup/src/bridge-probe.ts" connect claude-code || fail "Setup couldn't write the bridge entry"
node -e 'const e=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).mcpServers.qixi; if (e.command!==process.argv[2]||e.env?.ELECTRON_RUN_AS_NODE!=="1"||!e.args[0].startsWith(process.argv[3])) { console.error(JSON.stringify(e)); process.exit(1) }' \
  "$home/.claude.json" "$opt/app/qixi" "$opt/app/resources/app/qixi/packages/mcp/" || fail "the bridge entry isn't the installed Qixi's program on its bridge"
[ -n "$(ls -A "$home/.config/qixi-setup/backups/claude-code" 2>/dev/null)" ] || fail "no backup of ~/.claude.json in Setup's folder"
# QIXI_PORT=0: the Qixi it starts takes a free port and the bridge never falls back to 5173 (a person's own Qixi).
# No ZHINU_KB here: the designs folder comes only from what Setup's Install click kept.
# No git user name on the fake home (batch 40 q3, the trial's finding 1: most testers have none): the bridge's agent
# acts for the person the pages name ("Guest") and must still place parts (the probe creates a cell and places R1).
# Run from the fake home, not the repo: inside a checkout `git config user.name` also reads the repo's own config.
# With KiCad's libraries in the app (build-setup.sh's default, D0523) the probe also places a named chip with its footprint.
# A KiCad installed on this computer comes first: run this under standalone-check.sh -- to check the app's own copy.
carried=""; [ -d "$opt/app/resources/kicad" ] && carried=kicad
cd "$home"
! "${fake[@]}" GIT_CONFIG_NOSYSTEM=1 git config user.name >/dev/null 2>&1 || fail "the fake home has a git user name"
"${fake[@]}" GIT_CONFIG_NOSYSTEM=1 QIXI_PORT=0 "$(command -v node)" --no-warnings "$here/apps/setup/src/bridge-probe.ts" "$home/.claude.json" "$tmp/bridge.err" $carried | tee "$tmp/bridge.out"
cd "$here"
grep -q "^bridge-probe: ok" "$tmp/bridge.out" || { cat "$tmp/bridge.err" >&2; fail "Qixi's own bridge"; }
grep "zhinu-mcp:" "$tmp/bridge.err" | head -3
grep -q "started Qixi in the background" "$tmp/bridge.err" || fail "the bridge didn't start Qixi itself"
port=$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).port' "$cfg/server.json") || fail "no server.json while Qixi runs"
bgpid=$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).pid' "$cfg/server.json")
[ "$port" != 5173 ] || fail "the check's Qixi is on 5173"
node -e 'const f = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")), u = `http://127.0.0.1:${f.port}/niulang/`; (async () => { const out = await fetch(u); if (out.status !== 401 || (await out.text()).includes("/assets/")) { console.error("without signing in:", out.status); process.exit(1) } const r = await fetch(u, { headers: { authorization: `Bearer ${f.token}` } }), t = await r.text(); if (r.status !== 200 || !t.includes("/niulang/")) { console.error(r.status, t.slice(0, 200)); process.exit(1) } console.log(`/niulang/ opens on port ${f.port}, signed in only`) })()' "$cfg/server.json" || fail "/niulang/ didn't open on the installed server, or opened without signing in"
ls -d "$home/Documents/Qixi/projects/bridge-check.cell" >/dev/null || fail "the cell the AI app made isn't in Documents/Qixi"
kill "$bgpid"
for _ in $(seq 1 40); do kill -0 "$bgpid" 2>/dev/null || break; sleep 0.5; done
! kill -0 "$bgpid" 2>/dev/null || fail "Qixi didn't quit"
[ ! -e "$cfg/server.json" ] || fail "server.json is still there after Qixi quit"
echo "bridge: entry written by Setup, Qixi started by it on port $port, both apps' tools answered, a part placed with no git user name, server.json gone on quit"

echo "== 3. Qixi starts and simulates a divider with its own ngspice"
qixi sim
[ -d "$home/Documents/Qixi/_kb" ] || fail "Qixi made no knowledge base in Documents/Qixi"

# Only when the AppImage carries Niulang's native engine worker (Linux build-setup.sh's default since batch 41 o5;
# --without-native-engine leaves it out): the installed Qixi's engine builds the bracket (a feature edit's build) and loads its
# STEP back (an item's STEP opened) on the native worker, then once more with the worker removed (WebAssembly).
native="$opt/app/resources/occt-native"
if [ -d "$native" ]; then
  echo "== 3b. Niulang's engine with the native worker the app carries, then without it"
  tree_dir="$opt/app/resources/app/qixi"
  for mode in native wasm; do
    [ "$mode" = wasm ] && mv "$native" "$native.off"
    rc=0
    limited 300 "the $mode engine check" "$tmp/engine-$mode.out" "$tmp/engine-$mode.err" "${fake[@]}" ELECTRON_RUN_AS_NODE=1 \
      "$opt/app/qixi" "$tree_dir/packages/niulang-engine/native/installed-check.mjs" "$tree_dir" "$mode" || rc=$?
    [ "$mode" = wasm ] && mv "$native.off" "$native"
    cat "$tmp/engine-$mode.out"
    [ "$rc" = 0 ] || { show "$tmp/engine-$mode.err"; fail "Niulang's engine ($mode) in the installed Qixi"; }
  done
fi

echo "== 4. upgrade over the install, keeping the present designs folder"
# The person moved their designs since: an upgrade must leave their setting byte for byte.
cp -p "$kb_setting" "$tmp/kb.json.setup"
printf '{"path": "~/My designs", "mine": true}\n' >"$kb_setting"; cp "$kb_setting" "$tmp/kb.json.mine"
node -e 'const f=process.argv[1], fs=require("fs"); const r=JSON.parse(fs.readFileSync(f,"utf8")); r.version="0.0.1"; fs.writeFileSync(f, JSON.stringify(r,null,2))' "$opt/install.json"
setup install
[ "$(record version)" = "$version" ] || fail "install.json says $(record version) after the upgrade"
node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); const h=r.history.at(-1); if (h.action!=="upgrade"||h.from!=="0.0.1") { console.error(JSON.stringify(h)); process.exit(1) }' "$opt/install.json" || fail "the last action wasn't an upgrade from 0.0.1"
cmp -s "$kb_setting" "$tmp/kb.json.mine" || fail "the upgrade changed the designs folder: $(cat "$kb_setting")"
cp -p "$tmp/kb.json.setup" "$kb_setting"
qixi nosim

echo "== 5. Setup's --mcp face"
"${fake[@]}" "$(command -v node)" --no-warnings "$here/apps/setup/src/mcp-probe.ts" "$appimage" --mcp | tee "$tmp/mcp.out"
grep -q "carried=$version" "$tmp/mcp.out" || fail "--mcp doesn't report the carried Qixi $version"

echo "== 6. uninstall, keeping the knowledge base"
setup uninstall
[ ! -e "$opt/app" ] || fail "the app is still there"
[ ! -e "$home/.local/share/applications/qixi.desktop" ] || fail "the menu entry is still there"
[ -d "$home/Documents/Qixi/_kb" ] || fail "the knowledge base was touched"
echo "setup-appimage-check: ok (installed $version, the first request from an AI app worked with Qixi never opened, divider simulated with its own ngspice, upgraded with the designs folder kept, --mcp answered, Qixi's own bridge answered for Zhinü and Niulang and placed a part with no git user name, uninstalled, knowledge base kept)"
