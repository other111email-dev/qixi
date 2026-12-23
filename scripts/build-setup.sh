#!/usr/bin/env bash
# build-setup.sh (pnpm setup:build): build Qixi Setup with Qixi inside it (Qixi Q0049, batch 39 n1b; Windows and macOS n5).
#
#   scripts/build-setup.sh [--release <dir>] [--no-release] [--ref <git ref>] [--out <dir>] [--ngspice <dir>] [--version <v>]
#                          [--platform linux-x64|win32-x64|darwin-arm64|darwin-x64] [--with-native-engine]
#
#   --platform the system to build for; it must be this machine's (default), since ngspice and the smoke checks are
#              native. Linux: Bash and GNU tools. Windows: Git Bash (GNU coreutils), run where symbolic links can be made
#              (GitHub's runners; MSYS=winsymlinks:nativestrict is set here). macOS: GNU coreutils first on PATH
#              (Homebrew's coreutils gnubin: `cp --parents`, `realpath -m`). The workflows in .github/workflows run it.
#
#   --release  the release copy (default ../qixi-release next to this repo). Built here with scripts/build-release.sh
#              --commit from --ref (default HEAD: committed files only), unless --no-release (use it as it is).
#              From a worktree under .claude/worktrees the default would land among the worktrees: give --release.
#   --out      where the results go (default dist/setup in this repo, ignored by git). Holds:
#                Qixi-Setup-<version>-linux-x64.AppImage   the one download: Setup, carrying Qixi
#                  (Windows: Qixi-Setup-<version>-windows-x64.exe, a portable .exe;
#                   macOS:   Qixi-Setup-<version>-macos-<arch>.zip, holding "Qixi Setup.app", ad-hoc signed, made by ditto)
#                qixi-<linux|win32|darwin>-unpacked/      the Qixi app on its own (electron-builder's `dir` output)
#                work/                                    staging (kept for looking into; rebuilt every run)
#   --ngspice  the vendor/ngspice folder (default: this checkout's, else the main checkout's). Its linux-x64 copy
#              ships in the app's resources (Q0048). A copy holding NOT-FOR-SHIPPING is refused.
#   --without-kicad-libraries  leave KiCad's symbols and footprints out. By default (batch 43 a1, D0523) every system's Setup
#              carries KiCad's own libraries, unchanged, in resources/kicad: the version pinned in scripts/kicad-libraries.json,
#              fetched and checked by scripts/fetch-kicad-libraries.mjs (22.8 MB from KiCad's GitLab the first time, then from
#              ~/.cache/zhinu/kicad-libraries). A KiCad on the person's computer still comes first.
#   --version  the version (default: the first heading of RELEASE-NOTES.md in the release copy, e.g. 0.2.0-beta.1).
#   --without-native-engine  (Linux) leave Niulang's native engine worker out: the installed Niulang then uses only the
#              WebAssembly engine. By default (batch 41 o5; o3 made it, opt-in) a Linux Setup carries it in
#              resources/occt-native: the worker and every library it loads, from the release copy's
#              packages/niulang-engine/native/package.sh (QIXI_OCCT=source: OCCT 8.0.1 built from source without FreeImage
#              by build-occt.sh, ~/.cache/zhinu/occt-native, plus conda-forge's libstdc++ / libgcc_s; RUNPATH $ORIGIN;
#              MANIFEST.txt). The installed server finds it (nativeWorkerPath) and uses it (NIULANG_ENGINE=auto, the
#              default). Licences: OCCT LGPL-2.1 as a separate library, the C++ runtime under the GCC runtime exception
#              (Ben, 2026-12-22: "Yes, add it"; PLAN §9). A machine without the OCCT build makes it first (~2.5 h, a
#              45 MB source download). Windows and macOS: WebAssembly only (no native build yet).
#   --with-native-engine  the default on Linux (kept so older command lines work); an error elsewhere.
#
# Steps:
#   1. the release copy (build-release.sh), then `pnpm install --offline` there (else `pnpm install`) and Zhinü's web build;
#   2. the Qixi tree: the release copy's tracked files plus both apps' web builds (Zhinü, Niulang at /niulang/: Q0051), with production dependencies only
#      (`pnpm install --prod`); pnpm's links stay links (relative), so the TypeScript Node runs directly stays outside
#      node_modules (Node won't strip types there). Short paths for Windows (Q0049 point 12, batch 40 q5): pnpm's store
#      in `.p` (not node_modules/.pnpm) with names of at most 50 characters, and the files Qixi never loads pruned
#      (apps/setup/src/shipped-main.ts prune: declarations, source maps, TypeScript sources, unused examples/); then the
#      pre-built programs in it (apps/qixi/dist/node: the server, CLI, MCP bridge and desktop main, Q0053);
#   3. the Qixi app: electron-builder `dir` (Electron 45.1.0 from the local install, no download) around a one-line
#      entry, then the tree in resources/app/qixi, ngspice in resources/ngspice, the licence texts in resources/licenses;
#   4. the payload: qixi-payload.json + that app (what Setup's core reads, apps/setup/src/core/install.ts) + app-files.txt,
#      every file of the app, which Setup checks the install against (payload format 3). On Windows the tree's folder
#      links are taken out and listed in app-links.json (core/links.ts): Windows archives can't keep links, and Setup
#      puts them back as junctions;
#   5. Setup: `pnpm deploy --prod` of @qixi/setup, electron-builder `dir`, the payload in resources/qp (short, for
#      Windows), then electron-builder --prepackaged makes the AppImage (it fetches its AppImage tools once, into its
#      cache). Before that every shipped file's full Windows path is measured (Setup unpacked in %TEMP%, Setup's
#      staging folder, the installed app; a 20-character user name): one over 250 characters stops the build.
# Nothing outside --out and the release copy is written; nothing is pushed or published.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
rel="" no_release=0 ref=HEAD out="$here/dist/setup" ngspice="" version="" platform="" with_native="" with_kicad=1
while [ $# -gt 0 ]; do
  case "$1" in
    --release) rel=$2; shift 2 ;;
    --no-release) no_release=1; shift ;;
    --ref) ref=$2; shift 2 ;;
    --out) out=$2; shift 2 ;;
    --ngspice) ngspice=$2; shift 2 ;;
    --version) version=$2; shift 2 ;;
    --platform) platform=$2; shift 2 ;;
    --with-native-engine) with_native=1; shift ;;
    --without-kicad-libraries) with_kicad=0; shift ;;
    --without-native-engine) with_native=0; shift ;;
    *) echo "build-setup: unknown argument $1" >&2; exit 2 ;;
  esac
