#!/usr/bin/env bash
# standalone-check.sh: run Qixi with KiCad, ngspice and FreeCAD really gone (batch 38 b1, Q0041);
# since batch 44 Icarus, Gmsh and CalculiX too.
# Ben, 2026-12-14: "i don't want qixi dependent on kicad. i want it be able to stand alone".
#
#   scripts/standalone-check.sh                 run every suite, one after another, and print a summary
#   scripts/standalone-check.sh <suite>…        only those suites (names below)
#   scripts/standalone-check.sh -- <cmd…>       run one command in the hidden world (e.g. -- bash, -- pnpm zhinu …)
#   scripts/standalone-check.sh --probe         show what is hidden and prove each tool is gone
#
# Suites: unit, e2e, e2e-core, niulang, qixi, desktop. Heavy runs go through scripts/safe-run.sh themselves
# (each suite is its own safe-run call, so the laptop stays usable): run this script directly, not under safe-run.
# ZHINU_STANDALONE_SAFE_RUN points at another safe-run.sh (a batch's merge worktree); ZHINU_SAFE_MEM is passed on.
#
# How it hides them, for real and not only by environment variables (the code falls back to /usr/share/kicad,
# /usr/lib/…/libngspice.so.0 and the PATH): bwrap (bubblewrap, already installed; no root) builds a private mount
# namespace over the whole machine (--dev-bind / /) and then
#   - mounts an empty tmpfs over every KiCad / FreeCAD / ngspice data folder (/usr/share/kicad, ~/.config/kicad, …);
#   - replaces /usr/bin, /usr/local/bin, /usr/lib/x86_64-linux-gnu and the Python dist-packages folders with a
#     tmpfs of symlinks to everything that was there except names matching kicad, ngspice, freecad, eeschema,
#     pcbnew, … (bwrap 0.6 has no overlay mounts, and a single file can't be removed from a bind mount);
#   - unsets KICAD*, ZHINU_NGSPICE*, ZHINU_KICAD_CLI and drops PATH entries naming those tools.
# The farms are built in a folder of this run's own under $XDG_RUNTIME_DIR/zhinu-standalone/ and removed when the
# script ends (fixABV: one shared folder, emptied by `rm -rf` at each start, pulled /usr/bin out from under a run
# already going), so nothing else on the machine changes (the originals stay reachable at <folder>/.zhinu-orig inside
# the sandbox). The real knowledge base and its backups are mounted read-only inside, so a test that forgot its
# throwaway workspace fails instead of writing there. /etc/ld.so.cache still names libngspice.so.0, as a stale cache would on a machine
# where it was uninstalled; loading it fails (the file is gone), which is what a person without it sees.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT=$(pwd)
SAFE_RUN=${ZHINU_STANDALONE_SAFE_RUN:-$ROOT/scripts/safe-run.sh}
HIDE_RE='kicad|ngspice|freecad|eeschema|pcbnew|gerbview|pcb_calculator|pl_editor|bitmap2component|_pcbnew|libngspice|iverilog|^vvp|libvvp|gmsh|^ccx|calculix'

command -v bwrap >/dev/null || { echo "standalone-check: needs bwrap (bubblewrap): sudo apt install bubblewrap" >&2; exit 2; }

BASE="${XDG_RUNTIME_DIR:-/tmp}/zhinu-standalone"
mkdir -p "$BASE"
ORIG=$(mktemp -d "$BASE/run.XXXXXX")
# Only symlinks and empty folders in here (rm never follows a link); the mounts using them are gone with the sandbox.
trap 'rm -rf -- "$ORIG"' EXIT

args=(--dev-bind / /)
# Ben's real knowledge base and its backups: read-only in the hidden world (tests use throwaway workspaces).
for d in "$HOME/Desktop/Qixi" "$HOME/Desktop/Qixi_backup" "$HOME/Desktop/Zhinu Designs" "$HOME/.cache/zhinu/backups"; do
  [ -d "$d" ] && [ ! -L "$d" ] && args+=(--ro-bind "$d" "$d")
