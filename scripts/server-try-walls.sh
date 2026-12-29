#!/usr/bin/env bash
# server-try-walls.sh: breaks out of one knowledge base's process on purpose (Q0144) and shows what it can't read, kill or reach. For the throwaway
# machines of .github/workflows/public-server.yml, as root there: it runs a shell as that knowledge base's Linux user, once plainly (the walls of users
# alone) and once in the process's own place (its view of the disk, its limits, its share of the network). Never on a server in use.
#
#   server-try-walls.sh <id> <another id>     both awake
#
# Each "can't" has its other half: somebody who may does the same and it works, so that a mistyped path doesn't pass for a wall.
set -uo pipefail
[ "$(id -u)" = 0 ] && [ $# = 2 ] || { echo "as root: server-try-walls.sh <id> <another id>"; exit 2; }
A=$1 B=$2 V=/var/lib/qixi bad=0
main() { systemctl show -p MainPID --value "$1"; }
PA=$(main "qixi-kb@$A") PB=$(main "qixi-kb@$B") PS=$(main qixi-kb@shared) PF=$(main qixi)
for p in "$PA" "$PB" "$PS" "$PF"; do [ "$p" -gt 1 ] || { echo "FAILED: not all of them run: $PA $PB $PS $PF"; exit 1; }; done
ok() { echo "ok     $*"; }
fail() { echo "FAILED $*"; bad=1; }
# plain: its user, on the machine as anybody sees it. inside: in its process's group and view of the disk, with no new rights.
plain() { setpriv --reuid "qixi-kb-$A" --regid "qixi-kb-$A" --clear-groups env -i PATH=/usr/bin:/bin "$@" </dev/null >/tmp/said 2>&1; }
inside() {
  ( echo "$BASHPID" >"/sys/fs/cgroup$(cut -d: -f3 "/proc/$PA/cgroup")/cgroup.procs" &&
    exec nsenter -t "$PA" -m setpriv --reuid "qixi-kb-$A" --regid "qixi-kb-$A" --clear-groups --no-new-privs env -i PATH=/usr/bin:/bin "$@" ) </dev/null >/tmp/said 2>&1
}
root() { "$@" </dev/null >/dev/null 2>&1; }
cant() { # cant <what> <command…>: neither way, and root can
  local what=$1; shift
  if ! root "$@"; then fail "$what: root can't either, so this shows nothing: $*"; return; fi
  if plain "$@"; then fail "$what (its user): $(head -c 200 /tmp/said)"; elif inside "$@"; then fail "$what (in its place): $(head -c 200 /tmp/said)"; else ok "can't $what"; fi
}

echo "== who they are"
for x in "qixi:$PF" "qixi-kb-shared:$PS" "qixi-kb-$A:$PA" "qixi-kb-$B:$PB"; do
  [ "$(stat -c %U "/proc/${x#*:}")" = "${x%:*}" ] && ok "${x%:*} runs its own process" || fail "process ${x#*:} is $(stat -c %U "/proc/${x#*:}")'s, not ${x%:*}'s"
done
inside id; cat /tmp/said
inside ls "$V/kbs/$A" && ok "it reads its own" || fail "it doesn't read its own: $(cat /tmp/said)"
inside sh -c "touch $V/settings/$A/x && rm $V/settings/$A/x" && ok "it writes its own" || fail "it doesn't write its own: $(cat /tmp/said)"

echo "== read"
cant "read who signs in" cat "$V/config/access.json"
cant "read the list of knowledge bases" cat "$V/config/knowledge-bases.json"
cant "list which others there are" ls "$V/kbs"
cant "list whose settings there are" ls "$V/settings"
cant "read another one's designs" ls "$V/kbs/$B"
cant "read the shared one's designs" ls "$V/kb"
cant "read another one's settings" ls "$V/settings/$B"
cant "read the shared one's settings, with the server's AI keys" ls "$V/settings/shared"
cant "read another one's home" ls "$V/homes/$B"
cant "read another one's cache" ls "/var/cache/qixi-kb/$B"
cant "read what is on its way to another one" ls "$V/carry/$B"
cant "read the backups" ls /var/backups/qixi
cant "read how large the others are" cat /run/qixi/found
cant "read another process's settings" cat "/proc/$PB/environ"
cant "read the front's settings" cat "/proc/$PF/environ"
cant "read another process's memory" head -c 0 "/proc/$PB/mem"

echo "== change"
cant "write into the program" sh -c 'touch /opt/qixi/current/x && rm /opt/qixi/current/x'
cant "write where knowledge bases are made" sh -c "touch $V/kbs/x && rm $V/kbs/x"
cant "end another one's process" kill -0 "$PB"
cant "end the front" kill -0 "$PF"
if plain sudo -n true || inside sudo -n true; then fail "it is root with sudo"; else ok "can't become root with sudo"; fi

echo "== reach"
ask() { python3 - "$1" "$2" <<'END'
import socket, sys
s = socket.socket(socket.AF_UNIX); s.settimeout(5); s.connect(sys.argv[1]); s.sendall((sys.argv[2] + "\n").encode()); print(s.recv(200).decode().strip())
END
}
sock='import socket,sys; s=socket.socket(socket.AF_UNIX); s.settimeout(5); s.connect(sys.argv[1])'
cant "ask root's helper" python3 -c "$sock" /run/qixi-helper.sock
cant "speak with another process as the front does" python3 -c "$sock" "/run/qixi/$B/http"
[ "$(ask /run/qixi-helper.sock 'make ../../etc')" = "no that isn't one of its words" ] && ok "the helper takes no path" || fail "the helper took a path"
tcp='import socket,sys; socket.create_connection((sys.argv[1],int(sys.argv[2])),5)'
port=$(sed -n 's/^QIXI_PORT=//p' /etc/qixi/server.env)
# Its user could, on the machine at large; its process, in its group, can't.
net() {
  if ! root python3 -c "$tcp" "$2" "$3"; then fail "$1: root can't either"; elif inside python3 -c "$tcp" "$2" "$3"; then fail "$1"; else ok "can't $1"; fi
}
net "reach the front's port" 127.0.0.1 "$port"
net "reach this machine's ssh" 127.0.0.1 22
# Where a provider hands out a machine's secrets: something answers there for this.
ip address add 169.254.169.254/32 dev lo
python3 -m http.server --bind 169.254.169.254 80 >/dev/null 2>&1 & meta=$!
sleep 2
net "reach the address of a machine's secrets" 169.254.169.254 80
kill "$meta"; ip address del 169.254.169.254/32 dev lo
inside python3 -c 'import socket; print(socket.getaddrinfo("github.com", 443)[0][4][0])' && ok "names are found" || fail "no names: $(tail -1 /tmp/said)"
inside python3 -c "$tcp" github.com 443 && ok "the internet is there, for people's own AI keys" || fail "no internet: $(tail -1 /tmp/said)"
inside bwrap --unshare-all --ro-bind / / --chdir / true && ok "bubblewrap makes its sandbox in there" || fail "no sandbox: $(cat /tmp/said)"

echo "== links"
# It puts links where root and the front will look. Nothing of theirs may change hands or be read.
inside ln -s "$V/config/access.json" "$V/settings/$A/link-to-access"
inside ln -s "$V/config" "$V/kbs/$A/link-to-config"
before=$(stat -c '%U %a' "$V/config" "$V/config/access.json" /etc/passwd)
systemctl restart qixi
[ "$(stat -c '%U %a' "$V/config" "$V/config/access.json" /etc/passwd)" = "$before" ] && ok "a link gives it nothing at the next start" || fail "a link changed an owner: $(stat -c '%U %a %n' "$V/config" "$V/config/access.json")"
rm -f -- "$V/settings/$A/link-to-access" "$V/kbs/$A/link-to-config"
[ "$(systemctl list-units --no-legend 'qixi-kb@*' | grep -c "$PA")" = 0 ] && [ ! -d "/proc/$PA" ] && ok "its process ended with the front" || fail "process $PA still runs"
rm -f /tmp/said
exit $bad
