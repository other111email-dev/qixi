#!/usr/bin/env bash
# setup-package-check.sh: the packaged Setup's check on Windows and macOS (Qixi Q0049, batch 39 n5), the same steps as
# setup-appimage-check.sh on Linux, run by .github/workflows/setup.yml on each runner. On a fake home (HOME,
# USERPROFILE, LOCALAPPDATA, APPDATA in one temp folder); meant for a fresh CI machine, never for a person's computer
# (on Windows the uninstall entry goes into the runner's HKCU, and is checked gone again at the end).
#   1. Setup installs the Qixi it carries (Windows: %LOCALAPPDATA%\Programs\Qixi\app, the uninstall entry, the folder
#      links back as junctions; macOS: ~/Applications/Qixi.app, still validly signed ad hoc);
#   2. the installed Qixi starts (its smoke check, as `pnpm desktop:check`) over a knowledge base in Documents/Qixi and
#      simulates a divider with its own ngspice (ZHINU_SMOKE_SIM);
#   3. Setup upgrades over that install (install.json set to an older version first), and Qixi starts again;
#   4. Setup's --mcp face answers (its four tools; carried = the version inside), from the download itself and unpacked;
#   5. Qixi's own bridge (batch 40 c2), as setup-appimage-check.sh: Setup's entry in a fake Claude Code config, that exact
#      command with Qixi not running (it starts Qixi in the background), list_cells and niulang_cells, /niulang/ on that
#      server, server.json gone on quit (macOS; Windows can only stop a windowless Qixi by force, which runs no quit
#      handler, so there the file is checked to be stale, which the bridge ignores);
#   6. Setup uninstalls, keeping the knowledge base.
#
#   scripts/setup-package-check.sh <Qixi-Setup-…-windows-x64.exe | Qixi-Setup-…-macos-<arch>.zip> <setup unpacked dir> [--keep]
#     <setup unpacked dir>  build-setup.sh's setup-<win32|darwin>-unpacked (for the --mcp probe of the plain program)
# Run from a checkout with `pnpm install` done (the --mcp probe uses apps/setup's MCP client).
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
download=${1:?usage: setup-package-check.sh <Setup download> <setup unpacked dir> [--keep]}
unpacked=${2:?usage: setup-package-check.sh <Setup download> <setup unpacked dir> [--keep]}
keep=${3:-}
case "$(uname -s)" in Darwin) os=darwin ;; MINGW*|MSYS*|CYGWIN*) os=win32 ;; *) echo "setup-package-check: Windows or macOS only (Linux: setup-appimage-check.sh)" >&2; exit 2 ;; esac
tmp=$(mktemp -d "${TMPDIR:-/tmp}/qixi-setup-package-XXXXXX")
# The Qixi the bridge starts (step 5) runs on its own: stopped on the way out, whatever happened.
stop_bg() { node -e 'try{process.kill(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).pid)}catch{}' "$tmp/home/.config/zhinu/server.json" 2>/dev/null || true; }
[ "$keep" = --keep ] && { echo "fake home kept in $tmp/home"; trap stop_bg EXIT; } || trap 'stop_bg; rm -rf "$tmp"' EXIT
home="$tmp/home"
mkdir -p "$home/Documents"
fail() { echo "setup-package-check: FAILED: $*" >&2; exit 1; }
win() { cygpath -w "$1"; }

if [ "$os" = win32 ]; then
  # Windows programs need the system's own variables (SystemRoot, TEMP …): keep the environment, move the home.
  fake=(env "HOME=$home" "USERPROFILE=$(win "$home")" "LOCALAPPDATA=$(win "$home/AppData/Local")" "APPDATA=$(win "$home/AppData/Roaming")")
  mkdir -p "$home/AppData/Local" "$home/AppData/Roaming"
  setup_prog=$download
  plain_setup="$unpacked/qixi-setup.exe"
  opt="$home/AppData/Local/Programs/Qixi"
  installed="$opt/app"; qixi_prog="$installed/qixi.exe"; record_file="$opt/install.json"
  spice_tail='ngspice\\bin\\ngspice_con.exe'
  uninstall_key='HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Qixi'
else
  fake=(env -i "HOME=$home" "USER=${USER:-runner}" "LANG=${LANG:-en_US.UTF-8}" "PATH=/usr/bin:/bin:/usr/sbin:/sbin" "TMPDIR=$tmp/")
  # Unpack the download as a person's Archive Utility would (ditto keeps the bundle's links and signature).
  mkdir -p "$tmp/download"
  ditto -x -k "$download" "$tmp/download"
  setup_app=$(ls -d "$tmp/download/"*.app | head -1)
  setup_prog="$setup_app/Contents/MacOS/$(plutil -extract CFBundleExecutable raw -o - "$setup_app/Contents/Info.plist")"
  plain_app=$(ls -d "$unpacked/"*.app | head -1)
  plain_setup="$plain_app/Contents/MacOS/$(plutil -extract CFBundleExecutable raw -o - "$plain_app/Contents/Info.plist")"
  installed="$home/Applications/Qixi.app"
  record_file="$home/Library/Application Support/Qixi Setup/install.json"
  qixi_prog=""  # read from install.json once installed
  spice_tail='Qixi.app/Contents/Resources/ngspice/bin/ngspice'
