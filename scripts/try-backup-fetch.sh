#!/usr/bin/env bash
# "Copied to another machine every day" of docs/server.md (Q0065), done for real with this machine as both: a user that
# can only fetch, its key, rsync over ssh. When ssh refuses, it says why. For a throwaway machine (GitHub's, a
# container): it makes and removes a user, starts sshd, and needs sudo without a password. Needs /var/backups/qixi.
# The lines between "guide" marks are the guide's own; server-setup.test.ts holds the two together.
set -euo pipefail
[ "${CI:-}" = true ] || { echo "only for a throwaway machine (CI=true)"; exit 2; }
KEY=~/.ssh/qixi-backups LOG=$(mktemp -d)
say() { echo "== $*"; }
clean() {
  sudo userdel -r qixi-fetch 2>/dev/null || true
  rm -rf ~/qixi-backups "$KEY" "$KEY.pub"
}
trap clean EXIT

# guide: the other machine
mkdir -p -m 700 ~/.ssh ~/qixi-backups
ssh-keygen -t ed25519 -N "" -f ~/.ssh/qixi-backups
# guide end
line="restrict,command=\"/usr/bin/rrsync -ro /var/backups/qixi\" $(cat "$KEY.pub")"
# guide: the server
sudo useradd --system --gid qixi --create-home --shell /bin/sh qixi-fetch
sudo mkdir -m 755 /home/qixi-fetch/.ssh
echo "$line" | sudo tee /home/qixi-fetch/.ssh/authorized_keys
sudo chmod 755 /home/qixi-fetch/.ssh
sudo chmod 644 /home/qixi-fetch/.ssh/authorized_keys
# guide end

if [ -d /run/systemd/system ]; then sudo systemctl start ssh; else sudo mkdir -p /run/sshd; sudo /usr/sbin/sshd -E "$LOG/sshd.log"; fi
for _ in $(seq 1 20); do ssh-keyscan -t ed25519 localhost 2>/dev/null | grep -q . && break; sleep 0.5; done
fetch() { # <port>
  rsync -rt --ignore-existing --include='*.tar.gz' --include='*.tar.gz.sha256' --exclude='*' -e "ssh -p $1 -i ~/.ssh/qixi-backups -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=accept-new" qixi-fetch@localhost:/ ~/qixi-backups/
}

why() {
  set +e
  say "what sshd goes by for this user"
  sudo sshd -T -C user=qixi-fetch,host=localhost,addr=127.0.0.1 | grep -iE '^(usepam|strictmodes|pubkeyauthentication|pubkeyaccepted|authorizedkeys|allow(users|groups)|deny|authenticationmethods|passwordauthentication|loglevel)'
  sudo grep -rvE '^[[:space:]]*(#|$)' /etc/ssh/sshd_config /etc/ssh/sshd_config.d
  say "the account: ! as its password means locked"
  getent passwd qixi-fetch; id qixi-fetch; sudo getent shadow qixi-fetch
  say "the way to its keys: nothing on it may be writable by others"
  sudo namei -l /home/qixi-fetch/.ssh/authorized_keys
  sudo ls -la /home/qixi-fetch | head -20
  say "sshd's own log"
  if [ -d /run/systemd/system ]; then sudo journalctl -u ssh --no-pager -n 30; else tail -30 "$LOG/sshd.log"; fi
  asked 2201 "as it is, sshd saying everything"
  grep -vE 'debug[23]: (fd|send|receive|mm_|ssh_|channel|kex|set_)' "$LOG/2201.log" | tail -80
  # One change at a time, each taken back, so that what helps is the cause.
  sudo usermod -p '*' qixi-fetch; asked 2202 "with an account that has no password but isn't locked"; sudo usermod -p '!' qixi-fetch
  sudo chown -R qixi-fetch /home/qixi-fetch/.ssh; asked 2203 "with keys that are the user's own"; sudo chown -R root /home/qixi-fetch/.ssh
  asked 2204 "with the rights of the folders not looked at" -o StrictModes=no
  asked 2205 "with PAM" -o UsePAM=yes
  asked 2206 "with Ubuntu's own place for the keys" -o "AuthorizedKeysFile=.ssh/authorized_keys"
}
asked() { # <port> <what is different> [sshd options]: one try at an sshd of its own
  local port=$1 what=$2; shift 2
  sudo mkdir -p /run/sshd
  sudo timeout 30 /usr/sbin/sshd -ddd -p "$port" -E "$LOG/$port.log" "$@" & sleep 2
  if fetch "$port" >/dev/null 2>"$LOG/$port.err"; then say "FETCHED $what"; else say "REFUSED $what: $(tail -3 "$LOG/$port.err" | head -1)"; fi
  wait $!; sudo chmod a+r "$LOG/$port.log"
}

if ! fetch 22; then why; exit 1; fi
(cd ~/qixi-backups && ls -la && ls ./*.tar.gz && sha256sum -c ./*.sha256)
refused() { if "$@"; then echo "this had to be refused: $*"; exit 1; fi; }
key() { ssh -i "$KEY" -o IdentitiesOnly=yes -o BatchMode=yes qixi-fetch@localhost "$@"; }
refused key id
refused rsync -e "ssh -i ~/.ssh/qixi-backups -o IdentitiesOnly=yes -o BatchMode=yes" /etc/hostname qixi-fetch@localhost:/
for d in /var/lib/qixi/kb /var/lib/qixi/config; do if sudo test -d "$d"; then refused sudo -u qixi-fetch ls "$d"; fi; done
say "fetched, and the key does nothing else"
