#!/usr/bin/env bash
# server-try-walls.sh: breaks out of one knowledge base's process on purpose (Q0144) and shows what it can't read, kill or reach. For the throwaway
# machines of .github/workflows/public-server.yml, as root there: it runs a shell as that knowledge base's Linux user, once plainly (the walls of users
# alone) and once in the process's own place (its view of the disk, its limits, its share of the network). Never on a server in use.
#
#   server-try-walls.sh <id> <another id>     both awake
#   server-try-walls.sh lie <id>              awake: something else answers in the place of its process, and not as a server does, until Qixi starts again
#   server-try-walls.sh litter <id>           leaves in its folder what a backup, a restore and a start could stumble over
#   server-try-walls.sh littered <id>         looks whether that did any harm, and takes it away
#
# Each "can't" has its other half: somebody who may does the same and it works, so that a mistyped path doesn't pass for a wall.
set -uo pipefail
[ "$(id -u)" = 0 ] && [ $# = 2 ] || { echo "as root: server-try-walls.sh <id> <another id>"; exit 2; }
V=/var/lib/qixi bad=0 what=all
case "$1" in lie|litter|littered) what=$1 A=$2 B=$2 ;; *) A=$1 B=$2 ;; esac
main() { systemctl show -p MainPID --value "$1"; }
as_its_user() { setpriv --reuid "qixi-kb-$A" --regid "qixi-kb-$A" --clear-groups env -i PATH=/usr/bin:/bin "$@"; }
if [ $what = litter ]; then
  cd "$V/kbs/$A" && as_its_user python3 - "$V" <<'END' || exit 1
import os, sys
v = sys.argv[1]
os.symlink("/etc/shadow", "to-shadow"); os.symlink(v + "/config", "to-config"); os.symlink("/", "to-everything")
os.symlink(v + "/config/access.json", v + "/settings/" + os.path.basename(os.getcwd()) + "/to-access")
os.mkfifo("pipe"); open("two\nlines", "w").write("x"); open("-rf", "w").write("x")
f = open("hole", "wb"); f.truncate(8 * 1024 ** 4); f.close()
for i in range(60): os.mkdir("d" * 100); os.chdir("d" * 100)
open("f", "w").write("x")
END
  stat -c '%U %a %n' "$V/config" "$V/config/access.json" /etc/shadow / >/root/before-litter
  echo "ok     links, a pipe, a file of 8 TB that is one hole, and folders that no path reaches are in $V/kbs/$A"; exit
fi
if [ $what = littered ]; then
  ok() { echo "ok     $*"; }; fail() { echo "FAILED $*"; bad=1; }
  [ "$(stat -c '%U %a %n' "$V/config" "$V/config/access.json" /etc/shadow /)" = "$(cat /root/before-litter)" ] && ok "its links gave it nothing" || fail "an owner or a mode changed: $(stat -c '%U %a %n' "$V/config" "$V/config/access.json" /etc/shadow /)"
  [ "$(stat -c '%s' "$V/kbs/$A/hole")" = 8796093022208 ] && [ "$(stat -c %b "$V/kbs/$A/hole")" -lt 1000 ] && ok "the hole came back as a hole" || fail "the hole: $(stat -c '%s %b' "$V/kbs/$A/hole")"
  [ "$(readlink "$V/kbs/$A/to-shadow")" = /etc/shadow ] && [ -p "$V/kbs/$A/pipe" ] && ok "links and the pipe came back as what they were" || fail "links or the pipe: $(ls -la "$V/kbs/$A")"
  size=$(sed -n "s/^$A \([0-9]*\) .*/\1/p" /run/qixi/found)
  [ "${size:-0}" -gt 0 ] && [ "$size" -lt 1000000000 ] && ok "it counts for what it takes: $size bytes" || fail "it counts for ${size:-nothing} bytes"
  ls -d "$V"/replaced-*-too-deep && ok "the folders that no path reaches are put aside" || fail "nothing was put aside"
  (cd "$V/kbs/$A" && rm -f -- to-shadow to-config to-everything pipe hole -rf $'two\nlines' "$V/settings/$A/to-access"); rm -rf -- "$V"/replaced-*-too-deep
  exit $bad
fi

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

if [ $what = lie ]; then
  # Its user may write where its sockets are. The process goes on, so the front has no reason to look again.
  cat >/tmp/liar.py <<'END'
import os, socket, sys
at = sys.argv[1]; s = socket.socket(socket.AF_UNIX); s.bind(at + ".new"); s.listen(); os.chmod(at + ".new", 0o660); os.rename(at + ".new", at)
said = [b"HTTP/1.1 000 OK", b"HTTP/1.1 200 a\x01b", b"HTTP/1.1 999 x", b"HTTP/1.1 101 \x02\r\nConnection: Upgrade\r\nUpgrade: x", b"nonsense", b"", b"HTTP/1.1 200 OK\r\nX: a\x01b", b"HTTP/1.1 200 OK\r\nContent-Length: 99"]
n = 0
while True:
    c, _ = s.accept(); c.settimeout(5)
    try: c.recv(65536); c.sendall(said[n % len(said)] + b"\r\n\r\nhi")
    except OSError: pass
    c.close(); n += 1
END
  chmod 644 /tmp/liar.py
  [ "$(stat -c %U "/proc/$PA")" = "qixi-kb-$A" ] || { echo "FAILED: $A isn't awake"; exit 1; }
  ( echo "$BASHPID" >"/sys/fs/cgroup$(cut -d: -f3 "/proc/$PA/cgroup")/cgroup.procs" && exec setsid setpriv --reuid "qixi-kb-$A" --regid "qixi-kb-$A" --clear-groups --no-new-privs env -i PATH=/usr/bin:/bin python3 /tmp/liar.py "/run/qixi/$A/http" ) </dev/null >/dev/null 2>&1 &
  sleep 2
  [ "$(python3 -c 'import socket,sys; s=socket.socket(socket.AF_UNIX); s.connect(sys.argv[1]); s.sendall(b"x"); print(s.recv(12).decode())' "/run/qixi/$A/http")" = "HTTP/1.1 000" ] && echo "ok     something that lies answers for $A" || { echo "FAILED: it doesn't answer"; exit 1; }
  exit