done
export NVM_DIR="$HOME/.nvm"
# shellcheck disable=SC1091
# nvm only when the Node on PATH isn't 24 already (GitHub's runners have nvm without 24, and setup-node's 24 on PATH)
case "$(node --version 2>/dev/null)" in
  v24.*) ;;
  *) [ -s "$NVM_DIR/nvm.sh" ] && { . "$NVM_DIR/nvm.sh" >/dev/null; nvm use 24 >/dev/null; } ;;
esac
# This machine's system, in Node's names (ngspice's vendor/ folders use the same).
case "$(uname -s)" in Linux) host_os=linux ;; Darwin) host_os=darwin ;; MINGW*|MSYS*|CYGWIN*) host_os=win32 ;; *) host_os=unknown ;; esac
case "$(uname -m)" in x86_64|amd64) host_arch=x64 ;; arm64|aarch64) host_arch=arm64 ;; *) host_arch=unknown ;; esac
[ -n "$platform" ] || platform="$host_os-$host_arch"
case "$platform" in linux-x64|win32-x64|darwin-arm64|darwin-x64) ;; *) echo "build-setup: no Setup for $platform (linux-x64, win32-x64, darwin-arm64, darwin-x64)" >&2; exit 2 ;; esac
[ "$platform" = "$host_os-$host_arch" ] || { echo "build-setup: $platform is built on a $platform machine (this one is $host_os-$host_arch)" >&2; exit 1; }
os=${platform%-*} arch=${platform#*-}
[ "$with_native" != 1 ] || [ "$os" = linux ] || { echo "build-setup: --with-native-engine is Linux only so far (batch 41 o3)" >&2; exit 2; }
# Linux carries the native engine unless --without-native-engine (batch 41 o5); elsewhere there is none yet.
[ -n "$with_native" ] || { if [ "$os" = linux ]; then with_native=1; else with_native=0; fi; }
# --version goes into file names under --out and into the payload: a plain version only, never a path (fixS2). One read
# from RELEASE-NOTES.md is plain already (the same characters, below).
if [ -n "$version" ] && ! [[ "$version" =~ ^[0-9][0-9A-Za-z.+-]*$ ]]; then echo "build-setup: --version must be a plain version (e.g. 0.2.0-beta.1)" >&2; exit 2; fi
case "$os" in
  linux)  eb_os=--linux; spice_prog=bin/ngspice;          electron_bin=electron;                            label=linux-$arch ;;
  win32)  eb_os=--win;   spice_prog=bin/ngspice_con.exe;  electron_bin=electron.exe;                        label=windows-$arch
          export MSYS=winsymlinks:nativestrict ;;  # cp -a keeps links as links (pnpm's junctions), never copies
  darwin) eb_os=--mac;   spice_prog=bin/ngspice;          electron_bin=Electron.app/Contents/MacOS/Electron; label=macos-$arch ;;
esac
# A path written inside a JavaScript string (Git Bash converts only whole arguments to Windows paths).
jspath() { if [ "$os" = win32 ]; then cygpath -m "$1"; else printf '%s' "$1"; fi; }

