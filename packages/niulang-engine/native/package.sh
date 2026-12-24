#!/usr/bin/env bash
# package.sh: the native engine worker as a folder that runs with no conda (batch 41 o3, Niulang 0239).
#
#   packages/niulang-engine/native/package.sh <dest> [--no-build]
#       The worker on OCCT built from source by build-occt.sh, without FreeImage and the visualisation libraries
#       (batch 41 o4; the default since o5, QIXI_OCCT=source): build-source/ and $QIXI_OCCT_NATIVE/occt-8.0.1-noimage
#       are carried, the conda environment gives only the C++ runtime (libstdc++, libgcc_s: GCC runtime exception,
#       allowed by Ben 2026-12-22).
#   QIXI_OCCT=conda packages/niulang-engine/native/package.sh <dest>   (o1's build on conda-forge's OCCT; it carries
#       FreeImage and other libraries not on PLAN §9's allow list, so it is never shipped)
#
# <dest> (made empty first) gets:
#   niulang-occt-worker     the worker, its RUNPATH set to $ORIGIN (CMake's file(RPATH_SET); no patchelf)
#   lib*.so.*               every shared library ldd resolves inside the conda environment (OCCT's toolkits, what they
#                           load, conda-forge's libstdc++ / libgcc_s), copied under the name the loader asks for. Each
#                           one's own RPATH must be relative ($ORIGIN…): conda-forge's are $ORIGIN/., so one flat folder works
#   MANIFEST.txt            every file with its size, sha256 and conda-forge package and licence; the glibc it needs
# Libraries a basic Linux system has (glibc's: libc, libm, libpthread, libdl, librt, ld-linux, the vdso) are not carried;
# anything else ldd resolves outside the environment stops the script. Then it checks the folder on its own: ldd with
# an empty environment finds every library inside <dest>, and the worker answers its hello and `info` started with
# `env -i`.
#
# Used by scripts/build-setup.sh (Linux: on by default since batch 41 o5; --without-native-engine leaves it out), and by
# `pnpm niulang native package <dest>`. Linux on x86-64 and Arm so far.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
dest="${1:?usage: package.sh <dest> [--no-build]}"; build=1
[ "${2:-}" = --no-build ] && build=0
root="${QIXI_OCCT_NATIVE:-$HOME/.cache/zhinu/occt-native}"
env="$root/env"
mm="$root/bin/micromamba"
export MAMBA_ROOT_PREFIX="$root/root"
fail() { echo "package.sh: $*" >&2; exit 1; }
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) cpu=x86-64 ;;
  Linux-aarch64) cpu=Arm64 ;;
  *) fail "only Linux on x86-64 and Arm so far; this is $(uname -s)-$(uname -m)" ;;
esac
export QIXI_OCCT="${QIXI_OCCT:-source}"   # build.sh below builds the same one
case "$QIXI_OCCT" in
  conda) out="$here/build"; occt_src="" ;;
  source) out="$here/build-source"; occt_src="$root/occt-8.0.1-noimage" ;;
  *) fail "QIXI_OCCT is conda or source, not '$QIXI_OCCT'" ;;
