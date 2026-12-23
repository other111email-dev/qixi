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
# Every start of Setup, Qixi and the probes runs under a time limit (batch 40 q4: the first Windows run hung 37 min in
# step 2 with nothing printed): on a timeout its whole process tree is stopped, and on a timeout or failure the tail of
# its output and the smoke steps Qixi reached are printed before the check fails.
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
# Windows: the fake home sits as deep as a real one with a 20-character user name (C:\Users\<20>, 29 characters:
# C:\q\qx-<16>\home), and %TEMP% is inside it as for a person, so the portable .exe unpacks Setup exactly as deep as
# on such a person's computer (batch 40 q5: the runner's own temp folder put the first run's fake home 100 characters
# deep, and Windows' 260-character path limit lost a file). Elsewhere a temp folder.
if [ "$os" = win32 ]; then
  mkdir -p /c/q
  tmp=$(mktemp -d /c/q/qx-XXXXXXXXXXXXXXXX)
  [ "$(cygpath -w "$tmp/home" | wc -c)" = 30 ] || { echo "setup-package-check: the fake home isn't 29 characters deep: $(cygpath -w "$tmp/home")" >&2; exit 1; }
else
  tmp=$(mktemp -d "${TMPDIR:-/tmp}/qixi-setup-package-XXXXXX")
fi
# The Qixi the bridge starts (step 5) runs on its own: stopped on the way out, whatever happened.
stop_bg() { node -e 'try{process.kill(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).pid)}catch{}' "$tmp/home/.config/zhinu/server.json" 2>/dev/null || true; }
[ "$keep" = --keep ] && { echo "fake home kept in $tmp/home"; trap stop_bg EXIT; } || trap 'stop_bg; rm -rf "$tmp"' EXIT
home="$tmp/home"
mkdir -p "$home/Documents"
fail() { echo "setup-package-check: FAILED: $*" >&2; exit 1; }
win() { cygpath -w "$1"; }
# Native path for the program being run (Windows programs get Windows paths).
nat() { if [ "$os" = win32 ]; then win "$1"; else echo "$1"; fi; }

