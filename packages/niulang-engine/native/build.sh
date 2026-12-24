#!/usr/bin/env bash
# Build the native engine worker (batch 41 o1, Niulang 0239) on Linux, without sudo:
#   1. micromamba (one static program, mamba-org's GitHub releases) in $QIXI_OCCT_NATIVE (default ~/.cache/zhinu/occt-native);
#   2. the conda-forge environment from environment.lock (OCCT 8.0.1 novtk, cmake, ninja, conda-forge's GCC) there;
#   3. CMake + Ninja, two jobs (a laptop stays usable), into build-source/ beside this file (QIXI_OCCT, below).
# Steps 1 and 2 download (about 290 MB, once); with them done, this only builds. The program is
# build-source/niulang-occt-worker; the engine host uses it when it's there (packages/niulang-engine/src/index.ts).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="${QIXI_OCCT_NATIVE:-$HOME/.cache/zhinu/occt-native}"
mm="$root/bin/micromamba"
env="$root/env"
export MAMBA_ROOT_PREFIX="$root/root"
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) lock="$here/environment.lock" mm_name=micromamba-linux-64 mm_sha=9496f94a8b78c536573c93d946ec9bba74bd9ff79ee55aaa4b546e30db8f511b ;;
  Linux-aarch64) lock="$here/environment-aarch64.lock" mm_name=micromamba-linux-aarch64 mm_sha=0289350c2c89f7410554041e25b444cce30df326b227e70ead3e4a1e0b316286 ;;
  *) echo "build.sh: only Linux on x86-64 and Arm so far; this is $(uname -s)-$(uname -m)" >&2; exit 2 ;;
esac
if [ ! -x "$mm" ]; then
  mkdir -p "$root/bin"
  # micromamba 2.3.3, the static Linux build, as recorded in docs/batch-41-reports/o1.md (sha256 checked).
  curl -fsSL -o "$mm.part" "https://github.com/mamba-org/micromamba-releases/releases/download/2.3.3-0/$mm_name"
  echo "$mm_sha  $mm.part" | sha256sum -c - >/dev/null
  chmod +x "$mm.part" && mv "$mm.part" "$mm"
fi
if [ ! -f "$env/conda-meta/history" ] || ! cmp -s "$lock" "$env/.qixi-environment.lock"; then
  # The exact packages (URLs with md5) of the lock: the same environment on every machine.
  rm -rf "$env"
  "$mm" create -y -p "$env" --file "$lock" >&2
  cp "$lock" "$env/.qixi-environment.lock"
fi
jobs="${QIXI_NATIVE_JOBS:-2}"
# Which OCCT (batch 41 o4; o5 made `source` the default, Ben allowed the GCC runtime exception 2026-12-22): `source`
# (OCCT built by build-occt.sh without FreeImage and the visualisation libraries, into build-source/; what ships) or
# `conda` (o1's: conda-forge's package in the environment, into build/; it loads FreeImage, so never shipped). The source
# build's lib folder goes first in CMake's search and in the program's RUNPATH (conda-forge's compiler flags add the
# environment's lib to RUNPATH too, and its OCCT has the same library names), so its toolkits are the ones loaded.
case "${QIXI_OCCT:-source}" in
  conda) out="$here/build"; prefixes="$env"; ldflags="${LDFLAGS:-}"; src_flag=OFF ;;
  source)
    occt="$root/occt-8.0.1-noimage"
    [ -f "$occt/lib/cmake/opencascade/OpenCASCADEConfig.cmake" ] || "$here/build-occt.sh" >/dev/null
    out="$here/build-source"; prefixes="$occt;$env"; ldflags="-Wl,-rpath,$occt/lib"; src_flag=ON ;;
  *) echo "build.sh: QIXI_OCCT is conda or source, not '$QIXI_OCCT'" >&2; exit 2 ;;
esac
"$mm" run -p "$env" env QIXI_LDFLAGS="$ldflags" bash -c 'export LDFLAGS="$QIXI_LDFLAGS ${LDFLAGS:-}"; exec "$@"' _ \
  cmake -S "$here" -B "$out" -G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_PREFIX_PATH="$prefixes" -DQIXI_OCCT_SOURCE="$src_flag" >&2
"$mm" run -p "$env" cmake --build "$out" -j "$jobs" >&2
echo "$out/niulang-occt-worker"