esac
if [ "$build" = 1 ]; then "$here/build.sh" >/dev/null; fi
[ -x "$out/niulang-occt-worker" ] || fail "not built: run $here/build.sh (or pnpm niulang native build)"
[ -d "$env/lib" ] || fail "no conda environment in $env (build.sh makes it)"
[ -z "$occt_src" ] || [ -f "$occt_src/QIXI-BUILD.txt" ] || fail "no OCCT built from source in $occt_src (build-occt.sh makes it)"
case "$dest" in /*) ;; *) dest="$PWD/$dest" ;; esac
rm -rf -- "$dest"
mkdir -p "$dest"
# The worker with RUNPATH $ORIGIN only. The build's RUNPATH also names the conda environment (conda-forge's compiler
# flags add -Wl,-rpath,$PREFIX/lib), so CMake's own ELF editor rewrites it (file(RPATH_SET), CMake 3.21+; no patchelf).
w="$dest/niulang-occt-worker"
cp "$out/niulang-occt-worker" "$w"
printf 'file(RPATH_SET FILE "%s" NEW_RPATH "$ORIGIN")\n' "$w" > "$dest/.rpath.cmake"
"$mm" run -p "$env" cmake -P "$dest/.rpath.cmake" >/dev/null
rm -f "$dest/.rpath.cmake"
rp=$(readelf -d "$w" | sed -n 's/.*(\(RUNPATH\|RPATH\)).*\[\(.*\)\]/\2/p')
[ "$rp" = '$ORIGIN' ] || fail "the worker's RUNPATH is '$rp', not \$ORIGIN"

# glibc's own libraries: every Linux system has them (the version is checked below).
system_lib() { case "$1" in linux-vdso.so.*|libc.so.6|libm.so.6|libpthread.so.0|libdl.so.2|librt.so.1|ld-linux-x86-64.so.2|/lib64/ld-linux-x86-64.so.2|ld-linux-aarch64.so.1|/lib/ld-linux-aarch64.so.1) return 0 ;; *) return 1 ;; esac; }
# ldd of the built worker (it resolves through the build's rpath, the conda environment).
carried=0
while read -r name arrow path _; do
  [ -n "$name" ] || continue
  system_lib "$name" && continue
  [ "$arrow" = "=>" ] && [ -n "$path" ] && [ "$path" != "not" ] || fail "ldd: $name isn't found"
  case "$(realpath "$path")" in
    "$(realpath "$env")"/*) cp -L "$path" "$dest/$name"; carried=$((carried + 1)) ;;
    "${occt_src:-/nonexistent}"/*|"$(realpath "${occt_src:-/nonexistent}" 2>/dev/null || echo /nonexistent)"/*)
      cp -L "$path" "$dest/$name"; carried=$((carried + 1)) ;;   # QIXI_OCCT=source: OCCT's own toolkits
    *) fail "$name resolves outside the conda environment ($path): not a library every Linux system has, and not carried" ;;
  esac
done < <(ldd "$out/niulang-occt-worker" | sed 's/^[[:space:]]*//; s/ (0x[0-9a-f]*)$//')
# Each carried library's own search path must be relative to where it is (conda-forge's are $ORIGIN/. and a few
# $ORIGIN/../lib, which in one flat folder finds nothing more): an absolute one would reach into the builder's machine.
for f in "$dest"/lib*; do
  r=$(readelf -d "$f" | sed -n 's/.*(\(RUNPATH\|RPATH\)).*\[\(.*\)\]/\2/p')
  IFS=: read -ra parts <<<"$r"
  for x in ${parts[@]+"${parts[@]}"}; do case "$x" in '$ORIGIN'|'$ORIGIN/'*) ;; *) fail "$(basename "$f") searches $x: not relative to its folder" ;; esac; done
done

