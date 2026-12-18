#!/usr/bin/env bash
# ngspice-smoke.sh: check a staged ngspice copy (vendor/ngspice/<platform>-<arch>, scripts/stage-ngspice.sh) the way
# Qixi starts it (Q0048): its own spinit loading every code model by full path (SPICE_SCRIPTS), then a divider
# (10 V over 1k / 1k) whose output must be 5 V. Run by .github/workflows/ngspice.yml on each runner, and by hand.
#   scripts/ngspice-smoke.sh <staged dir>
set -euo pipefail
home=$(cd "${1:?usage: ngspice-smoke.sh <staged dir>}" && pwd)
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) prog="$home/bin/ngspice_con.exe"; native() { cygpath -m "$1"; } ;; *) prog="$home/bin/ngspice"; native() { printf '%s' "$1"; } ;; esac
[ -f "$prog" ] || { echo "ngspice-smoke: no $prog" >&2; exit 1; }
[ -f "$home/COPYING" ] || { echo "ngspice-smoke: no COPYING in $home" >&2; exit 1; }
[ ! -e "$home/NOT-FOR-SHIPPING" ] || { echo "ngspice-smoke: $home is marked NOT-FOR-SHIPPING" >&2; exit 1; }
[ ! -e "$home/lib/ngspice/table.cm" ] || { echo "ngspice-smoke: table.cm (GPL) must not be staged" >&2; exit 1; }
tmp=$(mktemp -d "${TMPDIR:-/tmp}/ngspice-smoke-XXXXXX"); trap 'rm -rf "$tmp"' EXIT
n=0
: > "$tmp/spinit"
for cm in "$home"/lib/ngspice/*.cm; do [ -f "$cm" ] || continue; echo "codemodel $(native "$cm")" >> "$tmp/spinit"; n=$((n + 1)); done
[ "$n" -gt 0 ] || { echo "ngspice-smoke: no code models in $home/lib/ngspice" >&2; exit 1; }
cat > "$tmp/divider.cir" <<'EOF'
* divider: 10 V over 1k / 1k
V1 in 0 10
R1 in out 1k
R2 out 0 1k
.control
op
print v(out)
.endc
.end
EOF
SPICE_SCRIPTS=$(native "$tmp") SPICE_LIB_DIR=$(native "$home/share/ngspice") "$prog" -b "$(native "$tmp/divider.cir")" > "$tmp/out.txt" 2>&1 || true
if ! grep -qiE '^v\(out\) = 5\.0+e\+00' "$tmp/out.txt"; then
  echo "ngspice-smoke: the divider didn't give 5 V:" >&2; cat "$tmp/out.txt" >&2; exit 1
fi
if grep -qiE 'error|could not|cannot' "$tmp/out.txt"; then
  echo "ngspice-smoke: ngspice reported a problem (a code model didn't load?):" >&2; cat "$tmp/out.txt" >&2; exit 1
fi
echo "ngspice-smoke: ok ($n code models loaded, divider 5 V) $("$prog" -v 2>/dev/null | grep -m1 -i 'ngspice-' | tr -s ' ' || true)"