# Time limits (seconds), generous for a slow runner: Setup's install unpacks ~750 MB (5.5 min on the first Windows run).
LIMIT_SETUP=1200; LIMIT_QIXI=600; LIMIT_PROBE=600
descendants() { local c; for c in $(pgrep -P "$1" 2>/dev/null || true); do descendants "$c"; echo "$c"; done; }
kill_tree() { # kill_tree <pid>: the process and everything it started
  local pid=$1 w
  if [ "$os" = win32 ]; then
    # $! is Git Bash's own number for the process; taskkill /T needs Windows' and stops the whole tree (a GUI
    # program's renderer, GPU and worker processes). Then by program name: on a CI runner only this check runs them.
    w=$(cat "/proc/$pid/winpid" 2>/dev/null || true)
    [ -n "$w" ] && taskkill //T //F //PID "$w" >/dev/null 2>&1 || true
    kill -9 "$pid" 2>/dev/null || true
    for im in qixi.exe qixi-setup.exe ngspice_con.exe "$(basename "$download")"; do taskkill //T //F //IM "$im" >/dev/null 2>&1 || true; done
  else
    local all; all="$(descendants "$pid") $pid"
    # shellcheck disable=SC2086
    kill -9 $all 2>/dev/null || true
  fi
}
limited() { # limited <seconds> <what> <stdout file> <stderr file> <command…>: 124 when it ran out of time (then stopped)
  local secs=$1 what=$2 out=$3 err=$4 pid waited=0; shift 4
  "$@" >"$out" 2>"$err" &
  pid=$!
  while kill -0 "$pid" 2>/dev/null; do
    if [ "$waited" -ge "$secs" ]; then
      echo "setup-package-check: $what still running after ${secs} s: stopping it and everything it started" >&2
      kill_tree "$pid"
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

# The check's own probes run on the Node that runs this script, by its full path: on macOS the fake environment has
# only the system PATH (as a program started from Finder does), which has no node. The programs under test get that PATH.
node_bin="$(command -v node)"

if [ "$os" = win32 ]; then
  # Windows programs need the system's own variables (SystemRoot, TEMP …): keep the environment, move the home.
  # TEMP and TMP as a person's (%LOCALAPPDATA%\Temp): where the portable .exe unpacks Setup (NSIS's $TEMP).
  fake=(env "HOME=$home" "USERPROFILE=$(win "$home")" "LOCALAPPDATA=$(win "$home/AppData/Local")" "APPDATA=$(win "$home/AppData/Roaming")"
    "TEMP=$(win "$home/AppData/Local/Temp")" "TMP=$(win "$home/AppData/Local/Temp")")
  mkdir -p "$home/AppData/Local/Temp" "$home/AppData/Roaming"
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
  local rc=0
  limited "$LIMIT_SETUP" "Setup $1" "$tmp/setup-$1.out" "$tmp/setup-$1.err" \
    "${fake[@]}" QIXI_SETUP_SMOKE=1 QIXI_SETUP_SMOKE_FLOW="$1" QIXI_SETUP_SMOKE_OUT="$(nat "$res")" "$setup_prog" || rc=$?
  # The portable wrapper may return before the unpacked Setup is done: wait for its line (at most 3 minutes).
  if [ "$rc" != 124 ]; then for _ in $(seq 1 180); do [ -s "$res" ] && break; sleep 1; done; fi
  cat "$res" 2>/dev/null || true
  grep -q "QIXI_SETUP_SMOKE ok" "$res" 2>/dev/null || { show "$tmp/setup-$1.out" "$tmp/setup-$1.err"; fail "Setup $1 ($([ "$rc" = 124 ] && echo "timed out" || echo "exit $rc"))"; }
}
record() { node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); console.log(process.argv[2].split(".").reduce((o,k)=>o?.[k], r))' "$([ "$os" = win32 ] && win "$record_file" || echo "$record_file")" "$1"; }
qixi() { # the installed Qixi's own smoke check; $1 = sim or nosim
  local sim=0 try rc steps="$tmp/qixi-steps.log"; [ "$1" = sim ] && sim=1
  for try in 1 2; do
    rm -f "$steps"; rc=0
    # ZHINU_SMOKE_LOG: Qixi's smoke steps, each as it starts (main.mjs); ELECTRON_ENABLE_LOGGING: Chromium's own log on stderr.
    limited "$LIMIT_QIXI" "Qixi's smoke check" "$tmp/qixi.out" "$tmp/qixi.err" \
      "${fake[@]}" ZHINU_SMOKE=1 ZHINU_SMOKE_SIM=$sim ZHINU_SMOKE_LOG="$(nat "$steps")" ELECTRON_ENABLE_LOGGING=1 \
      ZHINU_KB="$(nat "$home/Documents/Qixi")" ZHINU_CONFIG_DIR="$(nat "$home/.config/zhinu")" "$qixi_prog" || rc=$?
    if [ "$rc" = 0 ]; then grep "ZHINU_SMOKE" "$tmp/qixi.out" | grep -v "ZHINU_SMOKE_STEP" || true; break; fi
    echo "setup-package-check: Qixi's smoke check $([ "$rc" = 124 ] && echo "timed out" || echo "failed (exit $rc)"); the steps it reached:" >&2
    cat "$steps" >&2 2>/dev/null || echo "(no steps written: it stopped before its first module ran, or couldn't write $steps)" >&2
    grep "ZHINU_SMOKE" "$tmp/qixi.out" | grep -v "ZHINU_SMOKE_STEP" >&2 || true
    show "$tmp/qixi.out" "$tmp/qixi.err"
    # One retry, said out loud: the hidden window's page capture sometimes comes back empty (seen once in n1b). Not after
    # a timeout: a hang would only hang again.
    [ "$try" = 1 ] && [ "$rc" != 124 ] && echo "setup-package-check: trying once more" || fail "Qixi's smoke check"
  done
  if [ "$sim" = 1 ]; then
    grep -E "^ZHINU_SMOKE_SIM ok .*bundled=true .*path=.*$spice_tail" "$tmp/qixi.out" || fail "the divider didn't simulate with Qixi's own ngspice"
  fi
}