# The folder on its own: nothing from the conda environment, nothing unresolved.
check=$(env -i ldd "$w")
if echo "$check" | grep -q 'not found'; then echo "$check" | grep 'not found' >&2; fail "a library isn't found from the folder alone"; fi
outside=$(echo "$check" | awk '$2 == "=>" { print $1, $3 }' | while read -r n p; do system_lib "$n" || case "$p" in "$dest"/*) ;; *) echo "$n $p" ;; esac; done)
[ -z "$outside" ] || { echo "$outside" >&2; fail "these load from outside the folder"; }
# The newest glibc symbol version any file asks for: the oldest glibc it runs on.
glibc=$(for f in "$w" "$dest"/lib*; do objdump -T "$f" 2>/dev/null; done | grep -o 'GLIBC_[0-9][0-9.]*' | sed 's/GLIBC_//' | sort -uV | tail -1)
# The worker answers on its own (env -i: no conda, no LD_LIBRARY_PATH): its hello, then `info`, then stop.
reply=$(printf '%s\n' '{"type":"request","id":"1","method":"info","params":{}}' '{"type":"stop"}' | env -i "$w" 2>/dev/null || true)
echo "$reply" | grep -q '"methods"' || { echo "$reply" | head -5 >&2; fail "the packaged worker didn't answer info"; }
occt=$(echo "$reply" | grep -o 'OCCT [0-9][0-9.]*' | head -1 | cut -d' ' -f2)

# MANIFEST.txt: what's carried, from which conda-forge package, under which licence.
node -e '
  const fs = require("fs"), path = require("path"), crypto = require("crypto");
  const [dest, env, glibc, occt, srcOcct, cpu] = process.argv.slice(1);
  const owner = new Map();
  for (const f of fs.readdirSync(path.join(env, "conda-meta")).filter((f) => f.endsWith(".json"))) {
    const m = JSON.parse(fs.readFileSync(path.join(env, "conda-meta", f), "utf8"));
    // A runtime package wins over the compiler devel package holding a file of the same name (libstdc++, libgcc_s).
    const devel = /-devel_|_linux-(64|aarch64)$/.test(m.name);
    for (const p of m.files || []) if (!devel || !owner.has(path.basename(p))) owner.set(path.basename(p), `${m.name} ${m.version} (${m.license || "licence not stated"})`);
  }
  const rows = fs.readdirSync(dest).filter((f) => f !== "MANIFEST.txt").sort().map((f) => {
    const b = fs.readFileSync(path.join(dest, f));
    // OCCT built from source (QIXI_OCCT=source, build-occt.sh): its toolkits are not a conda-forge package.
    const fromSource = srcOcct && fs.existsSync(path.join(srcOcct, "lib", f));
    const real = f === "niulang-occt-worker" ? "Qixi (this repo)"
      : fromSource ? `occt ${occt || "8.0.1"} built from source by build-occt.sh, without FreeImage, FreeType, X11 or OpenGL (LGPL-2.1-only, with the Open CASCADE exception)`
      : owner.get(path.basename(fs.realpathSync(path.join(env, "lib", f)))) ?? owner.get(f) ?? "unknown";
    return `${f}\t${b.length}\t${crypto.createHash("sha256").update(b).digest("hex")}\t${real}`;
  });
  const total = rows.reduce((s, r) => s + Number(r.split("\t")[1]), 0);
  fs.writeFileSync(path.join(dest, "MANIFEST.txt"), [
    "# The native engine worker, packaged by packages/niulang-engine/native/package.sh (batch 41 o3, Niulang 0239).",
    `# OCCT ${occt || "?"}; needs glibc ${glibc} or newer (${cpu} Linux); ${rows.length} files, ${total} bytes.`,
    srcOcct
      ? "# Shipped in Linux Qixi (batch 41 o5): OCCT LGPL-2.1 with the Open CASCADE exception, libstdc++ / libgcc_s GPL-3.0 WITH GCC-exception-3.1 (THIRD-PARTY-NOTICES, licenses/)."
      : "# NOT FOR SHIPPING: the conda-forge OCCT carries FreeImage and libraries not on the PLAN §9 allow list (QIXI_OCCT=conda; batch 41 o1 report, For Ben 1).",
    ...(srcOcct ? [`# ${fs.readFileSync(path.join(srcOcct, "QIXI-BUILD.txt"), "utf8").trim()}`] : []),
    "# file\tbytes\tsha256\tpackage (licence)",
    ...rows, ""].join("\n"));
' "$dest" "$env" "$glibc" "$occt" "$occt_src" "$cpu"
echo "package.sh: $dest: the worker + $carried libraries, $(du -sh "$dest" | cut -f1), glibc $glibc or newer, OCCT ${occt:-?}" >&2
echo "$dest"