if [ -z "$rel" ]; then
  case "$here" in */.claude/worktrees/*) echo "build-setup: in a worktree, ../qixi-release would land among the worktrees: pass --release <dir>" >&2; exit 2 ;; esac
  rel="$here/../qixi-release"
fi
rel=$(realpath -m "$rel"); out=$(realpath -m "$out")
case "$out" in /|"$HOME"|"$here") echo "build-setup: refusing --out $out" >&2; exit 2 ;; esac

# ngspice: this checkout's vendor/, else the main checkout's (worktrees have no vendor/: it's ignored by git)
if [ -z "$ngspice" ]; then
  ngspice="$here/vendor/ngspice"
  if [ ! -d "$ngspice" ]; then
    main=$(cd "$(git -C "$here" rev-parse --git-common-dir)/.." && pwd)
    ngspice="$main/vendor/ngspice"
  fi
fi
spice="$ngspice/$platform"
[ -f "$spice/$spice_prog" ] || { echo "build-setup: no ngspice in $spice ($spice_prog; scripts/stage-ngspice.sh)" >&2; exit 1; }
# Q0048: a copy marked NOT-FOR-SHIPPING (e.g. the official Windows build that needs libomp140) never ships.
if [ -e "$spice/NOT-FOR-SHIPPING" ]; then echo "build-setup: $spice is marked NOT-FOR-SHIPPING: $(cat "$spice/NOT-FOR-SHIPPING")" >&2; exit 1; fi
[ -f "$spice/COPYING" ] || { echo "build-setup: $spice has no COPYING (ngspice's licence must ship with it)" >&2; exit 1; }

# 1. the release copy
if [ "$no_release" = 0 ]; then
  "$here/scripts/build-release.sh" --out "$rel" --ref "$ref" --commit "Release copy at $(git -C "$here" rev-parse --short "$ref") (for Setup)"
fi
[ -f "$rel/pnpm-lock.yaml" ] || { echo "build-setup: $rel isn't a release copy" >&2; exit 1; }
if [ -z "$version" ]; then
  version=$(sed -n 's/^## \([0-9][0-9A-Za-z.+-]*\).*/\1/p' "$rel/RELEASE-NOTES.md" | head -1)
  [ -n "$version" ] || { echo "build-setup: no version in $rel/RELEASE-NOTES.md: pass --version" >&2; exit 1; }
fi
echo "build-setup: Qixi $version from $rel"
# Both apps' pages (Q0051): the installed Qixi is the Qixi server, Zhinü at / and Niulang at /niulang/.
(cd "$rel" && { pnpm install --frozen-lockfile --offline || pnpm install --frozen-lockfile; } && pnpm --filter @zhinu/web build && pnpm --filter @niulang/app build)
[ -f "$rel/apps/zhinu/web/dist/index.html" ] || { echo "build-setup: Zhinü's web build is missing" >&2; exit 1; }
[ -f "$rel/apps/niulang/dist/index.html" ] || { echo "build-setup: Niulang's web build is missing" >&2; exit 1; }
grep -q 'src="/niulang/' "$rel/apps/niulang/dist/index.html" || { echo "build-setup: Niulang's pages weren't built for /niulang/" >&2; exit 1; }
builder="$rel/apps/setup/node_modules/.bin/electron-builder"
electron_dist="$rel/apps/setup/node_modules/electron/dist"
# Electron's runtime: its install script unpacks it from Electron's download cache; pnpm may skip it on a reused install.
[ -x "$electron_dist/$electron_bin" ] || (cd "$rel/apps/setup/node_modules/electron" && node install.js)
electron_version=$(node -p 'require(process.argv[1]).version' "$rel/apps/setup/node_modules/electron/package.json")
[ -x "$builder" ] && [ -x "$electron_dist/$electron_bin" ] || { echo "build-setup: electron-builder or Electron missing in $rel/apps/setup" >&2; exit 1; }

work="$out/work"
rm -rf -- "$work" "$out/qixi-$os-unpacked"
mkdir -p "$work" "$out"

