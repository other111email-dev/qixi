#!/bin/bash
# measure-run.sh <out-file> <command...>: run a command and record its wall time and peak memory (batch 35 O).
# Meant inside scripts/safe-run.sh, whose run gets its own cgroup: the peak is that cgroup's memory.current
# (everything the run started: Playwright, browsers, servers, page cache it charged), sampled every 2 s, since
# Linux 5.15 has no memory.peak. Outside a cgroup of its own it measures whatever cgroup it is in, so the number
# means nothing there. Also samples MemAvailable (the machine's low point) and the 1-minute load.
# Writes `key=value` lines to <out-file> and prints them; exits with the command's status.
set -u
out=$1; shift
cg=/sys/fs/cgroup$(cut -d: -f3 /proc/self/cgroup)
start=$(date +%s)
peak_file=$(mktemp)
echo "0 999999999999999 0" >"$peak_file"
(
  peak=0; low=999999999999999; load=0
  while :; do
    cur=$(cat "$cg/memory.current" 2>/dev/null || echo 0)
    avail=$(awk '/^MemAvailable:/ {print $2 * 1024}' /proc/meminfo)
    l=$(cut -d' ' -f1 /proc/loadavg)
    [ "$cur" -gt "$peak" ] && peak=$cur
    [ "$avail" -lt "$low" ] && low=$avail
    awk -v a="$l" -v b="$load" 'BEGIN { exit !(a > b) }' && load=$l
    echo "$peak $low $load" >"$peak_file.new" && mv -f "$peak_file.new" "$peak_file"
    sleep 2
  done
) &
sampler=$!
# The sampler never outlives the run, and its file goes with it (batch 35 review, chain B).
trap 'kill "$sampler" 2>/dev/null; rm -f "$peak_file" "$peak_file.new"' EXIT
trap 'exit 130' INT TERM
"$@"
status=$?
kill "$sampler" 2>/dev/null; wait "$sampler" 2>/dev/null
read -r peak low load <"$peak_file"; peak=${peak:-0} low=${low:-0} load=${load:-0}
end=$(date +%s)
{
  echo "command=$*"
  echo "status=$status"
  echo "started=$(date -d "@$start" '+%F %T %Z')"
  echo "seconds=$((end - start))"
  echo "cgroup=$cg"
  echo "peak_bytes=$peak"
  echo "peak_mib=$((peak / 1048576))"
  echo "machine_min_available_mib=$((low / 1048576))"
  echo "max_load1=$load"
} | tee "$out"
exit "$status"
