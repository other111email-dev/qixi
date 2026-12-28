# Third-party notices

Qixi includes or redistributes material made by others. This file lists it, with its licence and where it comes from. Qixi itself is under AGPL-3.0-or-later ([LICENSE](LICENSE), [NOTICE.md](NOTICE.md)).

Items that were marked **UNVERIFIED** were checked by an agent (claude-opus-5-5, 2026-12-16) against the installed packages and official sources; each finding gives its source. These findings are themselves unverified: no person has reviewed them. Items marked **NEEDS A PERSON** are still open and say exactly what has to be decided. **ACTION** marks something an installer or the repository must change before the files ship; **Done** after it says where it was done.

Licence texts that the packages themselves don't carry are in the [`licenses/`](licenses/) folder, which ships with the app (in a packaged app, `<resources>/licenses`). Its list is `licenses/index.json`, with where each text was copied from. About in both apps (Settings → About) says "Qixi uses Open CASCADE Technology (OCCT)" and opens the list, with no network.

Test data in `fixtures/` is listed separately in [fixtures/LICENSES.md](fixtures/LICENSES.md).

## 1. npm packages

These are the runtime (production) dependencies of the workspace packages, from `pnpm -r licenses list --prod` (counted again 2026-12-23 for 0.2.0-beta.2: one more than for 0.2.0-beta.1, `manifold-3d`. At the 0.2.0-beta.1 count: three MIT packages more than at the first count, `has-flag`, `supports-color` and `jiti`, which came with Qixi Setup; batch 41 added no dependency, and the packages not under MIT, ISC or BSD are the same). They are installed by `pnpm install`, and an installer bundles them. 271 packages in total:

| Licence | Packages |
|---|---|
| MIT | 239 |
| ISC | 11 |
| Apache-2.0 | 7 |
| BSD-3-Clause | 4 |
| BSD-2-Clause | 3 |
| MPL-2.0 | 3 |
| LGPL-2.1 (one says LGPL-2.1-only) | 2 |
| EPL-2.0 OR GPL-3.0-or-later | 1 |
| Unlicense | 1 |
| Unlicense OR Apache-2.0 | 1 |

Each package carries its own licence file in `node_modules`. An installer must keep those files.

### Packages not under MIT, ISC or BSD

