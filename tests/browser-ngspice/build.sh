#!/usr/bin/env bash
# ngspice 47 for the browser (Q0096): a test, not part of Qixi. Runs inside Emscripten's own image on a throwaway machine
# (.github/workflows/ngspice-browser.yml):   build.sh <ngspice source, just unpacked> <out folder>
#   LONGJMP=wasm        ngspice's jumps through the browser's own exceptions (default)
#   LONGJMP=emscripten  through JavaScript: slower, for old browsers
#   LONGJMP=native      no browser at all: the same steps with this computer's compiler, to try the built-in code models
set -euo pipefail
src=$(cd "${1:?ngspice source}" && pwd); mkdir -p "${2:?out folder}"; out=$(cd "$2" && pwd); here=$(cd "$(dirname "$0")" && pwd)
how=${LONGJMP:-wasm}; jobs=${JOBS:-$(nproc)}
run() { local log=$1; shift; "$@" > "$src/web/$log" 2>&1 || { echo "FAILED: $log"; tail -80 "$src/web/$log"; exit 1; }; }
"$here/static-models.sh" "$src"
mkdir -p "$src/web"; cd "$src/web"
icm="$PWD/src/xspice/icm"
if [ "$how" = native ]; then
  em=(); emm=(); flags="-O2"; host=(); link=""; libs="-lstdc++ -ldl"
else
  em=(emconfigure); emm=(emmake); flags="-O3 -sSUPPORT_LONGJMP=$how"; libs=""
  # One transistor model is C++ and throws: by the same way as the jumps.
  [ "$how" = wasm ] && flags="$flags -fwasm-exceptions"
  # cmpp, which writes the code models' C, is built for this machine: ngspice's own way for a cross build.
  host=(--host=wasm32-unknown-emscripten --build=x86_64-pc-linux-gnu CC_FOR_BUILD="${CC_FOR_BUILD:-cc}")
  link="$flags -sDEFAULT_TO_CXX -sALLOW_MEMORY_GROWTH=1 -sMAXIMUM_MEMORY=4GB -sSTACK_SIZE=4MB -sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=web,worker,node -sINVOKE_RUN=0 -sEXIT_RUNTIME=1 -sFORCE_FILESYSTEM=1 -sEXPORTED_RUNTIME_METHODS=FS,ENV,callMain,HEAPU8"
fi
# As Qixi's own copy (ngspice.yml), without OSDI, which loads compiled libraries, and CIDER, which nothing in Qixi uses.
run configure.log "${em[@]}" ../configure "${host[@]}" --with-x=no --enable-xspice --disable-osdi --disable-cider --with-readline=no --with-editline=no \
  --with-fftw3=no --disable-openmp --disable-debug ac_cv_header_sndfile_h=no ac_cv_lib_sndfile_sf_command=no ac_cv_header_samplerate_h=no \
  ac_cv_lib_samplerate_src_process=no CFLAGS="$flags" CXXFLAGS="$flags" CPPFLAGS="-I$icm"
# The code models first: the program needs their lists. As plug-ins (.cm) they have no use here, so those aren't linked.
sed -i 's|^SUBDIRS = mif .*|SUBDIRS = mif cm enh evt idn|' src/xspice/Makefile
sed -i -e 's|^CMDIRS = .*|CMDIRS = spice2poly digital analog xtradev xtraevt tlines|' -e 's|^\t$(CC).* $^ $(LIBS) -o $@$|\ttouch $@|' "$icm/GNUmakefile"
[ "$(grep -c 'touch \$@$' "$icm/GNUmakefile")" = 1 ] || { echo "the code models' makefile isn't what it was in ngspice 47"; exit 1; }
# In a cross build the cmpp that runs here is in build/, which this makefile doesn't know when it asks for the models' names.
[ "$how" = native ] || sed -i 's|^    cmpp = ../cmpp/cmpp$|    cmpp = ../cmpp/build/cmpp|' "$icm/GNUmakefile"
run cmpp.log "${emm[@]}" make -C src/xspice/cmpp
run icm.log "${emm[@]}" make -C "$icm" -j"$jobs"
objs=$(find "$icm"/{spice2poly,digital,analog,xtradev,xtraevt,tlines} -mindepth 2 -name '*.o' | sort | tr '\n' ' ')
echo "code model objects: $(wc -w <<< "$objs")"
[ "$(wc -w <<< "$objs")" -gt 100 ] || { echo "the code models weren't built"; tail -40 icm.log; exit 1; }
for d in include/ngspice include/cppduals/duals misc maths frontend spicelib xspice; do run "make-${d//\//-}.log" "${emm[@]}" make -C "src/$d" -j"$jobs"; done
ext=$(sed -n 's/^EXEEXT = *//p' src/Makefile)
run link.log "${emm[@]}" make -C src -j"$jobs" "ngspice$ext" LDFLAGS="$link" LIBS="$objs $icm/tline_common.o $icm/msline_common.o -lm $libs"
ls -la src/ | grep -i "ngspice"
if [ "$how" = native ]; then cp "src/ngspice$ext" "$out/ngspice"; exit; fi
cp src/ngspice.wasm "$out/ngspice.wasm"; cp "src/ngspice$ext" "$out/ngspice.mjs"; cp "$src/COPYING" "$out/COPYING"
{ emcc --version | head -1; echo "ngspice 47, longjmp $how"; } > "$out/built-with.txt"
