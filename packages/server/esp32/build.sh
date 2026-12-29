#!/bin/sh
# Builds qixi-esp32.wasm (Q0114) from this crate and esp32sim with esp32sim.patch.
#   sh packages/server/esp32/build.sh <folder with esp32sim at the commit below>
# Needs git, and Rust with the target wasm32-unknown-unknown (1.99.0 made the file that is here). No network: esp32sim has
# no other crates to fetch for this part. It changes nothing in the folder given: a patched copy is made in /tmp/qixi-esp32-build.
set -eu
COMMIT=$(sed -n 's/^commit: *//p' "$(dirname "$0")/README.md")
here=$(cd "$(dirname "$0")" && pwd); from=$(cd "$1" && pwd)
[ "$(git -C "$from" rev-parse HEAD)" = "$COMMIT" ] || { echo "esp32sim has to be at $COMMIT" >&2; exit 1; }
# Always the same folder: Rust puts a crate's folder into the names of its functions, which decide their order in the file.
# So the same sources and the same Rust give the same bytes on another computer too. mkdir refuses one that is there already.
work=/tmp/qixi-esp32-build
mkdir "$work" || { echo "$work is there already: is another build going on? If not, take it away" >&2; exit 1; }
trap 'rm -rf "$work"' EXIT
git clone -q --no-hardlinks "$from" "$work/esp32sim"
git -C "$work/esp32sim" apply "$here/esp32sim.patch"
mkdir "$work/crate"; cp -r "$here/Cargo.toml" "$here/build.rs" "$here/src" "$work/crate/"
cd "$work/crate"
# The folders of this computer stay out of the file.
RUSTFLAGS="-Cllvm-args=-inline-threshold=2000 --remap-path-prefix=$work=/qixi --remap-path-prefix=$HOME=/home" cargo build --release --offline -j2 --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/release/qixi_esp32.wasm "$here/qixi-esp32.wasm"
sha256sum "$here/qixi-esp32.wasm"
