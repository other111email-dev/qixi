#!/usr/bin/env bash
# Copy an ngspice build into vendor/ngspice/<platform>-<arch>/, the layout Qixi's own copy uses (Q0048):
#   bin/ngspice (Windows: ngspice_con.exe + the DLLs it needs), lib/ngspice/*.cm, share/ngspice/, COPYING.
# Left out on purpose (Q0048, PLAN §9):
#   table.cm   GPLv2+ (src/xspice/icm/table), not on the allow list
#   *.osdi     prebuilt Verilog-A device models, licences not stated in the package
#   examples, docs, the GUI program, the fftw build (libfftw3 is GPL)
# Usage:
#   scripts/stage-ngspice.sh <install-root> <platform-arch> <COPYING>
#     <install-root>  a folder with bin/ lib/ngspice/ share/ngspice/ (a `make install DESTDIR=…` prefix, or Spice64/ from the Windows 7z)
#     <platform-arch> linux-x64, win32-x64, darwin-arm64, darwin-x64
#     <COPYING>       ngspice's COPYING from the same release's source
set -euo pipefail
root=${1:?install root}; plat=${2:?platform-arch}; copying=${3:?COPYING file}
here=$(cd "$(dirname "$0")/.." && pwd)
out="$here/vendor/ngspice/$plat"
rm -rf "$out"; mkdir -p "$out/bin" "$out/lib/ngspice" "$out/share/ngspice"
case "$plat" in
  win32-*)
    cp "$root/bin/ngspice_con.exe" "$out/bin/"
    # Q0048: a shippable Windows copy is our own MinGW build with no OpenMP, sndfile or samplerate (no DLLs).
    # The official build needs libomp140.x86_64.dll, which Microsoft doesn't allow to be redistributed: copy its
    # DLLs only into a copy for trying, marked so the installer build refuses it.
    if [ -f "$root/bin/libomp140.x86_64.dll" ]; then
      for d in sndfile.dll samplerate.dll libomp140.x86_64.dll; do [ -f "$root/bin/$d" ] && cp "$root/bin/$d" "$out/bin/"; done
      echo "official Windows build: needs libomp140 (not redistributable), for trying only" > "$out/NOT-FOR-SHIPPING"
      echo "warning: $plat staged from a build that needs libomp140.x86_64.dll; marked NOT-FOR-SHIPPING" >&2
    fi
    ;;
  *)
    cp "$root/bin/ngspice" "$out/bin/"
    ;;
esac
for cm in "$root"/lib/ngspice/*.cm; do
  [ "$(basename "$cm")" = table.cm ] && continue
  cp "$cm" "$out/lib/ngspice/"
done
# share/ngspice/scripts holds ngspice's own spinit (unused: Qixi writes its own) and small helper scripts.
[ -d "$root/share/ngspice/scripts" ] && cp -r "$root/share/ngspice/scripts" "$out/share/ngspice/"
cp "$copying" "$out/COPYING"
cat > "$out/README.txt" <<EOF
ngspice for Qixi ($plat), staged by scripts/stage-ngspice.sh from $(basename "$root").
ngspice: https://ngspice.sourceforge.io  Licence: COPYING (modified BSD; Sparse MIT; KLU and numparam LGPL-2.1).
Left out: table.cm (GPL-2.0+), prebuilt .osdi models, examples, docs. See Qixi record Q0048.
EOF
du -sh "$out"