done
# Folders that are only KiCad's, FreeCAD's or ngspice's: an empty tmpfs over each one that exists.
for d in /usr/share/kicad /usr/local/share/kicad /usr/share/freecad /usr/lib/freecad /usr/lib/freecad-python3 \
         /usr/share/ngspice /usr/lib/x86_64-linux-gnu/ngspice /usr/lib/x86_64-linux-gnu/kicad /usr/lib/kicad \
         /usr/local/lib/ngspice /opt/kicad /opt/freecad "$HOME/.config/kicad" "$HOME/.local/share/kicad" \
         "$HOME/.cache/kicad" "$HOME/.config/FreeCAD" "$HOME/.local/share/FreeCAD" "$HOME/.FreeCAD" \
         /var/lib/flatpak/app/org.freecad.FreeCAD "$HOME/.local/share/flatpak/app/org.freecad.FreeCAD" \
         "$HOME"/.local/opt/iverilog*; do   # batch 44: FreeCAD's flatpak also brings gmsh and ccx; Icarus is our own build
  [ -d "$d" ] && args+=(--tmpfs "$d")
done
# Mixed folders: a symlink farm without the hidden names. The farm is a real folder of symlinks built here on each
# run (bwrap has a 9000-argument limit, too few for one --symlink per file in /usr/lib/x86_64-linux-gnu), mounted
# over the folder; the original is mounted again inside it at <folder>/.zhinu-orig, which the symlinks point at.
# Inside the folder, not under /run: a nested sandbox (the person's Python runs in its own bwrap, which binds /usr
# but hides /run and the home folder) must still follow them.
HIDDEN=(); FARMED=()
farm() {
  local dir=$1 key names n; [ -d "$dir" ] || return 0
  key=$(echo "$dir" | tr / _); FARMED+=("$dir")
  mkdir -p "$ORIG/farm$key/.zhinu-orig"
  # bwrap reads every source from the machine as it was, so the third mount takes the untouched folder.
  args+=(--ro-bind "$ORIG/farm$key" "$dir" --ro-bind "$dir" "$dir/.zhinu-orig")
  names=$(ls -A "$dir")
  while IFS= read -r n; do
    [ -n "$n" ] || continue
    if [[ "${n,,}" =~ $HIDE_RE ]]; then HIDDEN+=("$dir/$n"); continue; fi
    ln -s "$dir/.zhinu-orig/$n" "$ORIG/farm$key/$n"
  done <<<"$names"
}
for d in /usr/bin /usr/local/bin /usr/lib/x86_64-linux-gnu /usr/lib/python3/dist-packages /usr/local/lib "$HOME/.local/bin"; do
  [ -d "$d" ] || continue
  # Not `ls | grep -q`: with pipefail, grep -q closing early fails ls with SIGPIPE.
  if ls -A "$d" | grep -iE "$HIDE_RE" >/dev/null; then farm "$d"; fi
done

# Environment: nothing that points at them.
envargs=()
for v in $(compgen -e); do
  case "$v" in KICAD*|ZHINU_NGSPICE*|ZHINU_KICAD_CLI|ZHINU_FREECAD*|FREECAD*) envargs+=(--unsetenv "$v");; esac
done
NEWPATH=$(echo "$PATH" | tr : '\n' | grep -viE "$HIDE_RE" | paste -sd: -)
envargs+=(--setenv PATH "$NEWPATH" --setenv ZHINU_STANDALONE 1)

run_hidden() { bwrap "${args[@]}" "${envargs[@]}" --die-with-parent -- "$@"; }

