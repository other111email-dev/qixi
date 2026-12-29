#!/usr/bin/env bash
# The Qixi server (Zhinü D0251): one process for Zhinü (at /) and Niulang (at /niulang/), one session at /rpc
# over one workspace. The menu's Qixi runs it (menu-entry.sh); zhinu-desktop.sh and niulang-desktop.sh use it too.
#   qixi-server.sh [start]      start it if it isn't running (or reuse it), open Zhinü in the browser
#   qixi-server.sh stop         stop it (and the separate servers of earlier versions: Zhinü's Vite on this port, Niulang's on 5183)
#   qixi-server.sh restart      stop, then start and open (the server loads its code only at start)
#   qixi-server.sh status       say whether it runs, its pid, and whether it is the Qixi server or an older one
# QIXI_PORT (default 5173, ZHINU_PORT is read too), QIXI_OPEN=/niulang/ opens Niulang instead,
# QIXI_NO_BROWSER=1 (or ZHINU_NO_BROWSER / NIULANG_NO_BROWSER) doesn't open the browser,
# QIXI_STATE_DIR where the log goes (default ~/.cache/qixi; its tests use a throwaway one).
#
# Pages (batch 41 d1, Q0051 amended): both apps' built pages (`dist/`, as the installed Qixi: ~4–5 s per open where
# Vite's dev mode took ~15 s and ~600 requests). start and restart first rebuild an app's pages when its source is
# newer than its dist/ (apps/qixi/src/build-pages.ts: the rule and its cost), and the server's pre-built JavaScript
# when stale (build-node.ts --if-stale, Q0053). A start that finds the server running leaves it alone (open pages
# keep their session) and only says when its pages are older than the source: restart rebuilds them.
#   QIXI_DEV=1        Vite's dev mode instead (pages from source, hot reload; nothing is built)
#   QIXI_REBUILD=0    serve dist/ as it is, even when stale (no build)
# If a page build fails, or there is no dist/ and QIXI_REBUILD=0, the server starts in dev mode and says so.
# Throwaway servers for trying edits (`pnpm --filter @zhinu/web dev --port 5180`, AGENTS.md) are Vite's dev mode as before.
# The knowledge base is Zhinü's (ZHINU_KB, else the one set in Zhinü's kb.json, else an existing
# ~/Desktop/Qixi, else an existing ~/Desktop/Zhinu Designs (its name before), else ~/Documents/Qixi: D0040,
# D0459, Q0004; the desktop app asks at first run).
#
# Servers are found by the port they listen on, not by a saved pid: `setsid` forks when it can't be a group
# leader, so the pid `$!` gave was setsid's own, gone at once, and pnpm ran Vite in a process group of its own,
# so killing pnpm's group left Vite running (seen twice on 2026-11-20). Stopping signals the server's process
# group.
set -u
REPO="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)"
PORT="${QIXI_PORT:-${ZHINU_PORT:-5173}}"
OLD_NIULANG_PORT="${NIULANG_APP_PORT:-5183}"
OPEN="${QIXI_OPEN:-/}"
URL="http://localhost:$PORT"
STATE="${QIXI_STATE_DIR:-${XDG_CACHE_HOME:-$HOME/.cache}/qixi}"
SUFFIX=$([ "$PORT" = 5173 ] && echo "" || echo "-$PORT")
LOG="$STATE/server$SUFFIX.log"
NO_BROWSER="${QIXI_NO_BROWSER:-${ZHINU_NO_BROWSER:-${NIULANG_NO_BROWSER:-}}}"
mkdir -p "$STATE"

say() {
  echo "Qixi server: $1"
  if [ -z "$NO_BROWSER" ] && command -v notify-send >/dev/null; then notify-send -i "$REPO/apps/zhinu/web/public/icon.svg" "Qixi server" "$1" || true; fi
}
answers() { curl -s -o /dev/null --max-time 2 "$URL"; }
# The Qixi server marks every answer with x-qixi-server; an older server without 3D doesn't.
is_qixi_up() { curl -s -I --max-time 2 "$URL/" 2>/dev/null | grep -qi '^x-qixi-server:'; }
# Which pages the running server serves (x-qixi-pages: built, dev or none); empty for a server of before batch 41.
pages_mode() { curl -s -I --max-time 2 "$URL/" 2>/dev/null | tr -d '\r' | sed -n 's/^[xX]-[qQ]ixi-[pP]ages: *//p' | head -1; }