# 2. the Qixi tree: tracked files + the web build, production dependencies only
tree="$work/qixi-tree"
mkdir -p "$tree"
git -C "$rel" ls-files -z | (cd "$rel" && xargs -0 cp --parents -a -t "$tree")
cp -a "$rel/apps/zhinu/web/dist" "$tree/apps/zhinu/web/dist"
cp -a "$rel/apps/niulang/dist" "$tree/apps/niulang/dist"
# Offline first (this machine's store has everything); a fresh CI runner's cache lacks some metadata, so then online.
# The store in `.p` with short names (Q0049 point 12): on Windows a file deeper than 259 characters is lost on the way
# (the first Windows Release run lost one of @anthropic-ai/sdk's, 280 characters deep, batch 40 q5). Node finds the
# packages the same way (each package's dependencies sit beside it in `.p/<name>/node_modules`).
store_opts=(--config.virtual-store-dir=.p --config.virtual-store-dir-max-length=50)
(cd "$tree" && { CI=1 pnpm install --prod --frozen-lockfile --offline "${store_opts[@]}" || CI=1 pnpm install --prod --frozen-lockfile "${store_opts[@]}"; })
[ -d "$tree/.p" ] && [ ! -e "$tree/node_modules/.pnpm" ] || { echo "build-setup: pnpm didn't put its store in .p" >&2; exit 1; }
# Files Qixi never loads, out of the store (before the links are listed: no folder a link points at is touched). It
# stops if anything shipped imports a file it would drop.
node "$rel/apps/setup/src/shipped-main.ts" prune "$(jspath "$tree")"
# Pre-built JavaScript for the server, the CLI, the MCP bridge and the desktop main (Q0053, batch 41 s1), built in the
# tree itself (its packages are where the bundle imports them from) after the prune, with the release copy's rolldown.
# --release: the installed Qixi trusts it as it is (nobody edits that tree), so no source check at each start.
node "$rel/apps/qixi/src/build-node.ts" --root "$(jspath "$tree")" --release --quiet
[ -f "$tree/apps/qixi/dist/node/server.mjs" ] && [ -f "$tree/apps/qixi/dist/node/desktop.mjs" ] && [ -f "$tree/apps/qixi/dist/node/mcp.mjs" ] || { echo "build-setup: the pre-built programs (apps/qixi/dist/node) are missing" >&2; exit 1; }
# Qixi's own MCP bridge ships in the tree (batch 40 c2): it runs on Qixi's Electron as Node, so testers need no Node.
[ -f "$tree/packages/mcp/src/main.ts" ] && [ -d "$tree/packages/mcp/node_modules/@modelcontextprotocol/sdk" ] || { echo "build-setup: the MCP bridge (packages/mcp) or its dependencies aren't in the Qixi tree" >&2; exit 1; }
# Links stay inside the tree they ship in (fixS): an absolute one would break once moved, and a relative one climbing
# out of the tree would point into the installing person's own folders. Windows: links don't ship as links (n5): the
# Qixi tree's become a list (below), Setup's are copied by electron-builder's archive.
check_links() { # check_links <dir> <what>
  local bad
  [ "$os" = win32 ] && return 0
  bad=$(find "$1" -type l -lname '/*' -print -quit)
  [ -z "$bad" ] || { echo "build-setup: an absolute link in $2 ($bad -> $(readlink "$bad")) would break once moved" >&2; exit 1; }
  bad=$(find "$1" -type l -print0 | xargs -0 -r realpath -m -- | awk -v d="$1" '$0 != d && index($0, d "/") != 1' | head -1 || true)
  [ -z "$bad" ] || { echo "build-setup: a link in $2 points out of it (to $bad)" >&2; exit 1; }
}
if [ "$os" = win32 ]; then
  # Windows: pnpm's links (junctions) out of the tree into a list Setup restores (payload format 2, core/links.ts);
  # links-main.ts stops on a link out of the tree, as check_links does elsewhere.
  node "$rel/apps/setup/src/links-main.ts" collect "$tree" "$work/app-links.json" --prefix resources/app/qixi
else
  check_links "$tree" "the Qixi tree"
fi

# electron-builder around a one-line entry: its node_modules handling never sees the tree (pnpm links kept as they are)
stub() { # stub <dir> <name> <productName> <entry>
  mkdir -p "$1"
  # license (Q0056): the app's package metadata (electron-builder reads it for the Linux packages).
  node -e 'const [d,n,p,v,e]=process.argv.slice(1); require("fs").writeFileSync(d+"/package.json", JSON.stringify({name:n, productName:p, version:v, private:true, type:"module", main:"main.mjs", description:p, author:"Qixi", license:"AGPL-3.0-or-later"}, null, 2))' "$1" "$2" "$3" "$version" "$4"
  # The app is loaded with import() so a load error (a missing module, a type-stripping error) is printed, and ends a
  # smoke run, instead of only Electron's modal error box: the first Windows Release runs hung there with no output
  # at all (batch 40 g2). For a person the error is thrown on, so they still get Electron's box.
  printf '%s\n' \
    "// Entry written by scripts/build-setup.sh: the app is in ${4%%/*}/." \
    'import { appendFileSync } from "node:fs";' \
    'try {' \
    "  await import(\"./$4\");" \
    '} catch (e) {' \
    '  const m = "Qixi could not load: " + (e && e.stack || e);' \
    '  try { process.stderr.write(m + "\n"); } catch {}' \
    '  try { if (process.env.ZHINU_SMOKE_LOG) appendFileSync(process.env.ZHINU_SMOKE_LOG, "ZHINU_SMOKE_STEP load-failed\n" + m + "\n"); } catch {}' \
    '  if (process.env.ZHINU_SMOKE) process.exit(1);' \
    '  throw e;' \
    '}' > "$1/main.mjs"
  mkdir -p "$1/$(dirname "$4")"; : > "$1/$4"
}
config() { # config <file> <appId> <productName> <executable> <appDir> <outDir> <target> <artifactName or "">
  node -e '
    const [f, appId, productName, executableName, app, output, target, artifactName, electronDist, electronVersion, os] = process.argv.slice(1);
    // macOS: no executableName. electron-builder names the bundle after it when set (app-builder-lib appInfo.js
    // productFilename, electronMac.js `${productFilename}.app`), so "Qixi Setup" became qixi-setup.app and the
    // first macOS Release run (batch 40 g2) found no "Qixi Setup.app"; Qixi.app only matched qixi.app because
    // macOS ignores case. The bundles are named by productName; the program inside is read from Info.plist.
    // copyright (Q0056): shown with the licence in the Windows .exe (Properties, Details) and in macOS Get Info.
    const copyright = "Copyright (C) 2026 Ben. Free software under the GNU AGPL, version 3 or later (LICENSE).";
    const c = { appId, productName, copyright, ...(os === "darwin" ? {} : { executableName }), electronVersion, electronDist, asar: false, npmRebuild: false, nodeGypRebuild: false,
      buildDependenciesFromSource: false, publish: null, compression: "normal", directories: { app, output },
      ...(os === "linux" ? { linux: { target: [target], category: "Development", executableName, ...(artifactName ? { artifactName } : {}) } } : {}),
      // Windows: unsigned (no certificate); the portable target is one .exe that unpacks itself and runs.
      ...(os === "win32" ? { win: { target: [target], ...(artifactName ? { artifactName } : {}) }, portable: { ...(artifactName ? { artifactName } : {}), ...(process.env.QIXI_UNPACK ? { unpackDirName: process.env.QIXI_UNPACK } : {}) } } : {}),
      // macOS: unsigned by electron-builder (identity null); this script signs ad hoc with codesign afterwards.
      ...(os === "darwin" ? { mac: { target: [target], identity: null, hardenedRuntime: false, category: "public.app-category.developer-tools" } } : {}) };
    // The Qixi icon (batch 40 c3): a folder of <n>x<n>.png for Linux, icon.ico for Windows, icon.icns for macOS.
    const ic = process.env.QIXI_ICONS;
    if (ic) { if (c.linux) c.linux.icon = ic; if (c.win) c.win.icon = `${ic}/icon.ico`; if (c.mac) c.mac.icon = `${ic}/icon.icns`; }
    require("fs").writeFileSync(f, JSON.stringify(c, null, 2));
  ' "$@" "$electron_dist" "$electron_version" "$os"
}

