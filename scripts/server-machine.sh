#!/usr/bin/env bash
# server-machine.sh: a new, empty Ubuntu machine with a public address becomes a Qixi server (Qixi Q0104).
#
#   sudo scripts/server-machine.sh                              its name is made from its address: 203-0-113-1.sslip.io
#   sudo scripts/server-machine.sh --name qixi.example.com      a name of your own, whose DNS points here already
#
#   --ngspice <file>, --engine <file>, --unlisted, --no-arduino, --esp32    handed on to server-setup.sh
#   --local-certificate                              Caddy signs its certificate itself: for trying without the internet's
#                                                    trust. Browsers warn. The workflow public-server.yml uses it.
#
# For Ubuntu 22.04 and 24.04, with nothing else on the machine. In order: the system's updates; bubblewrap, ngspice,
# Python with numpy; Node 24 (NodeSource's packages); on 24.04 the AppArmor profile that lets bubblewrap work
# (server-bwrap.apparmor); Qixi by server-setup.sh, from the folder this script is in; Caddy (its own packages) in front of
# it. Run again after something went wrong, it goes on with what is missing. It changes no firewall and no ssh setting.
set -euo pipefail
umask 022
HERE=$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)
say() { echo; echo "== $*"; }
die() { echo "server-machine: $*" >&2; exit 1; }

NAME="" LOCAL=0 ARDUINO=1 SETUP=()
while [ $# -gt 0 ]; do
  case "$1" in
    --local-certificate) LOCAL=1; shift ;;
    --unlisted|--esp32) SETUP+=("$1"); shift ;;
    --no-arduino) SETUP+=("$1"); ARDUINO=0; shift ;;
    --name|--ngspice|--engine)
      [ -n "${2:-}" ] || die "$1 needs a value"
      if [ "$1" = --name ]; then NAME=$2; else SETUP+=("$1" "$(readlink -f "$2")"); fi
      shift 2 ;;
    *) sed -n '2,16s/^# \{0,1\}//p' "$0"; exit 2 ;;
  esac
done
[ "$(id -u)" = 0 ] || die "run it as root, or with sudo"
[ -d /run/systemd/system ] || die "it needs a machine with systemd"
# Asked in a shell of its own: that file sets NAME, among others.
SYSTEM=$(. /etc/os-release; echo "$ID $VERSION_ID")
case "$SYSTEM" in "ubuntu 22.04"|"ubuntu 24.04") ;; *) die "it is for Ubuntu 22.04 and 24.04; this is $SYSTEM" ;; esac

# ---- the name, before anything is changed ----

