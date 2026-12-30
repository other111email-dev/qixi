#!/bin/sh
# A stand-in for `systemctl --user`, for whole.ts: this laptop's own must never hear of the trial. Keeps the id of what it started, and stops only that.
shift; unit=$HOME/.config/systemd/user/qixi-connect.service; want=$HOME/.config/systemd/user/default.target.wants/qixi-connect.service; pid=/mnt/unit.pid
stop() {
  p=$(cat "$pid" 2>/dev/null) || return 0
  rm -f "$pid"
  [ "$p" -gt 1 ] && tr '\0' ' ' < "/proc/$p/cmdline" 2>/dev/null | grep -q "/home/tester/.*qixi-connect.mjs run" || return 0
  kill "$p"; while [ -d "/proc/$p" ]; do sleep 0.1; done
}
start() { stop; cmd=$(sed -n 's/^ExecStart=//p' "$unit"); [ -n "$cmd" ] || return 1; setsid sh -c "echo \$\$ > $pid; exec $cmd" > /mnt/unit.log 2>&1 < /dev/null & sleep 0.5; }
echo "$*" >> /mnt/systemctl.log
case "$1" in
  daemon-reload) ;;
  enable) mkdir -p "${want%/*}"; ln -sf "$unit" "$want" ;;
  disable) rm -f "$want"; rmdir "${want%/*}" 2>/dev/null; stop ;;
  start | restart) start ;;
  stop) stop ;;
  *) exit 1 ;;
esac
exit 0