# The folder electron-builder's `dir` target made, and its resources folder.
unpacked() { # unpacked <out dir> <productName>
  case "$os" in
    linux) echo "$1/linux-unpacked" ;;
    win32) echo "$1/win-unpacked" ;;
    darwin) # mac-arm64/ or mac/; if the bundle isn't there, say what is (batch 40 g2)
      local d; d=$(ls -d "$1"/mac*/"$2.app" 2>/dev/null | head -1)
      if [ -z "$d" ]; then
        echo "build-setup: no $2.app in $1/mac*; found:" >&2; ls -la "$1"/mac* >&2 || true
      fi
      echo "$d" ;;
  esac
}
resources() { if [ "$os" = darwin ]; then echo "$1/Contents/Resources"; else echo "$1/resources"; fi; }
# macOS: electron-builder doesn't sign (identity null); an ad-hoc signature over the finished bundle keeps it whole for
# Apple Silicon, which runs no unsigned code. Not a Developer ID: the first open still needs right-click → Open.
adhoc_sign() {
  [ "$os" = darwin ] || return 0
  # Mach-O files among the resources (ngspice, its code models, native Node modules) first: --deep only reaches
  # nested code in the bundle's standard places.
  # A nested .app (Qixi.app inside Setup's payload) is skipped: it was signed whole before it was copied in, and
  # re-signing its files one by one breaks its seal ("a sealed resource is missing or invalid" in Electron
  # Framework.framework, the installed Qixi.app on the first macOS Release runs, batch 40 g2).
  find "$1/Contents/Resources" -name '*.app' -prune -o -type f \( -perm -u+x -o -name '*.node' -o -name '*.dylib' -o -name '*.cm' -o -name '*.so' \) -print0 |
    while IFS= read -r -d '' f; do if file -b "$f" | grep -q Mach-O; then codesign --force --sign - "$f"; fi; done
  codesign --force --deep --sign - "$1"
}
# The program inside the app folder, as the payload names it.
program() { # program <app> <executableName>
  case "$os" in
    linux) echo "$2" ;;
    win32) echo "$2.exe" ;;
    darwin) echo "Contents/MacOS/$(plutil -extract CFBundleExecutable raw -o - "$1/Contents/Info.plist")" ;;
  esac
}

# The Qixi icon (batch 40 c3): PNGs, icon.ico and icon.icns made from Zhinü's icon.svg by the Electron this build uses
# (scripts/make-icons.mjs; no new tool), for the Qixi app, Setup and the Linux menu entry. Without them (no font with
# the icon's 织, exit 3; any other failure) both keep Electron's icon: a warning, not a stop.
icons=""
icon_flags=()   # Linux: no setuid sandbox helper in node_modules; no display (CI) → Chromium's headless platform
if [ "$os" = linux ]; then icon_flags=(--no-sandbox); [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] || icon_flags+=(--ozone-platform=headless); fi
if [ -f "$tree/apps/zhinu/web/public/icon.svg" ] &&
  env -u ELECTRON_RUN_AS_NODE "$electron_dist/$electron_bin" ${icon_flags[@]+"${icon_flags[@]}"} "$here/scripts/make-icons.mjs" "$tree/apps/zhinu/web/public/icon.svg" "$work/icons"; then
  icons=$(jspath "$work/icons")
else
  echo "build-setup: warning: no Qixi icon made (above): the apps keep Electron's icon" >&2
fi
export QIXI_ICONS="$icons"   # read by config()
# Windows: the folder the portable .exe unpacks Setup into, under %TEMP% (electron-builder's portable.unpackDirName,
# templates/nsis/portable.nsi). Its default is a 27-character id per build; a 6-character one per build (q + 5 random
# letters and digits) keeps Setup's files 21 characters shallower (batch 40 q5). Like the default, one name per build.
unpack="q$(node -e 'const c="abcdefghijkmnpqrstuvwxyz23456789"; console.log(Array.from(require("crypto").randomBytes(5), (b) => c[b % c.length]).join(""))')"
export QIXI_UNPACK="$unpack"   # read by config()

