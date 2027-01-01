#!/usr/bin/env bash
# qixi-helper: what root does for a running Qixi server with several knowledge bases (Q0144). systemd starts it when the front knocks on
# /run/qixi-helper.sock, which only the front's user may open, and gives it the connection as its input and output. It reads one line, does that,
# answers one line, and ends. Five words, each with the id of a knowledge base ("shared", or ten letters and digits):
#
#   user <id>     its Linux user
#   make <id>     the same, and its folders, empty ones, that only this user may open
#   start <id>    its process (qixi-kb@<id>.service)
#   stop <id>     the same
#   remove <id>   its folders, once they are empty (its own process empties them, Q0400), and its user
#
# It takes no path, no name of a user and no command: every path is made here from the id. The folders around are root's alone, so nobody can put a
# link in the way. It never changes the owner of what is in a folder: scripts/server-setup.sh does that, while Qixi is stopped.
#
#   qixi-helper --rehearse <dir>    the same under <dir>, without root; what the system would run is written to <dir>/commands.log
set -euo pipefail
PATH=/usr/sbin:/usr/bin:/sbin:/bin; export PATH
export LC_ALL=C; unset CDPATH; umask 077

R=""
if [ "${1:-}" = --rehearse ]; then
  [ "$(id -u)" != 0 ] || { echo "no a rehearsal isn't for root"; exit 1; }
  [ -d "${2:-}" ] || { echo "no there is no such folder"; exit 1; }
  R=$(cd "$2" && pwd -P); shift 2
fi
[ $# = 0 ] || { echo "no it takes nothing on its command line"; exit 1; }
VAR=$R/var/lib/qixi CACHES=$R/var/cache/qixi-kb RUN=$R/run/qixi
# As many as this and somebody is filling the machine with users. Chosen.
MOST=2000

no() { echo "no $*"; exit 1; }
sys() { if [ -n "$R" ]; then echo "$*" >>"$R/commands.log"; else "$@" >&2; fi; }
there() { if [ -n "$R" ]; then grep -qxF "$1" "$R/users" 2>/dev/null; else id -u "$1" >/dev/null 2>&1; fi; }

IFS= read -r -t 10 -n 40 line || no "nothing was asked"
[[ $line =~ ^(user|make|start|stop|remove)\ (shared|[a-z0-9]{10})$ ]] || no "that isn't one of its words"
word=${BASH_REMATCH[1]} id=${BASH_REMATCH[2]}
user=qixi-kb-$id
if [ "$id" = shared ]; then kb=$VAR/kb; else kb=$VAR/kbs/$id; fi
folders=("$kb" "$VAR/settings/$id" "$VAR/homes/$id" "$CACHES/$id")

# folder <path> <owner> <group> <mode>: there, a real folder, this one's. Around it are root's folders.
folder() {
  local up; up=$(dirname "$1")
  [ -d "$up" ] && [ ! -L "$up" ] && [ "$(stat -c %u "$up")" = "$(id -u)" ] || no "$up isn't a folder of root's"
  if [ -L "$1" ] || { [ -e "$1" ] && [ ! -d "$1" ]; }; then no "$1 isn't a folder"; fi
  if [ ! -d "$1" ]; then mkdir -m 700 -- "$1" || no "$1 couldn't be made"; fi
  # The owner first: `chown` takes the group's bit off.
  sys chown -h -- "$2:$3" "$1"; chmod "$4" -- "$1"
}

case "$word" in
  user|make)
    if ! there "$user"; then
      [ "$(find "$VAR/settings" -mindepth 1 -maxdepth 1 2>/dev/null | wc -l)" -lt $MOST ] || no "there are too many knowledge bases"
      # What a user of this name left would be the new one's.
      sys useradd --system --user-group --home-dir "/var/lib/qixi/homes/$id" --no-create-home --shell /usr/sbin/nologin "$user"
      [ -z "$R" ] || echo "$user" >>"$R/users"
    fi
    if [ "$word" = user ]; then echo ok; exit; fi
    for f in "${folders[@]}"; do folder "$f" "$user" "$user" 700; done
    # A project on its way to or from another one: this one and the front (its group) put it there and take it.
    folder "$VAR/carry/$id" "$user" qixi 2770
    ;;
  start)
    there "$user" || no "it has no user yet"
    for f in "${folders[@]}"; do [ -d "$f" ] && [ ! -L "$f" ] || no "a folder of it isn't there"; done
    # Where the front and its process meet: the process makes its sockets there, the front may only go in.
    folder "$RUN/$id" "$user" qixi 2750
    # What it sees in the place of /run (qixi-kb@.service): root's, empty, and there before the unit starts. Nobody else may see whose are here.
    install -d -m 700 -- "$RUN-views" && install -d -m 755 -- "$RUN-views/$id" || no "what it sees of /run couldn't be made"
    # The one before may still be saving. Then a start that waits for nothing: if Qixi itself is being stopped, it fails, and mustn't undo that.
    if [ -z "$R" ]; then
      for _ in $(seq 1 75); do [ "$(systemctl show -p ActiveState --value "qixi-kb@$id.service")" = deactivating ] || break; sleep 1; done
    fi
    sys systemctl start --job-mode=fail "qixi-kb@$id.service" || no "it couldn't be started"
    ;;
  stop) sys systemctl stop --no-block "qixi-kb@$id.service" || no "it couldn't be stopped" ;;
  remove)
    [ "$id" != shared ] || no "the shared one stays"
    sys systemctl stop "qixi-kb@$id.service" || true
    # rmdir takes no folder with something in it, and no link.
    for f in "${folders[@]:0:3}"; do
      if [ -e "$f" ] || [ -L "$f" ]; then rmdir -- "$f" 2>/dev/null || no "something of it is still on the disk"; fi
    done
    rm -rf --one-file-system -- "${CACHES:?}/$id" "${VAR:?}/carry/$id" "${RUN:?}/$id" "${RUN:?}-views/$id"
    if there "$user"; then
      sys userdel "$user" || no "its user couldn't be removed"
      if [ -n "$R" ]; then sed -i "/^$user\$/d" "$R/users"; fi
    fi
    ;;
esac
echo ok
