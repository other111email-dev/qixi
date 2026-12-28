#!/usr/bin/env bash
# try-public-server.sh: a whole machine to try scripts/server-machine.sh on, as one rents it (Q0104): Ubuntu's own cloud
# image in a virtual machine, with nothing on it, root's ssh key and an address that only this computer reaches. This
# computer then stands for the internet. For .github/workflows/public-server.yml, on GitHub's throwaway machines: it
# changes this computer's network and needs sudo without a password.
#
#   try-public-server.sh new <22.04|24.04>    makes it and starts it (a second one takes the place of the first)
#   try-public-server.sh wait                 until one can sign in with ssh
#   try-public-server.sh destroy
#
# Then: ssh server <command>. Its address is 203.0.113.1, from the range kept for examples (RFC 5737).
set -euo pipefail
[ "${CI:-}" = true ] || { echo "only for a throwaway machine (CI=true)"; exit 2; }
W=${RUNNER_TEMP:?}/vm ADDRESS=203.0.113.1 HOST=203.0.113.254
mkdir -p "$W"
wait_for() {
  for _ in $(seq 1 150); do ssh -o ConnectTimeout=2 server true 2>/dev/null && return; sleep 1; done
  sudo tail -40 "$W/console.log"; echo "the machine doesn't answer"; exit 1
}
destroy() {
  if [ ! -s "$W/pid" ]; then return; fi
  local pid; pid=$(sudo cat "$W/pid")
  [[ $pid =~ ^[0-9]+$ ]] && [ "$pid" -gt 1 ] || { echo "no process id in $W/pid"; exit 1; }
  case "$(ps -o args= -p "$pid")" in qemu-system-x86_64*) sudo kill "$pid"; while [ -d "/proc/$pid" ]; do sleep 0.2; done ;; esac
  sudo rm -f "$W/pid" "$W/disk.qcow2" "$W/console.log"
}
case "${1:-}" in
  new)
    destroy
    case "$2" in 22.04) v=jammy ;; 24.04) v=noble ;; *) echo "22.04 or 24.04"; exit 2 ;; esac
    [ -e /dev/kvm ] || { echo "this computer can't run a virtual machine at speed (no /dev/kvm)"; exit 1; }
    image=ubuntu-$2-server-cloudimg-amd64.img from=https://cloud-images.ubuntu.com/releases/$v/release
    if [ ! -s "$W/$image" ]; then
      curl -fsSL --retry 3 -o "$W/$image" "$from/$image"
      (cd "$W" && curl -fsSL --retry 3 "$from/SHA256SUMS" | grep " \*$image\$" | sha256sum -c -)
    fi
    [ -s "$W/key" ] || ssh-keygen -q -t ed25519 -N "" -f "$W/key"
    mkdir -p -m 700 ~/.ssh
    grep -q '^Host server$' ~/.ssh/config 2>/dev/null || printf 'Host server\n  HostName %s\n  User root\n  IdentityFile %s\n  StrictHostKeyChecking no\n  UserKnownHostsFile /dev/null\n  LogLevel ERROR\n' "$ADDRESS" "$W/key" >>~/.ssh/config
    printf '#cloud-config\ndisable_root: false\nssh_pwauth: false\nssh_authorized_keys:\n  - %s\n' "$(cat "$W/key.pub")" >"$W/user-data"
    printf 'instance-id: %s\nlocal-hostname: rented\n' "try-$(date +%s)" >"$W/meta-data"
    printf 'version: 2\nethernets:\n  eth:\n    match: {name: "e*"}\n    addresses: [%s/24]\n    routes: [{to: default, via: %s}]\n    nameservers: {addresses: [8.8.8.8, 1.1.1.1]}\n' "$ADDRESS" "$HOST" >"$W/network"
    cloud-localds --network-config="$W/network" "$W/seed.img" "$W/user-data" "$W/meta-data"
    if ! ip link show tap0 >/dev/null 2>&1; then
      sudo ip tuntap add tap0 mode tap
      sudo ip addr add "$HOST/24" dev tap0
      sudo ip link set tap0 up
      sudo sysctl -q -w net.ipv4.ip_forward=1
      sudo iptables -t nat -A POSTROUTING -s 203.0.113.0/24 ! -d 203.0.113.0/24 -j MASQUERADE
      sudo iptables -I FORWARD -i tap0 -j ACCEPT
      sudo iptables -I FORWARD -o tap0 -j ACCEPT
    fi
    qemu-img create -q -f qcow2 -F qcow2 -b "$W/$image" "$W/disk.qcow2" 40G
    # As the one to be rented: 4 processors, 8 GB.
    sudo qemu-system-x86_64 -enable-kvm -cpu host -smp 4 -m 8192 -display none -daemonize -pidfile "$W/pid" -serial "file:$W/console.log" \
      -drive "file=$W/disk.qcow2,if=virtio,cache=unsafe" -drive "file=$W/seed.img,if=virtio,format=raw" \
      -netdev tap,id=net,ifname=tap0,script=no,downscript=no -device virtio-net-pci,netdev=net
    wait_for
    ssh server '. /etc/os-release; echo "a new machine: $PRETTY_NAME, $(uname -r), $(nproc) processors, $(free -m | awk "/^Mem/ {print \$2}") MB"' ;;
  wait) wait_for ;;
  destroy) destroy ;;
  *) sed -n '2,12s/^# \{0,1\}//p' "$0"; exit 2 ;;
esac
