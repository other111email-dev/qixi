#!/usr/bin/env bash
# build-occt.sh: OCCT 8.0.1 built from its source without FreeImage, FreeType, X11, OpenGL, Tcl/Tk, VTK or Draw
# (batch 41 o4, Ben's option (b), Niulang 0239). The native worker built on it (`QIXI_OCCT=source build.sh`) then
# carries only OCCT's toolkits and the C++ runtime (libstdc++, libgcc_s), plus glibc from the system.
#
#   packages/niulang-engine/native/build-occt.sh          (QIXI_OCCT_JOBS, default 2; ~1 h with 3 jobs here)
#
# 1. The source: OCCT's own GitHub repository at the commit of tag V8_0_1 (b8f597c6…, the one replicad's
#    opencascade.js pins, o1), 45 MB, sha256 checked, into $QIXI_OCCT_NATIVE/src-dl (once).
# 2. The compilers: o1's conda-forge environment (environment.lock: GCC 15, cmake 3.31, ninja). `micromamba run`
#    doesn't apply the compilers' activation flags, so the flags conda-forge's occt 8.0.1 package was built with are
#    given here, as its installed OpenCASCADEConfig.cmake records them (OpenCASCADE_CXX_FLAGS, _LINKER_FLAGS, without
#    the build machine's paths): -march=nocona -mtune=haswell -O2 -ftree-vectorize …, then OCCT's Release -O3.
#    Its Release flags are "-O3 -DNDEBUG -s" with no -DNo_Exception, configured after adm/cmake/occt_defs_flags.cmake
#    adds it, so conda-forge built with BUILD_RELEASE_DISABLE_EXCEPTIONS=OFF: OCCT's own checks still throw (as in
#    o1's build, which the WebAssembly engine was matched against). Same arithmetic: no FMA in either (nocona has none).
# 3. Configure (no OCCT file patched): every module off, and only the toolkits the worker links as
#    BUILD_ADDITIONAL_TOOLKITS; OCCT's CMake adds what they need. TKDESTEP needs TKXCAF, which needs TKV3d and
#    TKService (src/DataExchange/TKXCAF/EXTERNLIB.cmake), so those are still built, but every library they would take
#    from outside OCCT is a CSF_ variable that USE_FREEIMAGE / USE_FREETYPE / USE_XLIB / USE_OPENGL turn empty
#    (adm/cmake/occt_csf.cmake). TKOpenGl isn't built (USE_OPENGL off removes it, CMakeLists.txt).
# 4. Install into $QIXI_OCCT_NATIVE/occt-8.0.1-noimage (the build folder is deleted afterwards).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="${QIXI_OCCT_NATIVE:-$HOME/.cache/zhinu/occt-native}"
mm="$root/bin/micromamba"
env="$root/env"
export MAMBA_ROOT_PREFIX="$root/root"
commit=b8f597c677811d1f9f4d8a97f5ae2825c0353a42
sha=dba62b81078dd43cec23feba89432be301582341001edad1b93342ad8bda35ea
tar="$root/src-dl/OCCT-8.0.1-b8f597c6.tar.gz"
src="$root/src/OCCT-$commit"
prefix="$root/occt-8.0.1-noimage"
bld="$root/occt-build"
jobs="${QIXI_OCCT_JOBS:-2}"
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) cpu="-march=nocona -mtune=haswell" ;;
  # Every 64-bit Arm has fused multiply-add and GCC uses it unless told not to: off, so the sums are the x86-64 build's
  # and WebAssembly's (point 2 above).
  Linux-aarch64) cpu="-ffp-contract=off" ;;
  *) echo "build-occt.sh: only Linux on x86-64 and Arm so far; this is $(uname -s)-$(uname -m)" >&2; exit 2 ;;
esac
# The compilers come from build.sh's environment (it makes it when missing, then builds the default worker).
[ -x "$env/bin/cmake" ] || "$here/build.sh" >/dev/null
if [ ! -f "$tar" ]; then
  mkdir -p "$root/src-dl"
  curl -fsSL -o "$tar.part" "https://github.com/Open-Cascade-SAS/OCCT/archive/$commit.tar.gz"
  mv "$tar.part" "$tar"
fi
echo "$sha  $tar" | sha256sum -c - >/dev/null || { echo "build-occt.sh: $tar isn't the recorded source (sha256)" >&2; exit 1; }
if [ ! -f "$src/adm/cmake/version.cmake" ]; then
  mkdir -p "$root/src"
  tar -xzf "$tar" -C "$root/src"
fi