fi

setup() { # setup install|uninstall: Setup's window, hidden, clicks only that (QIXI_SETUP_SMOKE_FLOW)
  local res="$tmp/setup-$1.result"
  rm -f "$res"
  # The result also goes to a file: Windows' portable wrapper doesn't pass the app's output on.
  "${fake[@]}" QIXI_SETUP_SMOKE=1 QIXI_SETUP_SMOKE_FLOW="$1" QIXI_SETUP_SMOKE_OUT="$([ "$os" = win32 ] && win "$res" || echo "$res")" \
    "$setup_prog" >"$tmp/setup-$1.out" 2>"$tmp/setup-$1.err" || true
  # The portable wrapper may return before the unpacked Setup is done: wait for its line (at most 3 minutes).
  for _ in $(seq 1 180); do [ -s "$res" ] && break; sleep 1; done
  cat "$res" 2>/dev/null || true
  grep -q "QIXI_SETUP_SMOKE ok" "$res" 2>/dev/null || { tail -20 "$tmp/setup-$1.err" >&2; fail "Setup $1"; }
}
record() { node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); console.log(process.argv[2].split(".").reduce((o,k)=>o?.[k], r))' "$([ "$os" = win32 ] && win "$record_file" || echo "$record_file")" "$1"; }
qixi() { # the installed Qixi's own smoke check; $1 = sim or nosim
  local sim=0 try; [ "$1" = sim ] && sim=1
  for try in 1 2; do
    if "${fake[@]}" ZHINU_SMOKE=1 ZHINU_SMOKE_SIM=$sim ZHINU_KB="$([ "$os" = win32 ] && win "$home/Documents/Qixi" || echo "$home/Documents/Qixi")" \
      ZHINU_CONFIG_DIR="$([ "$os" = win32 ] && win "$home/.config/zhinu" || echo "$home/.config/zhinu")" \
      "$qixi_prog" 2>"$tmp/qixi.err" >"$tmp/qixi.out"; then grep "ZHINU_SMOKE" "$tmp/qixi.out"; break; fi
    grep "ZHINU_SMOKE" "$tmp/qixi.out" || true
    # One retry, said out loud: the hidden window's page capture sometimes comes back empty (seen once in n1b).
    [ "$try" = 1 ] && echo "setup-package-check: Qixi's smoke check failed; trying once more" || { tail -30 "$tmp/qixi.err" >&2; fail "Qixi's smoke check"; }
  done
  if [ "$sim" = 1 ]; then
    grep -E "^ZHINU_SMOKE_SIM ok .*bundled=true .*path=.*$spice_tail" "$tmp/qixi.out" || fail "the divider didn't simulate with Qixi's own ngspice"
  fi
}

echo "== 1. install"
setup install
[ -f "$record_file" ] || fail "no install.json at $record_file"
version=$(record version); echo "installed Qixi $version"
if [ "$os" = win32 ]; then
  [ -f "$qixi_prog" ] || fail "no $qixi_prog"
  MSYS_NO_PATHCONV=1 reg query "$uninstall_key" /v DisplayVersion | grep -q "$version" || fail "no uninstall entry for $version"
  # The folder links came back as junctions (payload format 2), none as symbolic links (they'd need admin rights).
  pwsh -NoProfile -Command "\$all = @(Get-ChildItem -LiteralPath '$(win "$installed")' -Recurse -Force -Attributes ReparsePoint); \$sym = @(\$all | Where-Object { \$_.LinkType -ne 'Junction' }); Write-Output \"links: \$(\$all.Count) junctions, \$(\$sym.Count) other\"; if (\$all.Count -eq 0 -or \$sym.Count -ne 0) { exit 1 }" \
    || fail "the installed app's folder links aren't all junctions"
else
  qixi_prog=$(record executable)   # install.json holds the program's full path
  [ -x "$qixi_prog" ] || fail "no Qixi program at $qixi_prog"
  codesign --verify --deep --strict "$installed" || fail "the installed Qixi.app's signature isn't valid"
fi

echo "== 2. Qixi starts and simulates a divider with its own ngspice"
qixi sim
[ -d "$home/Documents/Qixi/_kb" ] || fail "Qixi made no knowledge base in Documents/Qixi"

echo "== 3. upgrade over the install"
node -e 'const f=process.argv[1], fs=require("fs"); const r=JSON.parse(fs.readFileSync(f,"utf8")); r.version="0.0.1"; fs.writeFileSync(f, JSON.stringify(r,null,2))' "$([ "$os" = win32 ] && win "$record_file" || echo "$record_file")"
setup install
[ "$(record version)" = "$version" ] || fail "install.json says $(record version) after the upgrade"
node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); const h=r.history.at(-1); if (h.action!=="upgrade"||h.from!=="0.0.1") { console.error(JSON.stringify(h)); process.exit(1) }' "$([ "$os" = win32 ] && win "$record_file" || echo "$record_file")" || fail "the last action wasn't an upgrade from 0.0.1"
qixi nosim

