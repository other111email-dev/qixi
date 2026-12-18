#!/usr/bin/env bash
# The Qixi server (Zhinü D0251): one process for Zhinü (at /) and Niulang (at /niulang/), one session at /rpc
# over one workspace. zhinu-desktop.sh and niulang-desktop.sh use this; run it directly too.
#   qixi-server.sh [start]      start it if it isn't running (or reuse it), open Zhinü in the browser
#   qixi-server.sh stop         stop it (and the separate servers of earlier versions: Zhinü's Vite on this port, Niulang's on 5183)
#   qixi-server.sh restart      stop, then start and open (the server loads its code only at start)
#   qixi-server.sh status       say whether it runs, its pid, and whether it is the Qixi server or an older one
# QIXI_PORT (default 5173, ZHINU_PORT is read too), QIXI_OPEN=/niulang/ opens Niulang instead,
# QIXI_NO_BROWSER=1 (or ZHINU_NO_BROWSER / NIULANG_NO_BROWSER) doesn't open the browser.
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
STATE="${XDG_CACHE_HOME:-$HOME/.cache}/qixi"
SUFFIX=$([ "$PORT" = 5173 ] && echo "" || echo "-$PORT")
LOG="$STATE/server$SUFFIX.log"
NO_BROWSER="${QIXI_NO_BROWSER:-${ZHINU_NO_BROWSER:-${NIULANG_NO_BROWSER:-}}}"
mkdir -p "$STATE"

say() {
  echo "Qixi server: $1"
  if [ -z "$NO_BROWSER" ] && command -v notify-send >/dev/null; then notify-send -i "$REPO/apps/zhinu/web/public/icon.svg" "Qixi server" "$1" || true; fi
}
answers() { curl -s -o /dev/null --max-time 2 "$URL"; }
# The Qixi server marks every answer with x-qixi-server; an older Zhinü-only server doesn't.
is_qixi_up() { curl -s -I --max-time 2 "$URL/" 2>/dev/null | grep -qi '^x-qixi-server:'; }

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
      say "An older Zhinü server is running on port $PORT (before the Qixi server). Run: $0 restart"
      [ "$OPEN" = "/" ] || return 1
    fi
    return 0
  fi
  export NVM_DIR="$HOME/.nvm"
  # shellcheck disable=SC1091
  [ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh" && nvm use 24 >/dev/null
  cd "$REPO" || return 1
  say "Starting…"
  # --fork: always a new session, whether or not this shell is a group leader.
  QIXI_PORT="$PORT" setsid --fork node apps/qixi/src/main.ts >"$LOG" 2>&1 </dev/null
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
  xdg-open "$URL$OPEN" >/dev/null 2>&1 &
}

case "${1:-start}" in
  stop) stop_all ;;
  restart)
    stop_all || exit 1
    start_all || exit 1
    open_browser
    ;;
  status)
    pid=$(listener "$PORT")
    if [ -z "$pid" ]; then echo "Qixi server: not running on port $PORT"; exit 1; fi
    if is_qixi_up; then echo "Qixi server: running on port $PORT (pid $pid): Zhinü at $URL/, Niulang at $URL/niulang/"
    else echo "Qixi server: port $PORT has an older Zhinü-only server (pid $pid); restart switches to the Qixi server"; fi
    o=$(listener "$OLD_NIULANG_PORT")
    [ -n "$o" ] && cmdline "$o" | grep -q vite && echo "Niulang's own server of earlier versions is still on port $OLD_NIULANG_PORT (pid $o): stop removes it."
    true
    ;;
  start)
    start_all || exit 1
    open_browser
    ;;
  *)
    echo "usage: $0 [start|stop|restart|status]" >&2
    exit 2
    ;;
esac