echo "== 1. install (from the download, as a person runs it$([ "$os" = win32 ] && echo ": the portable .exe unpacks Setup into %TEMP%, fake home $(win "$home")"))"
setup install
[ -f "$record_file" ] || fail "no install.json at $record_file"
version=$(record version); echo "installed Qixi $version"
kb_setting="$home/.config/zhinu/kb.json"
[ "$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).path' "$(nat "$kb_setting")")" = "$(nat "$home/Documents/Qixi")" ] || fail "Setup's install didn't keep Documents/Qixi as the designs folder"
cp "$kb_setting" "$tmp/kb.json.setup"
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
cmp -s "$kb_setting" "$tmp/kb.json.setup" || fail "the upgrade changed the designs folder"
qixi nosim

echo "== 4. Setup's --mcp face (the program AI apps are pointed at, and the plain program)"
if [ "$os" = win32 ]; then
  # Not the portable download: it unpacks Setup and the whole Qixi it carries into %TEMP% on every start, and an AI
  # app gave up before it answered (Setup run 50381594641). AI apps and "Add or remove programs" run the plain copy
  # Setup keeps without the payload (batch 40 q6, core/install.ts keepSetupFolder).
  kept=$(record setupCopy)
  [ -n "$kept" ] && [ "$kept" != undefined ] || fail "install.json names no kept copy of Setup"
  kept_u=$(cygpath -u "$kept")
  [ -f "$kept_u" ] || fail "the kept copy of Setup ($kept) isn't there"
  [ "$(cd "$(dirname "$kept_u")" && pwd)" = "$(cd "$opt/setup" && pwd)" ] || fail "the kept copy of Setup isn't in $opt/setup"
  for pl in qp qixi-payload; do [ ! -e "$opt/setup/resources/$pl" ] || fail "the kept copy of Setup carries the Qixi payload (resources/$pl)"; done
  MSYS_NO_PATHCONV=1 reg query "$uninstall_key" /v UninstallString | grep -qF "$kept" || fail "the uninstall entry doesn't run the kept copy of Setup"
  echo "kept Setup: $kept ($(du -sm "$opt/setup" | cut -f1) MB, no payload)"
fi
# One probe: <label> <expect: carried|installed> <extra env…> -- <command> <args…>. The probe prints the server's own
# stderr if it fails (batch 40 q6 round 2).
probe() {
  local label=$1 expect=$2; shift 2
  local extra=(); while [ "$1" != -- ]; do extra+=("$1"); shift; done; shift
  local t0=$SECONDS
  limited "$LIMIT_PROBE" "the MCP probe of $label" "$tmp/mcp.out" "$tmp/mcp.err" "${fake[@]}" ${extra[@]+"${extra[@]}"} "$node_bin" --no-warnings "$here/apps/setup/src/mcp-probe.ts" "$@" \
    || { show "$tmp/mcp.out" "$tmp/mcp.err"; return 1; }
  cat "$tmp/mcp.out"
  echo "MCP face of $label answered in $((SECONDS - t0)) s"
  grep -q "$expect=$version" "$tmp/mcp.out" || { echo "the MCP face of $label doesn't report $expect=$version" >&2; return 1; }
}
if [ "$os" = win32 ]; then
  # On Windows the entry Setup writes runs Setup's MCP face as Node (ELECTRON_RUN_AS_NODE=1 on
  # resources/app/setup/src/mcp-main.ts, core/install.ts windowsSetupEntry): the kept copy started with --mcp exited
  # before it answered (Setup run 50394542785). Probed as written: the kept copy, then the plain program.
  probe "the kept Setup" installed ELECTRON_RUN_AS_NODE=1 -- "$kept_u" "$(win "$opt/setup/resources/app/setup/src/mcp-main.ts")" \
    || fail "the kept Setup's MCP face (as AI apps start it)"
  probe "the plain Setup program" carried ELECTRON_RUN_AS_NODE=1 -- "$plain_setup" "$(win "$unpacked/resources/app/setup/src/mcp-main.ts")" \
    || fail "the plain Setup program's MCP face"
  # For the record only: the Electron app's own --mcp, which no Windows entry uses any more.
  probe "the plain program with --mcp (not used on Windows)" carried -- "$plain_setup" --mcp \
    && echo "note: --mcp also answers on Windows" || echo "note: --mcp of the Electron app doesn't answer on Windows (no entry uses it)"
else
  for prog in "$setup_prog" "$plain_setup"; do
    probe "$prog" carried -- "$prog" --mcp || fail "--mcp of $prog"
  done
fi