use_node() {
  export NVM_DIR="$HOME/.nvm"
  # shellcheck disable=SC1091
  [ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh" && nvm use 24 >/dev/null
  true
}

# Prints which pages to start with (built or dev), rebuilding what is stale first (QIXI_DEV / QIXI_REBUILD above).
pick_pages() {
  if [ "${QIXI_DEV:-}" = 1 ]; then echo dev; return; fi
  if [ "${QIXI_REBUILD:-1}" = 0 ]; then
    if [ -f "${QIXI_DIST_ZHINU:-$REPO/apps/zhinu/web/dist}/index.html" ] && [ -f "${QIXI_DIST_NIULANG:-$REPO/apps/niulang/dist}/index.html" ]; then echo built
    else say "No built pages (and QIXI_REBUILD=0): starting in dev mode." >&2; echo dev; fi
    return
  fi
  # The server's own JavaScript (s1, Q0053): node-start.ts falls back to source when it's stale, so this only makes
  # the start faster; a failure is not fatal.
  node apps/qixi/src/build-node.ts --if-stale --quiet >>"$LOG" 2>&1 || echo "build-node failed (the server runs from source)" >>"$LOG"
  if ! node apps/qixi/src/build-pages.ts --check >>"$LOG" 2>&1; then
    say "Building the pages (the source is newer than the last build)…" >&2
    if ! node apps/qixi/src/build-pages.ts --if-stale >>"$LOG" 2>&1; then
      say "The page build failed (see $LOG): starting in dev mode." >&2
      echo dev
      return
    fi
  fi
  echo built
}

listener() {
  local p=""
  if command -v ss >/dev/null; then
    p=$(ss -ltnpH "sport = :$1" 2>/dev/null | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2)
  fi
  if [ -z "$p" ] && command -v lsof >/dev/null; then
    p=$(lsof -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | head -1)
  fi
  echo "$p"
}
cmdline() { tr '\0' ' ' <"/proc/$1/cmdline" 2>/dev/null; }

# stop_port <port> <pattern in its command line> <label>: only stops our own servers.
stop_port() {
  local port=$1 pattern=$2 label=$3 pid pgid
  pid=$(listener "$port")
  [ -z "$pid" ] && return 0
  if ! cmdline "$pid" | grep -Eq "$pattern"; then
    say "Port $port is used by another program (pid $pid), not the $label; left alone."
    return 1
  fi
  pgid=$(ps -o pgid= -p "$pid" | tr -d ' ')
  if [ -n "$pgid" ] && [ "$pgid" != "$(ps -o pgid= -p $$ | tr -d ' ')" ] && [ "$pgid" != "$(ps -o sid= -p "$pid" | tr -d ' ')" ]; then
    kill -TERM -- "-$pgid" 2>/dev/null || kill -TERM "$pid"
  else
    pgid=""
    kill -TERM "$pid"
  fi
  for _ in $(seq 1 60); do
    [ -z "$(listener "$port")" ] && break
    sleep 0.25
  done
  if [ -n "$(listener "$port")" ]; then
    if [ -n "$pgid" ]; then kill -KILL -- "-$pgid" 2>/dev/null; else kill -KILL "$pid" 2>/dev/null; fi
    sleep 0.5
  fi
  if [ -n "$(listener "$port")" ]; then
    say "Couldn't stop the $label on port $port (pid $pid)."
    return 1
  fi
}

stop_all() {
  local ok=0 any=0
  if [ -n "$(listener "$PORT")" ]; then any=1; stop_port "$PORT" "apps/qixi/src/main.ts|vite" "Qixi server" || ok=1; fi
  # Niulang's own server of batch 9–10, if it's still up.
  if [ -n "$(listener "$OLD_NIULANG_PORT")" ] && cmdline "$(listener "$OLD_NIULANG_PORT")" | grep -q vite; then any=1; stop_port "$OLD_NIULANG_PORT" vite "old Niulang server" || ok=1; fi
  if [ $any = 0 ]; then say "Not running."; return 0; fi
  [ $ok = 0 ] && say "Stopped."
  return $ok
}

start_all() {
  if answers; then
    if ! is_qixi_up; then
      say "An older server is running on port $PORT (before the Qixi server). Run: $0 restart"
      [ "$OPEN" = "/" ] || return 1
    elif [ "$(pages_mode)" = built ] && [ "${QIXI_REBUILD:-1}" != 0 ] && [ -z "${QIXI_DIST_ZHINU:-}${QIXI_DIST_NIULANG:-}" ]; then
      use_node
      (cd "$REPO" && node apps/qixi/src/build-pages.ts --check --quiet) || say "Its pages are older than the source. Run: $0 restart (rebuilds them)"
    fi
    return 0
  fi
  use_node
  cd "$REPO" || return 1
  : >"$LOG"
  local pages
  pages=$(pick_pages)
  say "Starting ($([ "$pages" = built ] && echo "built pages" || echo "Vite dev mode"))…"
  # --fork: always a new session, whether or not this shell is a group leader.
  if [ "$pages" = built ]; then
    QIXI_PORT="$PORT" QIXI_PAGES=built setsid --fork node apps/qixi/src/main.ts >>"$LOG" 2>&1 </dev/null 9>&-
  else
    QIXI_PORT="$PORT" QIXI_PAGES= setsid --fork node apps/qixi/src/main.ts >>"$LOG" 2>&1 </dev/null 9>&-
  fi
  for _ in $(seq 1 240); do
    answers && break
    sleep 0.5
  done
  if ! answers; then
    say "Couldn't start. See $LOG"
    return 1
  fi
}

open_browser() {
  [ -n "$NO_BROWSER" ] && return 0
  xdg-open "$URL$OPEN" >/dev/null 2>&1 9>&- &
}

# One start, restart or stop at a time (batch 41 review rs): a start can take ~30 s now (a page build), and two at once
# (the menu clicked twice) would build into the same dist/ together and start two servers on one port. The second
# waits, then finds the first's server and reuses it. The lock's file descriptor is closed for the server and the
# browser (they'd hold it for their whole life otherwise).
take_lock() {
  command -v flock >/dev/null || return 0
  exec 9>"$STATE/start$SUFFIX.lock"
  flock -w 600 9 || { say "Another start of the Qixi server on port $PORT is still running."; exit 1; }
}

case "${1:-start}" in
  stop) take_lock; stop_all ;;
  restart)
    take_lock
    stop_all || exit 1
    start_all || exit 1
    open_browser
    ;;
  status)
    pid=$(listener "$PORT")
    if [ -z "$pid" ]; then echo "Qixi server: not running on port $PORT"; exit 1; fi
    if is_qixi_up; then
      m=$(pages_mode)
      case "$m" in built) m="built pages (dist/)" ;; dev) m="Vite dev mode" ;; none) m="no pages" ;; *) m="pages unknown" ;; esac
      echo "Qixi server: running on port $PORT (pid $pid, $m): open $URL/ (3D on a page of its own: $URL/niulang/)"
    else echo "Qixi server: port $PORT has an older server without 3D (pid $pid); restart switches to the Qixi server"; fi
    o=$(listener "$OLD_NIULANG_PORT")
    [ -n "$o" ] && cmdline "$o" | grep -q vite && echo "The separate 3D server of earlier versions is still on port $OLD_NIULANG_PORT (pid $o): stop removes it."
    true
    ;;
  start)
    take_lock
    start_all || exit 1
    open_browser
    ;;
  *)
    echo "usage: $0 [start|stop|restart|status]" >&2
    exit 2
    ;;
esac