# 3. the Qixi app
stub "$work/qixi-stub" qixi Qixi "qixi/apps/zhinu/desktop/main.mjs"
config "$work/qixi.json" org.qixi.app Qixi qixi "$work/qixi-stub" "$work/qixi-out" dir ""
"$builder" "$eb_os" dir "--$arch" --config "$work/qixi.json" --projectDir "$work/qixi-stub"
app=$(unpacked "$work/qixi-out" Qixi); res=$(resources "$app")
rm -rf -- "$res/app/qixi" "$res/default_app.asar"   # default_app.asar: Electron's own sample app, not ours
cp -a "$tree" "$res/app/qixi"
cp -a "$spice" "$res/ngspice"
if [ "$with_native" = 1 ]; then
  # Linux by default (above): the native engine worker and its libraries, checked by package.sh (ldd from the folder
  # alone, relative RUNPATHs, an `info` answered under env -i). It's in the app before app-files.txt is made, so the
  # payload's file list and the path-length check below cover it.
  echo "build-setup: carrying Niulang's native engine worker (OCCT built from source; --without-native-engine leaves it out)" >&2
  QIXI_OCCT=source "$rel/packages/niulang-engine/native/package.sh" "$res/occt-native" >/dev/null
fi
if [ "$with_kicad" = 1 ]; then
  # KiCad's symbols and footprints (D0523), hash-checked, each folder with KiCad's own LICENSE.md. Before app-files.txt too.
  node "$here/scripts/fetch-kicad-libraries.mjs" --out "$(jspath "$res/kicad")" || { echo "build-setup: no KiCad libraries (above); --without-kicad-libraries leaves them out" >&2; exit 1; }
  [ -f "$res/kicad/symbols/LICENSE.md" ] && [ -f "$res/kicad/footprints/LICENSE.md" ] || { echo "build-setup: KiCad's licence isn't beside its libraries" >&2; exit 1; }
fi
# Qixi's own licence (Q0056) beside the app, where a person looks first (the tree has them too, in app/qixi).
[ -f "$rel/LICENSE" ] && [ -f "$rel/NOTICE.md" ] || { echo "build-setup: no LICENSE or NOTICE.md in $rel (Q0056)" >&2; exit 1; }
cp "$rel/LICENSE" "$rel/NOTICE.md" "$res/"
if [ -f "$rel/licenses/index.json" ]; then cp -a "$rel/licenses" "$res/licenses"; else echo "build-setup: warning: no licenses/ in the release copy (batch 39 n3 not in yet): the app ships without it" >&2; fi
find "$res" -name NOT-FOR-SHIPPING | grep -q . && { echo "build-setup: a NOT-FOR-SHIPPING file is inside the app" >&2; exit 1; }
exe=$(program "$app" qixi)
[ -f "$app/$exe" ] || { echo "build-setup: the Qixi app has no $exe" >&2; exit 1; }
adhoc_sign "$app"
keep_copy() { # keep_copy <app> <dest>: macOS keeps the .app inside the folder (a bundle needs its name)
  if [ "$os" = darwin ]; then mkdir -p "$2" && cp -a "$1" "$2/"; else cp -a "$1" "$2"; fi
}
keep_copy "$app" "$out/qixi-$os-unpacked"

# 4. the payload Setup carries
payload="$work/qp"
mkdir -p "$payload"
app_name=app; [ "$os" = darwin ] && app_name=Qixi.app
cp -a "$app" "$payload/$app_name"
links=""
if [ -f "$work/app-links.json" ]; then cp "$work/app-links.json" "$payload/app-links.json"; links=app-links.json; fi
kb=$(sed -n 's/^export const KB_SCHEMA_VERSION = \([0-9]*\);.*/\1/p' "$rel/packages/kb/src/types.ts")
icon=""
if [ "$os" = linux ]; then icon="resources/app/qixi/apps/zhinu/web/dist/icon.svg"; [ -f "$payload/app/$icon" ] || icon=""; fi
# The menu entry's icon as a PNG when one was made (batch 40 c3): no SVG text for the desktop to render with its fonts.
if [ "$os" = linux ] && [ -n "$icons" ]; then mkdir -p "$payload/app/resources/icons" && cp "$work/icons/"*.png "$payload/app/resources/icons/" && icon="resources/icons/512x512.png"; fi
# Every file of the app (payload format 3; after everything above is in the app): Setup checks the payload and the installed copy against it (batch 40 q5).
node "$rel/apps/setup/src/shipped-main.ts" list "$(jspath "$payload/$app_name")" "$(jspath "$payload/app-files.txt")"
# Qixi's own MCP bridge (batch 40 c2, Q0049 point 11): the installed program run as Node on the bridge's main.ts. Setup
# fills in {exe} (the program's full path) and {app} (the app folder) when it installs.
case "$os" in darwin) bridge_main="{app}/Contents/Resources/app/qixi/packages/mcp/src/main.ts" ;; *) bridge_main="{app}/resources/app/qixi/packages/mcp/src/main.ts" ;; esac
node -e '
  const [f, version, kb, icon, platform, arch, app, executable, links, bridge] = process.argv.slice(1);
  // Format 3: the file list (every system); the folder links come as a list on Windows only.
  const mcp = { command: "{exe}", args: [bridge], env: { ELECTRON_RUN_AS_NODE: "1" } };
  const m = { payloadSchemaVersion: 3, product: "Qixi", version, ...(kb ? { kbSchemaVersion: Number(kb) } : {}), platform, arch, app, executable, ...(icon ? { icon } : {}), ...(links ? { links } : {}), files: "app-files.txt", mcp };
  require("fs").writeFileSync(f, JSON.stringify(m, null, 2) + "\n");