| Package | Version | Licence | Used for | Notes |
|---|---|---|---|---|
| `replicad-opencascadejs` | 1.2.1 | LGPL-2.1-only | Niulang's solid modelling engine | OpenCascade (OCCT) compiled to WebAssembly, a custom opencascade.js build made for the replicad project. Loaded as a separate `.wasm` library in a worker process, never compiled into Qixi's code. See section 2. |
| `occt-import-js` | 0.0.23 | LGPL-2.1 | Reading STEP files (`@qixi/step`, the 3D board view) | OCCT 7.x in WebAssembly. Its own `.js` and `.wasm`, loaded on the first STEP file. Ships `license.occt-import-js.txt` and `license.occt.txt`. See section 2. |
| `pdfjs-dist` (pdf.js) | 6.5.438 | Apache-2.0 | The PDF tab, reading datasheets' text, rendering PDF pages | Brings its own data: standard fonts (Foxit, BSD-3-Clause; Liberation, OFL-1.1), character maps (Adobe, BSD-3-Clause), OpenJPEG (BSD-2-Clause) and JBIG2 (BSD-3-Clause / Apache-2.0) decoders, qcms (MIT), QuickJS (MIT, not used: scripting is off), an ICC profile (CC0-1.0). |
| `@anthropic-ai/sdk` | 1.3.0 | Apache-2.0 | Optional cloud chat provider | The service it talks to is not open source and is optional. |
| `@opentelemetry/api` | 1.10.0 | Apache-2.0 | Dependency of `@anthropic-ai/sdk` | The API package alone sends nothing; it does work only if an OpenTelemetry SDK is installed, and Qixi installs none. Checked 2026-12-16: `@opentelemetry/api` 1.10.0 is the only `@opentelemetry/*` package in the install (`node_modules/.pnpm`), the SDK only `require`s the API, and no Qixi code mentions OpenTelemetry, so no exporter can be loaded. |
| `@zxing/library` | 0.23.0 | Apache-2.0 | QR and barcode reading where the browser has no BarcodeDetector | |
| `@zxing/text-encoding` | 0.9.0 | Unlicense OR Apache-2.0 | Dependency of `@zxing/library` | Used under Apache-2.0. |
| `manifold-3d` | 3.5.5 | Apache-2.0 | Cutting and joining meshes in Niulang (Niulang 0247) | Manifold compiled to WebAssembly. Only `manifold.js` and `manifold.wasm` are used; what its other tools depend on is not installed. The wasm has Clipper2 (BSL-1.0, https://github.com/AngusJohnson/Clipper2) compiled in; found by its strings. BSL-1.0 is on the allow list since 2026-12-23. The package carries no Clipper2 licence text, so it is given below. |
| `@mujoco/mujoco` | 4.1.0 | Apache-2.0 | The physics of Niulang's Motion (Niulang 0258) | MuJoCo compiled to WebAssembly, unmodified by us, loaded at the first run. Compiled in: Qhull (its own licence; source: http://www.qhull.org and https://github.com/qhull/qhull), tinyxml2 and lodepng (Zlib), libccd (BSD-3-Clause), tinyobjloader and miniz (MIT), MarchingCubeCpp (public domain or MIT) and Emscripten's runtime. The package carries no licence file, so the texts are in `licenses/MuJoCo-third-party.txt`. **NEEDS A PERSON:** Qhull's licence and Zlib are not on the allow list; Ben decides before a release that carries it. |
| `detect-libc` | 2.1.2 | Apache-2.0 | Picks the right prebuilt native binary | |
| `pyodide` | 314.0.8 | MPL-2.0 | Backup Python (CPython in WebAssembly) for computed plot traces when the person has no usable Python | Checked 2026-12-16. What ships is `pyodide.asm.wasm`, `pyodide.asm.mjs`, `pyodide.mjs`/`.js` and `python_stdlib.zip`; none of the 357 packages in `pyodide-lock.json` is in the npm package (numpy and scipy, BSD-3-Clause, are downloaded on the person's click). Compiled into the wasm (found by its strings): CPython 3.14.2 (PSF-2.0), zlib (Zlib), bzip2 (bzip2-1.0.6, BSD-style), xz/liblzma (0BSD / public domain), libffi (MIT), expat (MIT), mpdecimal (BSD-2-Clause), SQLite (public domain), HACL\* (MIT / Apache-2.0), and Emscripten's runtime and libc (MIT / UIUC-NCSA, https://github.com/emscripten-core/emscripten/blob/main/LICENSE) with libc++ (Apache-2.0 WITH LLVM-exception). No GPL part was found (no GNU readline, ncurses or gdbm code). Pyodide's own licence is MPL-2.0 (https://github.com/pyodide/pyodide/blob/main/LICENSE). **ACTION**: the npm package carries **no licence file at all**, so an installer must add: the MPL-2.0 text, CPython's `LICENSE` (PSF-2.0, from https://github.com/python/cpython/blob/v3.14.2/LICENSE, which also covers the libraries above that CPython bundles) and Emscripten's `LICENSE`; and say where Pyodide's source is (https://github.com/pyodide/pyodide, the release that npm 314.0.8 was built from). Pyodide is unmodified, so MPL-2.0 asks only for the licence text and the source location. **Done** (batch 39 n3): `licenses/Pyodide-MPL-2.0.txt` (Pyodide's `LICENSE` at tag 314.0.8), `licenses/CPython-LICENSE.txt` (v3.14.2) and `licenses/Emscripten-LICENSE.txt`; the source location (https://github.com/pyodide/pyodide, tag 314.0.8) is in `licenses/index.json` and the licence list. |
| `lightningcss`, `lightningcss-linux-x64-gnu` | 1.33.0 | MPL-2.0 | CSS processing by Vite | Checked 2026-12-16: it **does ship today**. `lightningcss` is a hard dependency of `vite` 8.3.8 (`pnpm why lightningcss`), and `@qixi/server-app` lists `vite` as a runtime dependency because the Qixi server serves both apps through Vite in middleware mode at run time (`apps/qixi/src/qixi-server.ts`). So an installer that copies the server's production `node_modules` carries lightningcss and its native `.node` binary. MPL-2.0 is on the allow list and the files are unmodified: keep each package's `LICENSE` (both have one) and the source location (https://github.com/parcel-bundler/lightningcss). It would drop out only if installers served prebuilt static pages instead of running Vite. |
| `elkjs` | 0.12.2 (was 0.11.1) | EPL-2.0 OR GPL-3.0-or-later (0.11.1 was EPL-2.0 only) | Block view layout and block placement | Checked 2026-12-16: **0.11.1 is EPL-2.0 only**: its `package.json` says `EPL-2.0`, its `LICENSE.md` is the plain EPL-2.0 text with Exhibit A not filled in, and its files carry `SPDX-License-Identifier: EPL-2.0`. Upstream changed this on 2026-07-07 (commit 277085e, "update license and headers to secondary license gpl3", https://github.com/kieler/elkjs/commit/277085ecc7cf17c1d62bb99b76d5a6a2f0364fff): **0.12.0 and later** (0.12.0, 0.12.1, 0.12.2, 0.13.0 on npm) are `EPL-2.0 OR GPL-3.0-or-later`, which is what PLAN §9 assumed and what the allow list asks for. **ACTION**: upgrade to elkjs 0.12.2 (published 2026-11-25, past the 14-day release-age guard; no dependencies) and re-run the block view tests. Until then the shipped copy is outside the allow list. **Done** 2026-12-16 (live session, the maintainer: "please upgrade elkjs"): `packages/server` and `apps/zhinu/web` use elkjs 0.12.2. EPL-2.0 alone would let an app bundle the unmodified file (keep the licence and say where the source is), but it is incompatible with a GPL licence for Qixi, which is why the allow list asks for the dual licence. |
| `fast-sha256` | 1.3.0 | Unlicense | Dependency of `standardwebhooks` 1.1.1, which `@anthropic-ai/sdk` 1.3.0 brings in for `@zhinu/agent` (`pnpm why fast-sha256`) | Checked 2026-12-16: it ships wherever `@zhinu/agent`'s production `node_modules` ship. Its `LICENSE` is the standard Unlicense text (public-domain dedication plus a fallback all-permissive licence, OSI-approved). It imposes no conditions, so it is compatible with every licence Qixi could choose. **Accepted:** the Unlicense is on the allow list (the maintainer, 2026-12-16: "please add"). |

Packages with licences on the allow list but worth naming: `three` (MIT, 3D views), `uplot` (MIT, plots), `avr8js` (MIT, the ATmega328P emulator for firmware in simulations; added in batch 44, not in the counts above yet), `rp2040js` (MIT, the RP2040 emulator for a Raspberry Pi Pico; batch 48, not in the counts either), esp32sim (MIT, [licenses/esp32sim-MIT.txt](licenses/esp32sim-MIT.txt); not from npm: `packages/server/esp32/qixi-esp32.wasm` is built from it with the patch beside it, batch 53; no crate from crates.io is among its dependencies, but parts of Rust 1.99.0's standard library are in the file: std, alloc and core (MIT OR Apache-2.0, with Unicode's tables, Unicode-3.0), hashbrown 0.17.1 and dlmalloc 0.2.14 (MIT OR Apache-2.0), compiler_builtins with libm (MIT, and Apache-2.0 WITH LLVM-exception), [licenses/Rust-standard-library.txt](licenses/Rust-standard-library.txt)), Espressif's ESP32 boot ROM (Apache-2.0, Copyright (c) 2015-2022 Espressif Systems (Shanghai) Co. Ltd., [licenses/Espressif-Apache-2.0.txt](licenses/Espressif-Apache-2.0.txt), which also covers the few parts esp32sim made from Espressif's sources; the ROM's own [third-party libraries](https://docs.espressif.com/projects/esp-idf/en/latest/esp32/COPYRIGHT.html#rom-source-code-copyrights); `packages/server/esp32/esp32_rev300_rom.elf`, unchanged from [esp-rom-elfs](https://github.com/espressif/esp-rom-elfs) 20260528; batch 53), `react` and `react-dom` (MIT), `katex` (MIT, equations; its 20 fonts in `dist/fonts` (ttf/woff/woff2) are under the **SIL Open Font License 1.1**, as each font's own name table says: "Copyright (c) 2009-2010, Design Science, Inc." and "Copyright (c) 2014-2018 Khan Academy", derived from the MathJax fonts. Checked 2026-12-16 in katex 0.16.47. OFL is on the allow list for fonts. **ACTION**: the npm package has only KaTeX's MIT `LICENSE` and no OFL text, so an installer must add the OFL-1.1 text (https://openfontlicense.org/open-font-license-official-text/) with those two copyright lines. **Done** (batch 39 n3): `licenses/KaTeX-fonts-OFL-1.1.txt`, the OFL-1.1 text with the two copyright lines and the fonts' Reserved Font Names.), `@napi-rs/canvas` (MIT; its prebuilt native binary bundles Skia, BSD-3-Clause), `ws` (MIT), `yaml` (ISC), `zod` (MIT).

### Clipper2 (inside `manifold-3d`)

https://github.com/AngusJohnson/Clipper2, by Angus Johnson. Its licence, as in its repository on 2026-12-23:

```text
Boost Software License - Version 1.0 - August 17th, 2003

Permission is hereby granted, free of charge, to any person or organization
obtaining a copy of the software and accompanying documentation covered by
this license (the "Software") to use, reproduce, display, distribute,
execute, and transmit the Software, and to prepare derivative works of the
Software, and to permit third-parties to whom the Software is furnished to
do so, all subject to the following:

The copyright notices in the Software and this entire statement, including
the above license grant, this restriction and the following disclaimer,
must be included in all copies of the Software, in whole or in part, and
all derivative works of the Software, unless such copies or derivative
works are solely in the form of machine-executable object code generated by
a source language processor.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE, TITLE AND NON-INFRINGEMENT. IN NO EVENT
SHALL THE COPYRIGHT HOLDERS OR ANYONE DISTRIBUTING THE SOFTWARE BE LIABLE
FOR ANY DAMAGES OR OTHER LIABILITY, WHETHER IN CONTRACT, TORT OR OTHERWISE,
ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
DEALINGS IN THE SOFTWARE.
```

### Electron (desktop app only)

The desktop app is built with Electron 45 (MIT). Electron bundles Chromium and many other components, each under its own licence (mostly BSD-style). Electron ships these notices as `LICENSES.chromium.html`. A packaged app must keep that file. Electron's bundled ffmpeg includes codecs that some Linux distributions avoid for patent reasons.

### Qixi Setup and how it is packaged (electron-builder)

Qixi Setup (`apps/setup`) is the same Electron 45 with the MCP SDK and zod, already counted in section 1; it carries the Qixi app inside it. Both are packaged by `scripts/build-setup.sh` with **electron-builder 26.18.0** (MIT, pinned exact; npm's `latest`, published 2026-10-20). Each packaged app keeps Electron's `LICENSE.electron.txt` and `LICENSES.chromium.html`, ngspice's `COPYING` (`resources/ngspice`) and the `licenses/` folder (`resources/licenses`).

**electron-builder is a build tool: none of its packages ship.** It adds 195 packages to the install (`pnpm-lock.yaml`, batch 39 n1b), all development-only. Checked 2026-12-16 (claude-opus-5-5, UNVERIFIED) from each installed package's `package.json` and licence file, and the npm registry for the four that install only on Windows or macOS:

| Licence | Packages |
|---|---|
| MIT | 146 |
| ISC | 23 |
| BSD-3-Clause | 7 |
| BSD-2-Clause | 5 |
| BlueOak-1.0.0 | 6 |
| Apache-2.0 | 2 |
| MIT OR CC0-1.0, WTFPL OR MIT, WTFPL OR ISC | 1 each (used under MIT, MIT, ISC) |
| Python-2.0 | 1 |
| WTFPL | 1 |
| 0BSD | 1 |

**Allowed as build-time only** (the maintainer, 2026-12-17): four licences, all in build-time packages that never reach a person's computer: **BlueOak-1.0.0** (`chownr` 3.0.0, `isexe` 3.1.5 and 4.0.0, `sax` 1.6.1, `tar` 7.5.24, `yallist` 5.0.0; the same family the PWA build already brings, PLAN §9 Phase 3, now allowed as build-time only), **Python-2.0** (`argparse` 2.0.1, a port of Python's argparse under the PSF licence), **WTFPL** (`truncate-utf8-bytes` 1.0.2, no licence file in the package) and **0BSD** (`tslib` 2.9.1). All four are permissive with no conditions on what they build.

**What electron-builder puts in the AppImage itself:**
- **The AppImage runtime** (the program at the start of the file): AppImageKit's type 2 runtime from electron-builder's `appimage-12.0.1` tools ("AppImage by Simon Peter, http://appimage.org/" in its strings). AppImageKit is MIT (agent's knowledge, not re-read tonight: confirm at https://github.com/AppImage/AppImageKit before the release). It mounts the image with the system's own `libfuse.so.2`, loaded at run time, not shipped.
- **Libraries electron-builder adds for old desktops are left out:** its tools copy `libappindicator`, `libindicator`, `libgconf`, `libnotify`, `libXss` and `libXtst` into every AppImage's `usr/lib`. Electron 45 doesn't need them, and the licences of `libindicator` and `libgconf` couldn't be checked here, so `build-setup.sh` builds with the same tools with that folder emptied (`APPIMAGE_TOOLS_PATH`) and fails if any of them, a `NOT-FOR-SHIPPING` file or Electron's sample `default_app.asar` is in the AppImage.
- An icon (Electron's default; Qixi has no PNG icon yet) and the `.desktop` file it writes.

## 2. OpenCascade (OCCT), LGPL-2.1

Two npm packages carry OpenCascade compiled to WebAssembly: `replicad-opencascadejs` 1.2.1 (from the replicad project, built on opencascade.js) and `occt-import-js` 0.0.23. OpenCascade Technology is licensed under the LGPL-2.1 with an additional exception by Open Cascade SAS.

How Qixi uses them, and what the LGPL asks for:

- Both are separate library files (`.js` + `.wasm`) loaded at run time. Qixi's code is not compiled into them.
- A person can replace either `.wasm` with their own build of the same version and interface.
- An installer must ship the LGPL-2.1 text and these packages' licence files, and say where the source is: the npm packages and their upstream projects (opencascade.js, replicad, occt-import-js, and OCCT itself).

Checked 2026-12-16:

- **Versions.** `occt-import-js` 0.0.23 builds OCCT from a git submodule pinned at commit `d2abb6d` ("Update version up to 7.6.1"), so it carries **OCCT 7.6.1** (https://github.com/kovacsv/occt-import-js/tree/0.0.23, https://github.com/Open-Cascade-SAS/OCCT/commit/d2abb6d844231cb8f29be6894440874a4700e4a5). `replicad-opencascadejs` 1.2.1 was built from replicad commit `5e4ad9b` (https://github.com/sgenoud/replicad/tree/5e4ad9bb5a35bb9ae0571e91c25fa1897ba0570c/packages/replicad-opencascadejs) in the `donalffons/opencascade.js` Docker image; the source paths in its wasm use OCCT's 7.8-and-later folder layout. **Found** (batch 41 o1, claude-opus-5-5, 2026-12-21, from the projects' own files; unverified by a person): replicad's `package.json` at its tag `v1.2.1` builds with the `ghcr.io/taucad/opencascade.js:3.1.0-single-threaded` / `-multi-threaded` images (not donalffons'), and taucad/opencascade.js at its tag `v3.1.0` pins OCCT in `DEPS.json` as `V8_0_1`, commit `b8f597c677811d1f9f4d8a97f5ae2825c0353a42` (https://github.com/taucad/opencascade.js/blob/v3.1.0/DEPS.json); the wasm's own strings say "Open CASCADE STEP translator 8.0". So it carries **OCCT 8.0.1**. Not checked: that the published image was built from that tagged tree.
- **Licence files.** `occt-import-js` ships the LGPL-2.1 text twice (`LICENSE.md`, `dist/license.occt.txt`). `replicad-opencascadejs` ships the LGPL-2.1 text (`LICENSE`). **Neither ships Open Cascade's exception** (https://github.com/Open-Cascade-SAS/OCCT/blob/master/OCCT_LGPL_EXCEPTION.txt). **ACTION**: add that exception text and a prominent line in the app's About / notices saying "Qixi uses Open CASCADE Technology (OCCT)", which is the exception's one condition. **Done** (batch 39 n3): `licenses/OCCT_LGPL_EXCEPTION.txt` and `licenses/LGPL-2.1.txt` (both from OCCT 7.6.1, commit `d2abb6d`); About in Zhinü and Niulang (Settings → About) shows "Qixi uses Open CASCADE Technology (OCCT)." and the licence list.
- **Source.** For a binary distribution, LGPL-2.1 section 6 asks for the library's complete source to come with it, or a written offer valid for three years, or (6d) equal access to copy it from the same place. A link to someone else's repository is not one of these. **ACTION**: put the exact sources next to the installers (or inside them): OCCT 7.6.1 plus occt-import-js 0.0.23 (its tag, with the submodule), and replicad at `5e4ad9b` plus the OCCT and opencascade.js sources its build used. A public copy of these archives at the download location meets 6d. **Done** for OCCT 7.6.1, occt-import-js 0.0.23 and replicad `5e4ad9b` (batch 40: the Release workflow puts them on the release page, with `SOURCES.txt`), and for **OCCT 8.0.1**, the OCCT of replicad-opencascadejs 1.2.1 (batch 42 r1: `OCCT-8.0.1-b8f597c-src.tar.gz`, below). **Done** for the opencascade.js bindings that build used too: taucad/opencascade.js tag `v3.1.0` (commit `341fa789f49ce73db76a0209d89ae518cc64a52d`, found by batch 41 o1), packed by the Release workflow as `opencascade.js-341fa78-src.tar.gz` (batch 42).
- **Relinking.** Qixi does not compile or link these libraries into its own code. Each is a separate `.js` + `.wasm` loaded at run time, so a person can swap in their own build with the same interface. That is the "suitable shared library mechanism" of section 6b. No object files need to ship. Don't merge either `.wasm` into a Qixi bundle.

### The native engine worker (Linux Qixi, `<resources>/occt-native/`)

Batch 41 (Niulang record 0239) made a native engine worker for Niulang (`packages/niulang-engine/native/`), linked dynamically to OCCT 8.0.1. **Since batch 41 o5 (2026-12-22) a Linux Qixi carries it** in `<resources>/occt-native/` and uses it by default (`NIULANG_ENGINE=wasm` turns it off; Windows and macOS: WebAssembly only). That folder's `MANIFEST.txt` lists every file with its size, sha256, where it came from and its licence. It carries:

- **OCCT 8.0.1, built from source** by `packages/niulang-engine/native/build-occt.sh` (in the release copy; it is the build recipe) without FreeImage, FreeType, X11 and OpenGL: 26 toolkits (`libTK*.so.8.0`), unmodified. Source: commit `b8f597c677811d1f9f4d8a97f5ae2825c0353a42` of https://github.com/Open-Cascade-SAS/OCCT (tag `V8_0_1`), archive sha256 `dba62b81078dd43cec23feba89432be301582341001edad1b93342ad8bda35ea`. LGPL-2.1 with the Open CASCADE exception: [`licenses/LGPL-2.1.txt`](licenses/LGPL-2.1.txt) and [`licenses/OCCT_LGPL_EXCEPTION.txt`](licenses/OCCT_LGPL_EXCEPTION.txt). The worker loads the toolkits as separate shared libraries (RUNPATH `$ORIGIN`), so a person can replace them with their own build. **ACTION** (LGPL-2.1 §6, as for the WebAssembly builds above): put that exact source archive next to the installers before the release becomes public. **Done** (batch 42 r1): the Release workflow's sources job downloads GitHub's archive of that commit, checks it against the sha256 above and puts it on the release page as `OCCT-8.0.1-b8f597c-src.tar.gz`, listed in `SOURCES.txt`.
- **GCC's C++ runtime**, libstdc++ and libgcc_s, from conda-forge's `libstdcxx` / `libgcc` 16.2.0: GPL-3.0 WITH the GCC Runtime Library Exception 3.1, which lets a program compiled with GCC carry them under its own terms. On the allow list for the C++ runtime since 2026-12-22 (Ben: "Yes, add it"; Zhinü PLAN §9). Texts: [`licenses/GPL-3.0.txt`](licenses/GPL-3.0.txt) and [`licenses/GCC-runtime-library-exception-3.1.txt`](licenses/GCC-runtime-library-exception-3.1.txt).
- glibc is the system's, not carried (the worker needs glibc 2.34 or newer; on an older system it doesn't start and the WebAssembly engine answers).

**Not shipped:** o1's first build on conda-forge's OCCT (`QIXI_OCCT=conda`), which loads FreeImage (GPL-2.0+ OR GPL-3.0+ OR the FreeImage licence) and other libraries not on the allow list; the list, library by library, stays in Zhinü PLAN §9 as history. A Setup is never built with it.

## 3. ngspice 47 (bundled simulator)

Qixi ships its own copy of the ngspice program so simulation works without KiCad or any other install. It is a separate program, started as a child process; Qixi does not link it.

- **Source:** the ngspice 47 release from the ngspice project on SourceForge (`ng-spice-rework/47/`). Every system's copy is built from that release tarball by Qixi's own build (`.github/workflows/ngspice.yml`): Windows with MinGW-w64 (MSYS2's UCRT64), macOS with Apple's clang, Linux on AlmaLinux 8. The official Windows program is not shipped (see Windows build below).
- **Where it lives:** `vendor/ngspice/<system>-<cpu>/` in a build (not in git; staged by `scripts/stage-ngspice.sh`), `<resources>/ngspice` in a packaged app. Each copy includes ngspice's `COPYING` and a `README.txt`; the Windows copy also a `licenses/` folder (below).
- **What ships:** the `ngspice` program, its XSPICE code models (`lib/ngspice/*.cm`), `share/ngspice/scripts`, and `COPYING`.
- **Licences of what ships:** the core is under the modified BSD licence (from the Berkeley SPICE origins); Sparse is MIT; the OSDI loader is MPL-2.0; KLU and numparam (compiled into the program) are LGPL-2.1; XSPICE and the ndev parts are public domain. All of these are listed in ngspice's `COPYING`. One more isn't listed there: `cppduals` (© 2019 Michael Tesch, MPL-2.0, https://gitlab.com/tesch1/cppduals), a header in ngspice's source (`src/include/cppduals/duals/dual`) that the HICUM2 transistor model is compiled with.
- **Left out:**
  - `table.cm` (the XSPICE `table2d` / `table3d` code models, GPL-2.0-or-later). Those models need the person's own ngspice.
  - The prebuilt `.osdi` Verilog-A device models (their licences are not stated).
  - fftw, readline and editline (GPL): every copy is configured without them (`--with-fftw3=no --with-readline=no --with-editline=no`), and without OpenMP, sndfile and samplerate.
  - Examples and documentation.
- **Windows build.** No DLLs ship next to `bin/ngspice_con.exe`: it needs only Windows' own DLLs (the build checks every program and code model with `objdump -p`). Linked into it, as MinGW-w64 builds are: the GCC runtime libraries libgcc and libstdc++ (GPL-3.0-or-later with the GCC Runtime Library Exception 3.1, which lets a program compiled with GCC carry them under its own terms), and MinGW-w64's winpthreads library and C start-up code, each under its own licence file. The build copies the licence files of the MSYS2 packages these come from into the copy's `licenses/` folder; a package that lists none is a warning in the build log (**check the first Windows build's log**).
- **Why not the official Windows program** (checked 2026-12-16 from its staged files): `ngspice_con.exe` there imports three DLLs. `libomp140.x86_64.dll` is Microsoft's build of the LLVM OpenMP runtime, which Microsoft's own /openmp page says "isn't available for production code" because the DLLs "aren't redistributable" (https://learn.microsoft.com/en-us/cpp/build/reference/openmp-enable-openmp-2-0-support?view=msvc-170). `sndfile.dll` (libsndfile 1.2.2, LGPL-2.1-or-later) carries mpg123 and LAME (LGPL) statically, which would need their exact sources. `samplerate.dll` (libsamplerate 0.2.2, BSD-2-Clause) would need its own notice. The MinGW build above has none of the three: Qixi doesn't use OpenMP, nor the `sndprint` audio output sndfile is for.
- **KLU and numparam (LGPL-2.1, compiled into the ngspice program).** Checked 2026-12-16: ngspice 47's `COPYING`, which ships in every copy, already contains the full LGPL-2.1 text and the MPL-2.0 text, so no separate text is needed. Because they are linked statically, LGPL-2.1 section 6 also asks that a person can relink. ngspice is entirely open source, so its full source meets that. The ngspice 47 source tarball (`ngspice-47.tar.gz`, from https://sourceforge.net/projects/ngspice/files/ng-spice-rework/47/, checked against its sha256) is on the release page next to the Setups, and `SOURCES.txt` there says where it came from; the `configure` flags of every copy are in `.github/workflows/ngspice.yml`. `COPYING` itself is also in `licenses/ngspice-COPYING.txt` (from the ngspice 47 release tarball), so the licence list shows it.

## 4. Fonts

In `packages/niulang-core/fonts/`, each with its licence file next to it:

| Font | Licence | Licence file | Origin |
|---|---|---|---|
| Liberation Sans 2 Regular (`LiberationSans-Regular.ttf`) | SIL Open Font License 1.1 | `OFL.txt` | Red Hat; copied unchanged from Debian's `fonts-liberation2` package (2.1.x) |
| Droid Sans Fallback (`DroidSansFallbackFull.ttf`) | Apache-2.0 | `LICENSE-Apache-2.0.txt` | Google (the Android CJK fallback font); copied unchanged from Ubuntu's `fonts-droid-fallback` package. The font has no NOTICE file. |

Niulang's drawings embed a subset of Droid Sans Fallback's glyphs in exported PDFs. The fonts' README in that folder gives the package versions and a checksum.

pdf.js and KaTeX bring their own fonts inside their npm packages (section 1).

## 5. Technology files (fab and process rules)

In `packages/board/src/layout/technologies/`. Each file records where each rule came from.

- **GF180MCU** (`gf180mcu/`): layer numbers and a subset of width and spacing rules taken from the GlobalFoundries GF180MCU open PDK (`gf180mcu_fd_pr`, pinned at commit `9f992d5`), Apache-2.0. Each rule cites the KLayout DRC deck rule it came from. The PDK itself is not copied; it is pinned by version and installed by the person. Checked 2026-12-16: `google/globalfoundries-pdk-libs-gf180mcu_fd_pr` at `9f992d5` (and at its current head) has **no NOTICE file**, only `LICENSE` (Apache-2.0) and `AUTHORS` (https://github.com/google/globalfoundries-pdk-libs-gf180mcu_fd_pr/tree/9f992d5). The DRC decks the values come from say "Copyright 2022 GlobalFoundries PDK Authors". So Apache-2.0 section 4(d) adds nothing. **ACTION** (sections 4a–4c): carry the Apache-2.0 text and the line "GF180MCU layer numbers and design rules: Copyright 2022 GlobalFoundries PDK Authors, Apache-2.0", and keep the note that `technology.json` is a selection of those values, rewritten. **Done** (batch 39 n3): `licenses/GF180MCU-Apache-2.0.txt`, that line and the note above the PDK's own `LICENSE` (at `9f992d5`). Most of what is copied is numbers and layer numbers (facts), plus short quoted rule descriptions.
- **JLC PCB stack-ups** (`jlc-2layer-1.6mm`, `jlc-2layer-1.6mm-2oz`, `jlc-4layer-1.6mm`, `jlc-6layer-1.6mm`) and **JLCCNC sheet metal** (`jlccnc-sheet-metal/`): capability values (minimum widths, spacings, drill sizes, bend radii) read from the fab houses' public capability pages. These are facts, with each value citing the page line it came from. No text or images are copied. JLC and JLCCNC are named only to say whose published capabilities the values describe.
- **JLCCNC milling** (`jlccnc-cnc-milling/`), **JLC3DP filament printing** (`jlc3dp-fdm/`) and **Prusa printers** (`prusa-fdm-0.4/`, `prusa-nextruder-0.4/`): design limits (wall thickness, corner radius, overhang angle) read from those makers' public pages. Facts, each citing its page, with at most a short quoted phrase; no images. The makers are named only to say whose published limits the values describe.

## 6. KiCad-derived material

Qixi is compatible with KiCad but contains no KiCad code. Behaviour is reimplemented from reading KiCad's source, and the file and function are cited in comments.

- **ERC pin-conflict table** (`packages/core/src/erc.ts`): KiCad's default pin-type conflict matrix (12 × 12 entries of OK, warning or error) and its pin-type weights, written out as data so Qixi's ERC gives the same results as KiCad's. This is compatibility data, not code. Agent's view (checked 2026-12-16, not legal advice): the table is 144 cells of OK / warning / error plus 12 integer weights. It records functional facts about which pin types conflict, chosen to match KiCad's results. It is written in TypeScript in a different form (letters and comments, not KiCad's C++ initialiser). The same matrix is part of KiCad's file format: every `.kicad_pro` stores it as `erc.pin_map` (for example `/usr/share/kicad/template/raspberrypi_hat/raspberrypi_hat.kicad_pro` holds exactly these 144 values). So any tool that reads KiCad projects must carry it, and the values sit in files that users own and share. A small matrix of rule outcomes is very unlikely to be protected expression (17 U.S.C. § 102(b); EU Software Directive art. 1(2), on ideas, principles and interfaces). Hard rule 7 forbids copying KiCad's *code*, and none is copied. **Accepted** by the maintainer, 2026-12-16 ("accept it"). A low-risk option, if wanted: read the matrix from the project's own `.kicad_pro` when there is one, and keep the built-in table only as the default.
- **KiCad library symbols in test designs**: the generated test schematics in `fixtures/` embed symbols from KiCad's symbol libraries. These are under CC-BY-SA 4.0 with KiCad's design exception. See [fixtures/LICENSES.md](fixtures/LICENSES.md).
- **KiCad's symbol and footprint libraries ship with Qixi**, by the KiCad Libraries contributors, under **CC-BY-SA 4.0 with KiCad's exception for designs**. Qixi Setup carries them unchanged in a folder of their own (`<resources>/kicad`), apart from Qixi's own code and content.
  - **Source:** https://gitlab.com/kicad/libraries/kicad-symbols (commit `ad36cd14bcd1b1cd0484f629ccdd3481366f74f3`) and https://gitlab.com/kicad/libraries/kicad-footprints (commit `2b941bf1d97862be429793b46fd52a5add09a2fc`), both tagged 9.0.9. `scripts/kicad-libraries.json` has the addresses and sha256, checked by `scripts/fetch-kicad-libraries.mjs` at every build.
  - **Changes:** none to any library file. Left out: the repositories' build and CI files (CMake, `.git*`, `.gitlab-ci.yml`).
  - **Licence text:** KiCad's `LICENSE.md`, with the exception, is in `<resources>/kicad/symbols` and `<resources>/kicad/footprints` as KiCad ships it, and in `licenses/KiCad-libraries-LICENSE.md`. The licence itself: https://creativecommons.org/licenses/by-sa/4.0/legalcode. The Würth Elektronik footprint folders keep their maker's disclaimer (`Wurth_Elektronik_DISCLAIMER.md`), which names the same licence and exception.
  - **What it means:** designs and files made with the libraries are free of the ShareAlike condition (the exception waives article 3 for them). Passing on the libraries, or parts of them, as a collection keeps CC-BY-SA 4.0 and the attribution.
  - A KiCad 9 installed on the computer is used instead of this copy.
- **KiCad's 3D models** are not bundled. They are read from the person's own KiCad install, or can be fetched on demand from KiCad's library repository (CC-BY-SA 4.0 with the design exception) into the person's knowledge base, with a record of where each came from.
- **KiCad's demo designs** (for example `ecc83`) are GPL. They are read where KiCad installs them and never copied into this repository.
- **Footprint names** in Qixi's generic library follow KiCad's standard library names, so exported designs find the right footprints. Only the names are used.

## 7. Part data and datasheets

- **No parts database is bundled.** Part search goes to distributors' APIs with the person's own keys.
- **JLC / LCSC rows** in test fixtures: a few rows from JLC's public parts list (LCSC number, maker's part number, package, maker, a one-line description). See [fixtures/LICENSES.md](fixtures/LICENSES.md).
- **Datasheets:** makers' datasheet PDFs are not in the repository. One fixture holds a short extract read from a public datasheet: the Senba GL55 series photoresistor (a table of values for each part of the family, with page references; no figures, page images or paragraphs). Numbers and parameter names are facts; it carries the line "Values read from Senba's GL55 series datasheet (LCSC C125627)". See [fixtures/LICENSES.md](fixtures/LICENSES.md). The TLV733P reading of earlier copies was in the USB hub dry run, which the public release leaves out (batch 42).

## 8. Outside programs Qixi can use but does not ship

These run only if the person installs them: KiCad and `kicad-cli` (GPL), FreeCAD (LGPL), OpenVAF (GPL-3.0), Icarus Verilog and Verilator, KLayout (GPL), Freerouting (GPL), the person's own Python with numpy and scipy, and local or cloud AI models (each under its own terms). Qixi starts them as separate programs and does not link to them.