# This machine's address on the way to the internet (nothing is sent).
ADDRESS=$(ip -4 route get 1.1.1.1 | sed -n 's/.* src \([0-9.]*\).*/\1/p')
[ -n "$ADDRESS" ] || die "this machine has no IPv4 address that leads to the internet"
[ -n "$NAME" ] || NAME=${ADDRESS//./-}.sslip.io
[[ $NAME =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$ ]] || die "$NAME isn't a name like qixi.example.com, in small letters, without https://"
FOUND=$(getent ahosts "$NAME" | awk '{print $1}' | sort -u) || true
[ -n "$FOUND" ] || die "the internet doesn't know $NAME yet. Its DNS needs an A record with $ADDRESS; a new one can take some minutes. Nothing has changed"
for a in $FOUND; do
  # An IPv6 address of a name counts too: the certificate's maker asks there first.
  ip -o addr show | grep -qF " $a/" || die "$NAME leads to $a, which isn't this machine ($ADDRESS). Correct the DNS record (and remove an AAAA record that isn't this machine's). Nothing has changed"
done
echo "server-machine: $SYSTEM, address $ADDRESS, name $NAME"

# ---- the system ----

export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a
apt() { apt-get -o DPkg::Lock::Timeout=900 -o Dpkg::Options::=--force-confold -y -qq "$@" >/var/log/server-machine-apt.log 2>&1 || { tail -20 /var/log/server-machine-apt.log >&2; die "apt-get $1 failed (above)"; }; }
# keyring <key file> <fingerprint> <out>: the file as a keyring, when it holds that one key and nothing beside it.
# What is looked at is the keyring itself, as apt will read it: a second key in the file would be believed as much as the first.
keyring() {
  local listed
  gpg --batch --yes --dearmor -o "$3" "$1" 2>/dev/null || return 1
  listed=$(gpg --batch --show-keys --with-colons "$3" 2>/dev/null) || return 1
  [ "$(grep -cE '^(pub|sec):' <<<"$listed")" = 1 ] && [ "$(awk -F: '$1 == "fpr" {print $10; exit}' <<<"$listed")" = "$2" ]
}
# repository <name> <key's address> <its fingerprint> <the line after signed-by>
repository() {
  local key ring; key=$(mktemp); ring=$(mktemp)
  curl -fsSL --proto '=https' --retry 3 -o "$key" "$2" || die "the key of $1's packages couldn't be fetched"
  # The key itself is held to its fingerprint: who could change that page can't put another in its place.
  keyring "$key" "$3" "$ring" || die "the key of $1's packages isn't the one this script knows, or there is another beside it"
  install -m 644 "$ring" "/usr/share/keyrings/$1.gpg"; rm -f -- "$key" "$ring"
  echo "deb [signed-by=/usr/share/keyrings/$1.gpg] $4" >"/etc/apt/sources.list.d/$1.list"
}

say "1. The system's updates (some minutes)"
# A new machine still sets itself up for a while after one can sign in.
if command -v cloud-init >/dev/null; then cloud-init status --wait >/dev/null 2>&1 || true; fi
# Goes on where an earlier run was cut off in the middle of a package.
# Tried again for a while: the machine's own updates may hold the lock.
for i in $(seq 1 60); do
  dpkg --force-confold --configure -a >/var/log/server-machine-apt.log 2>&1 && break
  [ "$i" -lt 60 ] || { tail -20 /var/log/server-machine-apt.log >&2; die "dpkg --configure -a failed (above)"; }
  sleep 10
done
apt update; apt upgrade
apt install --no-install-recommends ca-certificates curl gnupg git unattended-upgrades bubblewrap nftables ngspice python3-numpy
# Ubuntu's security updates by themselves, from now on; not those of Node and Caddy.
printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' >/etc/apt/apt.conf.d/20auto-upgrades

say "2. Node 24 and Caddy"
repository nodesource https://deb.nodesource.com/gpgkey/nodesource.gpg.key 6F71F525282841EEDAF851B42F59B5F99B1BE0B4 "https://deb.nodesource.com/node_24.x nodistro main"
repository caddy-stable https://dl.cloudsmith.io/public/caddy/stable/gpg.key 65760C51EDEA2017CEA2CA15155B6D79CA56EA34 "https://dl.cloudsmith.io/public/caddy/stable/deb/debian any-version main"
apt update
apt install nodejs caddy
corepack enable
echo "node $(node --version), caddy $(caddy version | cut -d' ' -f1)"

say "3. The sandbox"
# As Qixi's user will: nobody has no rights either.
sandbox() { runuser -u nobody -- bwrap --ro-bind / / --unshare-all --cap-drop ALL --chdir / true 2>&1; }
if [ "$(sysctl -n kernel.apparmor_restrict_unprivileged_userns 2>/dev/null || echo 0)" = 1 ]; then
  OTHER=$(grep -rlE '^[^#]*/usr/bin/bwrap' /etc/apparmor.d --exclude=qixi-bwrap --exclude-dir=disable --exclude-dir=local 2>/dev/null) || true
  # Two profiles for one program shut each other out.
  if [ -n "$OTHER" ]; then echo "bubblewrap has a profile already ($OTHER): left as it is"
  else
    install -m 644 "$HERE/scripts/server-bwrap.apparmor" /etc/apparmor.d/qixi-bwrap
    apparmor_parser -r /etc/apparmor.d/qixi-bwrap || die "the AppArmor profile couldn't be loaded"
    echo "AppArmor: bubblewrap may make a sandbox; the protection stays on for everything else"
  fi
fi
sandbox || die "bubblewrap can't make a sandbox here (above), so nothing could be simulated"
echo "bubblewrap works"

# ---- Qixi, then the door ----

say "4. Qixi (some minutes)"
if [ -L /opt/qixi/current ]; then
  echo "it is installed already: left as it is (docs/server.md, Update)"
  grep -qxF "QIXI_PUBLIC_URL=https://$NAME" /etc/qixi/server.env || die "it is installed under another name: change QIXI_PUBLIC_URL in /etc/qixi/server.env to https://$NAME, restart it (systemctl restart qixi), then run this again"
  # A download that failed the first time: tried again, and nothing done when they are there.
  if [ $ARDUINO = 1 ] && [ ! -e /etc/qixi/no-arduino ] && [ -f /opt/qixi/current/server-arduino.tsv ]; then qixi-server arduino || true; fi
else "$HERE/scripts/server-setup.sh" install --url "https://$NAME" --from "$HERE" ${SETUP[@]+"${SETUP[@]}"}; fi

say "5. Caddy: https://$NAME"
if [ -f /etc/caddy/Caddyfile ] && [ ! -e /etc/caddy/Caddyfile.before-qixi ]; then cp -p /etc/caddy/Caddyfile /etc/caddy/Caddyfile.before-qixi; fi
{
  echo "# Written by Qixi's scripts/server-machine.sh. After a change: sudo systemctl restart caddy"
  echo "{"
  echo "	# Without it any program on this machine could change what Caddy does, over a port of its own."
  echo "	admin off"
  [ $LOCAL = 0 ] || echo "	skip_install_trust"
  echo "}"
  echo "$NAME {"
  [ $LOCAL = 0 ] || echo "	tls internal"
  echo "	reverse_proxy 127.0.0.1:5173"
  echo "}"
} >/etc/caddy/Caddyfile
CHECK=$(mktemp)
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >"$CHECK" 2>&1 || { tail -5 "$CHECK" >&2; die "Caddy doesn't take its settings"; }
rm -f -- "$CHECK"
systemctl enable --quiet caddy
systemctl restart caddy
if [ $LOCAL = 1 ]; then
  ROOT=/var/lib/caddy/.local/share/caddy/pki/authorities/local/root.crt
  for _ in $(seq 1 30); do [ -s $ROOT ] && break; sleep 1; done
  install -m 644 $ROOT /usr/local/share/ca-certificates/qixi-local-certificate.crt
  update-ca-certificates >/dev/null 2>&1
fi
echo "asking https://$NAME (the certificate comes now, often within a minute)…"
OPEN=0
for _ in $(seq 1 60); do
  if curl -fsS -m 10 -o /dev/null "https://$NAME/sign-in" 2>/dev/null; then OPEN=1; break; fi
  sleep 3
done

say "Done"
if [ $OPEN = 1 ]; then echo "https://$NAME answers, with the sign-in page."
else
  journalctl -u caddy --no-pager -n 200 -o cat | grep -iE '"level":"(error|warn)"' | tail -3 | cut -c1-600 || true
  echo "NOT YET: https://$NAME doesn't answer (Caddy's last complaints are above). Do ports 80 and 443 get through the provider's firewall? Caddy keeps trying; look again with: sudo qixi-server status"
fi
if sshd -T 2>/dev/null | grep -qx 'passwordauthentication yes'; then echo "NOTE: ssh lets people in with a password here. With a key only: PasswordAuthentication no, in a file under /etc/ssh/sshd_config.d/, then systemctl reload ssh"; fi
if [ -e /var/run/reboot-required ]; then echo "The updates want a restart of the machine: sudo reboot. Qixi and Caddy come back by themselves."; fi
echo "Next: sudo qixi-server status, then sudo qixi-server invite <your name> --as owner"
[ $OPEN = 1 ]