# The toolkits the worker links (CMakeLists.txt beside this file); OCCT's CMake adds their dependencies.
# conda-forge's occt 8.0.1 novtk_h6e372de_101 flags (OpenCASCADEConfig.cmake), less -isystem / -fdebug-prefix-map / -rpath.
cflags="$cpu -ftree-vectorize -fPIC -fstack-protector-strong -fno-plt -O2 -ffunction-sections -pipe -fno-merge-constants"
cxxflags="-fvisibility-inlines-hidden -fmessage-length=0 $cflags"
ldflags="-Wl,-O2 -Wl,--sort-common -Wl,--as-needed -Wl,-z,relro -Wl,-z,now -Wl,--disable-new-dtags -Wl,--gc-sections -Wl,--allow-shlib-undefined"
toolkits="TKernel TKMath TKG2d TKG3d TKGeomBase TKGeomAlgo TKBRep TKTopAlgo TKPrim TKBO TKBool TKFillet TKOffset TKFeat TKHLR TKShHealing TKMesh TKDESTEP TKXSBase TKDE"
"$mm" run -p "$env" cmake -S "$src" -B "$bld" -G Ninja \
  -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_C_FLAGS="$cflags" -DCMAKE_CXX_FLAGS="$cxxflags" \
  -DCMAKE_SHARED_LINKER_FLAGS="$ldflags" -DCMAKE_EXE_LINKER_FLAGS="$ldflags" \
  -DBUILD_RELEASE_DISABLE_EXCEPTIONS=OFF \
  -DCMAKE_INSTALL_RPATH='$ORIGIN' \
  -DCMAKE_INSTALL_PREFIX="$prefix" \
  -DINSTALL_DIR_LAYOUT=Unix \
  -DBUILD_LIBRARY_TYPE=Shared \
  -DBUILD_MODULE_FoundationClasses=OFF -DBUILD_MODULE_ModelingData=OFF -DBUILD_MODULE_ModelingAlgorithms=OFF \
  -DBUILD_MODULE_Visualization=OFF -DBUILD_MODULE_ApplicationFramework=OFF -DBUILD_MODULE_DataExchange=OFF \
  -DBUILD_MODULE_Draw=OFF \
  -DBUILD_ADDITIONAL_TOOLKITS="$toolkits" \
  -DUSE_FREEIMAGE=OFF -DUSE_FREETYPE=OFF -DUSE_XLIB=OFF -DUSE_OPENGL=OFF -DUSE_GLES2=OFF -DUSE_TK=OFF -DUSE_VTK=OFF \
  -DUSE_TBB=OFF -DUSE_RAPIDJSON=OFF -DUSE_DRACO=OFF -DUSE_FFMPEG=OFF -DUSE_OPENVR=OFF -DUSE_EIGEN=OFF -DUSE_D3D=OFF \
  -DBUILD_GTEST=OFF -DBUILD_DOC_Overview=OFF -DBUILD_USE_PCH=OFF \
  -DCMAKE_PREFIX_PATH="$env" >&2
"$mm" run -p "$env" cmake --build "$bld" -j "$jobs" >&2
rm -rf "$prefix"
"$mm" run -p "$env" cmake --install "$bld" >&2
# Each toolkit finds the others beside it and nothing else (CMAKE_INSTALL_RPATH $ORIGIN above): never a folder that
# holds conda-forge's own OCCT (the same library names, with FreeImage), so a toolkit the worker doesn't link directly
# (TKXCAF, TKV3d, TKService, …) can't load from there. libstdc++ / libgcc_s come from the worker's RUNPATH or the
# packaged folder. conda-forge's GCC adds -rpath <env>/lib from its specs, which CMake keeps as the "toolchain portion"
# of the install RPATH ($ORIGIN:<env>/lib, measured), so CMake's ELF editor sets it to $ORIGIN alone afterwards.
for f in "$prefix"/lib/libTK*.so.*; do
  [ -L "$f" ] && continue
  printf 'file(RPATH_SET FILE "%s" NEW_RPATH "$ORIGIN")\n' "$f"
done > "$prefix/.rpath.cmake"
"$mm" run -p "$env" cmake -P "$prefix/.rpath.cmake" >&2
rm -f "$prefix/.rpath.cmake"
for f in "$prefix"/lib/libTK*.so.*; do
  [ -L "$f" ] && continue
  rp=$(readelf -d "$f" | sed -n 's/.*(\(RUNPATH\|RPATH\)).*\[\(.*\)\]/\2/p')
  [ "$rp" = '$ORIGIN' ] || { echo "build-occt.sh: $(basename "$f") has RUNPATH '$rp', not \$ORIGIN" >&2; exit 1; }
done
# What it was built from, for package.sh's MANIFEST.
printf 'OCCT 8.0.1 from source: https://github.com/Open-Cascade-SAS/OCCT/archive/%s.tar.gz sha256 %s; built by packages/niulang-engine/native/build-occt.sh\n' "$commit" "$sha" > "$prefix/QIXI-BUILD.txt"
[ "${QIXI_OCCT_KEEP_BUILD:-0}" = 1 ] || rm -rf "$bld"   # QIXI_OCCT_KEEP_BUILD=1 keeps it for a quicker rebuild
echo "$prefix"