' "$payload/qixi-payload.json" "$version" "$kb" "$icon" "$os" "$arch" "$app_name" "$exe" "$links" "$bridge_main"

# 5. Setup, carrying the payload: an AppImage (Linux), a portable .exe (Windows), a zipped .app (macOS)
# Offline first; on a fresh CI runner `deploy` needs metadata the cache lacks (batch 40 g1: cors), so then online
# into an emptied folder.
# Hoisted (flat, no links): Setup's own tree must hold no links, since the Windows portable .exe's 7-Zip can't read them
# ("Access is denied", batch 40 g1 Windows shakedown); .bin holds the only link left and Setup runs no bins.
(cd "$rel" && { CI=1 pnpm --filter @qixi/setup deploy --prod --legacy --offline --config.node-linker=hoisted "$work/setup-tree" \
  || { rm -rf -- "$work/setup-tree"; CI=1 pnpm --filter @qixi/setup deploy --prod --legacy --config.node-linker=hoisted "$work/setup-tree"; }; })
rm -rf -- "$work/setup-tree/node_modules/.bin"
if [ -n "$(find "$work/setup-tree" -type l -print -quit)" ]; then
  echo "build-setup: Setup's tree still holds links:" >&2; find "$work/setup-tree" -type l | head -5 >&2; exit 1
fi
# Online, the legacy deploy resolves again: every package it put in must still be a version the lockfile names (rf).
node "$here/scripts/check-deployed-lock.mjs" "$work/setup-tree" "$rel/pnpm-lock.yaml" || { echo "build-setup: Setup's deployed packages differ from pnpm-lock.yaml (above)" >&2; exit 1; }
check_links "$work/setup-tree" "Setup's tree"
stub "$work/setup-stub" qixi-setup "Qixi Setup" "setup/main.mjs"
config "$work/setup-dir.json" org.qixi.setup "Qixi Setup" qixi-setup "$work/setup-stub" "$work/setup-out" dir ""
"$builder" "$eb_os" dir "--$arch" --config "$work/setup-dir.json" --projectDir "$work/setup-stub"
setup=$(unpacked "$work/setup-out" "Qixi Setup"); sres=$(resources "$setup")
rm -rf -- "$sres/app/setup" "$sres/default_app.asar"
cp -a "$work/setup-tree" "$sres/app/setup"
cp -a "$payload" "$sres/qp"   # apps/setup/src/context.ts reads qp/ (or an older build's qixi-payload/)
[ -d "$res/licenses" ] && cp -a "$res/licenses" "$sres/licenses"
cp "$rel/LICENSE" "$rel/NOTICE.md" "$sres/"   # Setup carries Qixi's licence too (Q0056): the Windows portable .exe has no licence page
# What goes in: no NOT-FOR-SHIPPING file, no Electron sample app (checked on the folder for every system; the AppImage
# is listed again below).
bad=$(find "$setup" \( -name NOT-FOR-SHIPPING -o -name default_app.asar \) -print -quit)
[ -z "$bad" ] || { echo "build-setup: Setup holds something it mustn't: $bad" >&2; exit 1; }
# Every shipped file's full Windows path, for a 20-character user name (Q0049 point 12, batch 40 q5): Setup's files as
# the portable .exe unpacks them into %TEMP%\<unpack name>, then the app in Setup's staging folder and installed. Over
# 250 characters (Windows' MAX_PATH is 260 with its NUL) stops the build. Measured on every system (the trees are the
# same; on macOS the bundles are laid out otherwise, so the trees are measured where Windows would put them).
if [ "$os" = darwin ]; then
  path_stages=(--stage "portable|$work/setup-tree|resources/app/setup" --stage "portable|$tree|resources/qp/app/resources/app/qixi"
    --stage "staging|$tree|resources/app/qixi" --stage "installed|$tree|resources/app/qixi")
else
  path_stages=(--stage "portable|$(jspath "$setup")" --stage "staging|$(jspath "$payload/app")" --stage "installed|$(jspath "$payload/app")")
fi
node "$rel/apps/setup/src/shipped-main.ts" paths --limit 250 --user 20 --unpack "$unpack" "${path_stages[@]}" \
  || { echo "build-setup: a shipped file's path is too long for Windows (above)" >&2; exit 1; }