echo "== 4. Setup's --mcp face (the download itself, which AI apps are pointed at, and the plain program)"
for prog in "$setup_prog" "$plain_setup"; do
  "${fake[@]}" node --no-warnings "$here/apps/setup/src/mcp-probe.ts" "$prog" --mcp | tee "$tmp/mcp.out"
  grep -q "carried=$version" "$tmp/mcp.out" || fail "--mcp of $prog doesn't report the carried Qixi $version"
done

echo "== 5. Qixi's own bridge"
cfg="$home/.config/zhinu"
cfgf() { if [ "$os" = win32 ]; then win "$cfg/server.json"; else echo "$cfg/server.json"; fi; }
[ ! -e "$cfg/server.json" ] || fail "a server.json is left from an earlier Qixi"
echo '{}' >"$home/.claude.json"   # Claude Code is "on this computer"
"${fake[@]}" node --no-warnings "$here/apps/setup/src/bridge-probe.ts" connect claude-code || fail "Setup couldn't write the bridge entry"
node -e 'const e=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).mcpServers.qixi; if (e.command!==process.argv[2]||e.env?.ELECTRON_RUN_AS_NODE!=="1"||!/packages[\\/]mcp[\\/]src[\\/]main\.ts$/.test(e.args[0])) { console.error(JSON.stringify(e)); process.exit(1) }' \
  "$([ "$os" = win32 ] && win "$home/.claude.json" || echo "$home/.claude.json")" "$(record executable)" || fail "the bridge entry isn't the installed Qixi's program on its bridge"
[ -n "$(ls -A "$home/.config/qixi-setup/backups/claude-code" 2>/dev/null)" ] || fail "no backup of ~/.claude.json in Setup's folder"
# QIXI_PORT=0: the Qixi it starts takes a free port and the bridge never falls back to 5173. ZHINU_KB: the knowledge
# base Qixi would otherwise ask for on its first start.
"${fake[@]}" ZHINU_KB="$([ "$os" = win32 ] && win "$home/Documents/Qixi" || echo "$home/Documents/Qixi")" QIXI_PORT=0 \
  node --no-warnings "$here/apps/setup/src/bridge-probe.ts" "$([ "$os" = win32 ] && win "$home/.claude.json" || echo "$home/.claude.json")" "$tmp/bridge.err" | tee "$tmp/bridge.out"
grep -q "^bridge-probe: ok" "$tmp/bridge.out" || { cat "$tmp/bridge.err" >&2; fail "Qixi's own bridge"; }
grep "zhinu-mcp:" "$tmp/bridge.err" | head -3
grep -q "started Qixi in the background" "$tmp/bridge.err" || fail "the bridge didn't start Qixi itself"
port=$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).port' "$(cfgf)") || fail "no server.json while Qixi runs"
bgpid=$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).pid' "$(cfgf)")
[ "$port" != 5173 ] || fail "the check's Qixi is on 5173"
node -e 'fetch(process.argv[1]).then(async (r) => { const t = await r.text(); if (r.status !== 200 || !t.includes("/niulang/")) { console.error(r.status, t.slice(0, 200)); process.exit(1) } console.log("/niulang/ opens on port " + process.argv[2]) })' "http://127.0.0.1:$port/niulang/" "$port" || fail "/niulang/ didn't open on the installed server"
alive() { node -e 'try{process.kill(Number(process.argv[1]),0)}catch(e){process.exit(e.code==="EPERM"?0:1)}' "$1"; }
node -e 'process.kill(Number(process.argv[1]), "SIGTERM")' "$bgpid"
for _ in $(seq 1 40); do alive "$bgpid" || break; sleep 0.5; done
! alive "$bgpid" || fail "Qixi didn't quit"
if [ "$os" = darwin ]; then
  [ ! -e "$cfg/server.json" ] || fail "server.json is still there after Qixi quit"
else
  # Stopped by force (no quit handler ran): the file may stay, naming a process that is gone, which readers ignore.
  [ ! -e "$cfg/server.json" ] || ! alive "$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).pid' "$(cfgf)")" || fail "server.json names a live process"
  rm -f "$cfg/server.json"
fi
echo "bridge: entry written by Setup, Qixi started by it on port $port, both apps' tools answered, Qixi stopped"

echo "== 6. uninstall, keeping the knowledge base"
setup uninstall
[ ! -e "$installed" ] || fail "the app is still there"
[ -d "$home/Documents/Qixi/_kb" ] || fail "the knowledge base was touched"
if [ "$os" = win32 ]; then
  ! MSYS_NO_PATHCONV=1 reg query "$uninstall_key" >/dev/null 2>&1 || fail "the uninstall entry is still there"
fi
echo "setup-package-check: ok on $os (installed $version, Qixi started, divider simulated with its own ngspice, upgraded, --mcp answered, Qixi's own bridge started Qixi and answered for Zhinü and Niulang, uninstalled, knowledge base kept)"