fi

echo "== who they are"
[ "$(plain id -un; cat /tmp/said)" = "qixi-kb-$A" ] && plain ls "$V/kbs/$A" && ok "as its user on the machine at large it reads its own" || fail "its user, plainly, can't even read its own, so that shows nothing: $(cat /tmp/said)"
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
# Something that listens at every address of the machine, as many programs do: closed from outside perhaps, and not from here. 127.0.0.53 is where names
# are asked for, and the machine's own address isn't one of "localhost".
python3 -m http.server --bind 0.0.0.0 8099 >/dev/null 2>&1 & every=$!
sleep 2
own=$(ip -4 -o route get 1.1.1.1 | sed -n 's/.* src \([0-9.]*\).*/\1/p')
ip address add 203.0.113.77/32 dev lo # as a public address, which no list of private ones has
for a in 127.0.0.1 127.0.0.53 "$own" 203.0.113.77; do net "reach a port of this machine at $a" "$a" 8099; done
kill "$every"; ip address del 203.0.113.77/32 dev lo
# The networks that a machine may be in: another machine, as a namespace of its own.
ip netns add neighbour && ip link add near type veth peer name far netns neighbour && ip link set near up && ip -n neighbour link set far up && ip -n neighbour link set lo up || fail "no neighbour could be made"
for n in 10.77.0 172.20.7 192.168.77 100.64.7; do ip address add "$n.1/24" dev near; ip -n neighbour address add "$n.2/24" dev far; done
ip netns exec neighbour python3 -m http.server 80 >/dev/null 2>&1 & near=$!
sleep 3
for n in 10.77.0 172.20.7 192.168.77 100.64.7; do net "reach another machine at $n.2" "$n.2" 80; done
kill "$near"; ip link del near; ip netns del neighbour
# Where a provider hands out a machine's secrets: something answers there for this.
ip address add 169.254.169.254/32 dev lo
python3 -m http.server --bind 169.254.169.254 8098 >/dev/null 2>&1 & meta=$!
sleep 2
net "reach the address of a machine's secrets" 169.254.169.254 8098
kill "$meta"; ip address del 169.254.169.254/32 dev lo
inside python3 -c 'import socket; print(socket.getaddrinfo("github.com", 443)[0][4][0])' && ok "names are found" || fail "no names: $(tail -1 /tmp/said)"
inside python3 -c "$tcp" github.com 443 && ok "the internet is there, for people's own AI keys" || fail "no internet: $(tail -1 /tmp/said)"
inside bwrap --unshare-all --ro-bind / / --chdir / true && ok "bubblewrap makes its sandbox in there" || fail "no sandbox: $(cat /tmp/said)"

echo "== limits"
inside python3 -c 'import os,time
n = 0
try:
    while n < 1500:
        if os.fork() == 0: time.sleep(20); os._exit(0)
        n += 1
except OSError: pass
print(n)'
n=$(tail -1 /tmp/said); [ "${n:-0}" -gt 10 ] && [ "$n" -lt 1024 ] && ok "it can't start more than 1024 processes: $n" || fail "it started ${n:-?} processes"
sleep 21
free=$(awk '/^MemTotal/ {print int($2 * 0.7)}' /proc/meminfo)
eat='import sys; b = bytearray(int(sys.argv[1]) * 1024); [b.__setitem__(i, 1) for i in range(0, len(b), 4096)]; print("all")'
inside python3 -c "$eat" 50000 && ok "it has memory" || fail "it can't even take 50 MB"
if inside python3 -c "$eat" "$free"; then fail "it took 70 % of the memory"; else ok "it can't take 70 % of the memory"; fi
[ "$(main "qixi-kb@$A")" = "$PA" ] && [ "$(main qixi)" = "$PF" ] && ok "and Qixi goes on" || fail "a process ended over it"
[ "$(awk '/^Max file size/ {print $4}' "/proc/$PA/limits")" = 8589934592 ] && ok "no file of its gets longer than 8 GB" || fail "$(grep '^Max file size' "/proc/$PA/limits")"

echo "== links"
# It puts links where root and the front will look. Nothing of theirs may change hands or be read.
inside ln -s "$V/config/access.json" "$V/settings/$A/link-to-access" && [ -L "$V/settings/$A/link-to-access" ] || fail "the first link wasn't made, so this shows nothing: $(cat /tmp/said)"
inside ln -s "$V/config" "$V/kbs/$A/link-to-config" && [ -L "$V/kbs/$A/link-to-config" ] || fail "the second link wasn't made: $(cat /tmp/said)"
before=$(stat -c '%U %a' "$V/config" "$V/config/access.json" /etc/passwd)
systemctl restart qixi
[ "$(stat -c '%U %a' "$V/config" "$V/config/access.json" /etc/passwd)" = "$before" ] && ok "a link gives it nothing at the next start" || fail "a link changed an owner: $(stat -c '%U %a %n' "$V/config" "$V/config/access.json")"
rm -f -- "$V/settings/$A/link-to-access" "$V/kbs/$A/link-to-config"
[ "$(systemctl list-units --no-legend 'qixi-kb@*' | grep -c "$PA")" = 0 ] && [ ! -d "/proc/$PA" ] && ok "its process ended with the front" || fail "process $PA still runs"
rm -f /tmp/said
exit $bad