rm -rf -- "$out/setup-$os-unpacked"
case "$os" in
  linux)
    # electron-builder's AppImage tools (the FUSE2 set, appimage-12.0.1) copy lib/x64 into the AppImage's usr/lib:
    # libappindicator, libindicator, libgconf, libnotify, libXss, libXtst, for old desktops. Electron 45 doesn't need them,
    # and libindicator's and libgconf's licences couldn't be checked against PLAN §9 (GPL is never shipped), so Setup goes
    # without them: the same tools (fetched once, checksum checked by electron-builder) with lib/ emptied, given through
    # electron-builder's own APPIMAGE_TOOLS_PATH.
    tools_src=$(node -e '
      const { dirname } = require("path");
      const lib = require(require.resolve("app-builder-lib/out/toolsets/linux.js", { paths: [require("fs").realpathSync(process.argv[1])] }));
      lib.getAppImageTools("0.0.0", 1).then((t) => console.log(dirname(t.runtime)), (e) => { console.error(e.message); process.exit(1); });
    ' "$rel/apps/setup/node_modules/electron-builder" | tail -n 1)
    # (only the last line: on a machine without the tools cached, electron-builder first prints its "downloaded" lines
    # on stdout; batch 40 g2)
    [ -d "$tools_src" ] || { echo "build-setup: electron-builder's AppImage tools not found (got: $tools_src)" >&2; exit 1; }
    rm -rf -- "$work/appimage-tools"
    cp -a "$tools_src" "$work/appimage-tools"
    find "$work/appimage-tools/lib" -mindepth 2 -delete
    [ -z "$(find "$work/appimage-tools/lib" -mindepth 1 ! -type d -print -quit)" ] || { echo "build-setup: electron-builder's AppImage libraries are still in $work/appimage-tools/lib" >&2; exit 1; }
    artifact="Qixi-Setup-$version-$label.AppImage"
    config "$work/setup-appimage.json" org.qixi.setup "Qixi Setup" qixi-setup "$work/setup-stub" "$work/setup-appimage" AppImage "$artifact"
    APPIMAGE_TOOLS_PATH="$work/appimage-tools" "$builder" --linux AppImage --x64 --config "$work/setup-appimage.json" --projectDir "$work/setup-stub" --prepackaged "$setup"
    mv -f "$work/setup-appimage/$artifact" "$out/$artifact"
    # What went in: no NOT-FOR-SHIPPING file, no libraries of electron-builder's, no Electron sample app. An AppImage that
    # can't be listed isn't handed out unchecked (fixS: this used to be only a warning).
    command -v unsquashfs >/dev/null || { echo "build-setup: unsquashfs is needed to check what went into the AppImage (squashfs-tools); $out/$artifact is left unchecked" >&2; mv -f "$out/$artifact" "$out/$artifact.unchecked"; exit 1; }
    listing=$("$out/$artifact" --appimage-offset >/dev/null 2>&1 && unsquashfs -l -o "$("$out/$artifact" --appimage-offset)" "$out/$artifact" 2>/dev/null || true)
    [ -n "$listing" ] || { echo "build-setup: couldn't list $out/$artifact: its contents weren't checked" >&2; mv -f "$out/$artifact" "$out/$artifact.unchecked"; exit 1; }
    if echo "$listing" | grep -qE 'NOT-FOR-SHIPPING|/usr/lib/lib|default_app\.asar'; then
      echo "build-setup: the AppImage holds something it mustn't:" >&2; echo "$listing" | grep -E 'NOT-FOR-SHIPPING|/usr/lib/lib|default_app\.asar' >&2
      mv -f "$out/$artifact" "$out/$artifact.rejected"; exit 1
    fi
    ;;
  win32)
    # The portable target: one .exe that unpacks Setup into a temporary folder and runs it (no installer of its own,
    # the installer plan point 1). Unsigned: SmartScreen asks once ("More info" → "Run anyway"), as INSTALL.md (the release copy) shows.
    artifact="Qixi-Setup-$version-$label.exe"
    config "$work/setup-portable.json" org.qixi.setup "Qixi Setup" qixi-setup "$work/setup-stub" "$work/setup-portable" portable "$artifact"
    "$builder" --win portable --x64 --config "$work/setup-portable.json" --projectDir "$work/setup-stub" --prepackaged "$setup"
    mv -f "$work/setup-portable/$artifact" "$out/$artifact"
    keep_copy "$setup" "$out/setup-$os-unpacked"   # the same Setup unpacked, for the smoke check's --mcp probe
    ;;
  darwin)
    # A zip of the .app made by macOS's own ditto (keeps the bundle's links and signature). Unsigned for Gatekeeper: the
    # first open is right-click → Open, as INSTALL.md (the release copy) shows.
    adhoc_sign "$setup"
    artifact="Qixi-Setup-$version-$label.zip"
    (cd "$(dirname "$setup")" && ditto -c -k --sequesterRsrc --keepParent "$(basename "$setup")" "$out/$artifact")
    keep_copy "$setup" "$out/setup-$os-unpacked"
    ;;
esac
echo "build-setup: $out/$artifact ($(du -h "$out/$artifact" | cut -f1)); Qixi app $(du -sh "$out/qixi-$os-unpacked" | cut -f1) unpacked"