probe() {
  echo "standalone-check: emptied folders:"
  local i; for ((i = 0; i < ${#args[@]}; i++)); do
    if [ "${args[$i]}" = --tmpfs ] && ! printf '%s\n' "${FARMED[@]:-}" | grep -qxF "${args[$((i + 1))]}"; then
      echo "  ${args[$((i + 1))]}"
    fi
  done
  echo "standalone-check: hidden files:"
  printf '  %s\n' "${HIDDEN[@]:-}"
  run_hidden bash -c '
    fail=0
    for t in kicad kicad-cli eeschema pcbnew ngspice freecad freecadcmd FreeCAD FreeCADCmd iverilog vvp gmsh ccx; do
      if command -v "$t" >/dev/null 2>&1; then echo "  STILL FOUND: $t ($(command -v "$t"))"; fail=1; fi
    done
    for f in /usr/share/kicad/symbols /usr/share/kicad/footprints /usr/share/kicad/3dmodels /usr/share/kicad/demos \
             /usr/lib/x86_64-linux-gnu/libngspice.so.0 /usr/lib/libngspice.so.0 /usr/lib/python3/dist-packages/pcbnew.py; do
      if [ -e "$f" ] && [ -n "$(ls -A "$f" 2>/dev/null || echo file)" ]; then echo "  STILL FOUND: $f"; fail=1; fi
    done
    if python3 -c "import ctypes; ctypes.CDLL(\"libngspice.so.0\")" 2>/dev/null; then echo "  STILL LOADS: libngspice.so.0"; fail=1; fi
    if python3 -c "import pcbnew" 2>/dev/null; then echo "  STILL IMPORTS: pcbnew"; fail=1; fi
    for d in /var/lib/flatpak/app/org.freecad.FreeCAD "$HOME"/.local/opt/iverilog*; do
      if [ -n "$(ls -A "$d" 2>/dev/null)" ]; then echo "  STILL FOUND: $d"; fail=1; fi
    done
    env | grep -E "^(KICAD|ZHINU_NGSPICE|ZHINU_KICAD_CLI)" && fail=1
    for t in node pnpm git python3 bash; do command -v "$t" >/dev/null || { echo "  MISSING (should stay): $t"; fail=1; }; done
    [ $fail = 0 ] && echo "standalone-check: KiCad, ngspice, FreeCAD, Icarus, Gmsh and CalculiX are gone; node, pnpm, git and python3 still work."
    exit $fail'
}

suite_cmd() {
  case "$1" in
    unit)     echo "pnpm -r --workspace-concurrency=1 --no-bail test" ;;
    e2e)      echo "pnpm e2e" ;;
    e2e-core) echo "env ZHINU_E2E_FEATURES=core pnpm e2e" ;;
    niulang)  echo "bash -c 'cd tests/e2e && npx playwright test -c niulang/playwright.config.ts'" ;;
    qixi)     echo "bash -c 'cd tests/e2e && npx playwright test -c qixi/playwright.config.ts'" ;;
    desktop)  echo "pnpm desktop:check" ;;
    *) return 1 ;;
  esac
}
suite_mem() { case "$1" in unit|desktop) echo "${ZHINU_SAFE_MEM:-6G}" ;; *) echo "${ZHINU_SAFE_MEM:-8G}" ;; esac; }

if [ "${1:-}" = --probe ]; then probe; exit $?; fi
if [ "${1:-}" = -- ]; then shift; run_hidden "$@"; exit $?; fi

probe || { echo "standalone-check: the hiding didn't work; not running the suites" >&2; exit 2; }
suites=("$@"); [ ${#suites[@]} -eq 0 ] && suites=(unit e2e e2e-core niulang qixi desktop)
LOG=${ZHINU_STANDALONE_LOG:-$ROOT/tests/standalone-check-logs}
mkdir -p "$LOG"
declare -A result
for s in "${suites[@]}"; do
  cmd=$(suite_cmd "$s") || { echo "standalone-check: unknown suite $s (unit e2e e2e-core niulang qixi desktop)" >&2; exit 2; }
  # Let other sessions' short runs go first (batch 38 coordinator): each suite is long, so before starting one,
  # wait while any safe-run.sh is running or waiting. ZHINU_STANDALONE_NO_YIELD=1 skips the wait.
  if [ "${ZHINU_STANDALONE_NO_YIELD:-}" != 1 ]; then
    while [ "$(pgrep -fc '^/bin/bash /[^ ]*/scripts/safe-run.sh')" -gt 0 ]; do sleep 30; done
  fi
  echo "standalone-check: $s: $cmd (log $LOG/$s.log)"
  set +e
  # safe-run outside (its cgroup and lock), the hidden world inside.
  ZHINU_SAFE_MEM=$(suite_mem "$s") "$SAFE_RUN" bwrap "${args[@]}" "${envargs[@]}" --die-with-parent -- bash -c "$cmd" >"$LOG/$s.log" 2>&1
  rc=$?
  set -e
  result[$s]=$rc
  echo "standalone-check: $s: exit $rc"
done
echo "standalone-check summary (KiCad, ngspice, FreeCAD, Icarus, Gmsh and CalculiX hidden):"
fail=0
for s in "${suites[@]}"; do
  if [ "${result[$s]}" = 0 ]; then echo "  pass  $s"; else echo "  FAIL  $s (exit ${result[$s]}, $LOG/$s.log)"; fail=1; fi
done
exit $fail