echo "== 5. Qixi's own bridge"
cfg="$home/.config/zhinu"
cfgf() { if [ "$os" = win32 ]; then win "$cfg/server.json"; else echo "$cfg/server.json"; fi; }
[ ! -e "$cfg/server.json" ] || fail "a server.json is left from an earlier Qixi"
echo '{}' >"$home/.claude.json"   # Claude Code is "on this computer"
limited "$LIMIT_PROBE" "Setup's bridge entry" "$tmp/connect.out" "$tmp/connect.err" "${fake[@]}" "$node_bin" --no-warnings "$here/apps/setup/src/bridge-probe.ts" connect claude-code \
  || { show "$tmp/connect.out" "$tmp/connect.err"; fail "Setup couldn't write the bridge entry"; }
cat "$tmp/connect.out"
node -e 'const e=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).mcpServers.qixi; if (e.command!==process.argv[2]||e.env?.ELECTRON_RUN_AS_NODE!=="1"||!/packages[\\/]mcp[\\/]src[\\/]main\.ts$/.test(e.args[0])) { console.error(JSON.stringify(e)); process.exit(1) }' \
  "$([ "$os" = win32 ] && win "$home/.claude.json" || echo "$home/.claude.json")" "$(record executable)" || fail "the bridge entry isn't the installed Qixi's program on its bridge"
[ -n "$(ls -A "$home/.config/qixi-setup/backups/claude-code" 2>/dev/null)" ] || fail "no backup of ~/.claude.json in Setup's folder"
# QIXI_PORT=0: the Qixi it starts takes a free port and the bridge never falls back to 5173. No
# ZHINU_KB: the designs folder comes only from what Setup's Install click kept (Zhinü D0525), so nothing is asked.
# No git user name, as on most testers' computers (batch 40 q3; the AppImage check does the same): the bridge's agent
# acts for "Guest" and must still place parts (the probe creates a cell and places R1). Run from the fake home, not
# the checkout, whose own git config could name someone; no system git config either.
cd "$home"
! "${fake[@]}" GIT_CONFIG_NOSYSTEM=1 git config user.name >/dev/null 2>&1 || fail "the fake home has a git user name"
# With KiCad's libraries in the app (build-setup.sh's default, D0523) the probe also places a named chip with its footprint.
carried=""; [ -n "$(find "$installed" -type d -path '*esources/kicad/symbols' -print -quit)" ] && carried=kicad
limited "$LIMIT_PROBE" "the bridge probe" "$tmp/bridge.out" "$tmp/bridge-probe.err" "${fake[@]}" GIT_CONFIG_NOSYSTEM=1 QIXI_PORT=0 \
  "$node_bin" --no-warnings "$here/apps/setup/src/bridge-probe.ts" "$(nat "$home/.claude.json")" "$(nat "$tmp/bridge.err")" $carried || true
cd "$here"
cat "$tmp/bridge.out"
grep -q "^bridge-probe: ok" "$tmp/bridge.out" || { show "$tmp/bridge.out" "$tmp/bridge-probe.err" "$tmp/bridge.err"; fail "Qixi's own bridge"; }
grep -q "placed R1" "$tmp/bridge.out" || fail "the bridge didn't place a part with no git user name"
grep "zhinu-mcp:" "$tmp/bridge.err" | head -3
grep -q "started Qixi in the background" "$tmp/bridge.err" || fail "the bridge didn't start Qixi itself"
port=$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).port' "$(cfgf)") || fail "no server.json while Qixi runs"
bgpid=$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).pid' "$(cfgf)")
[ "$port" != 5173 ] || fail "the check's Qixi is on 5173"
node -e 'const f = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")), u = `http://127.0.0.1:${f.port}/niulang/`; (async () => { const out = await fetch(u); if (out.status !== 401 || (await out.text()).includes("/assets/")) { console.error("without signing in:", out.status); process.exit(1) } const r = await fetch(u, { headers: { authorization: `Bearer ${f.token}` } }), t = await r.text(); if (r.status !== 200 || !t.includes("/niulang/")) { console.error(r.status, t.slice(0, 200)); process.exit(1) } console.log(`/niulang/ opens on port ${f.port}, signed in only`) })()' "$(cfgf)" || fail "/niulang/ didn't open on the installed server, or opened without signing in"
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
