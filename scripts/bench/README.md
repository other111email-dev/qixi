# The standing benchmark (batch 41 b1, Q0052, docs/decisions/0052-speed-targets-and-how-qixi-is-measured.md)

Qixi against KiCad and FreeCAD on the same machine, in one command, re-run at every speed batch.

```bash
node scripts/bench/run.mjs                      # the core cases (quick): see --list
node scripts/bench/run.mjs all --out docs/batch-NN-reports/bench.json   # everything, KiCad and FreeCAD too
node scripts/bench/run.mjs niulang-open:ecc83-enclosure latency --runs 5
node scripts/bench/run.mjs --list               # every case and group
```

Run it inside `scripts/safe-run.sh` (`ZHINU_SAFE_MEM=6G`) with nothing else running: clock times only count when the
1-minute load is under 3 (docs/batch-41.md). Every row records the load.

## What it does

- **A copy, never the real folder.** The knowledge base (`--kb`, default `~/Desktop/Qixi`) is copied with `cp -a` into
  a temp folder, and the cases open the copy. KiCad's demos are copied too. The temp folder is removed at the end
  (`--keep-tmp` keeps it).
- **Throwaway settings.** `ZHINU_CONFIG_DIR`, `XDG_CONFIG_HOME`, `XDG_CACHE_HOME`, `KICAD_CONFIG_HOME` and
  `FREECAD_USER_HOME` all point into the temp folder (kicad-cli writes its working folder into its config, F23).
- **Its own server** for each case: `scripts/bench/qixi-server.mjs` starts `startQixiServer({ pages: "built" })`
  from the checkout given by `--repo` (default this one) on a spare port from `--port` (default 5930, chain B's).
  Built pages are what the installed Qixi serves; `--build` builds them first. Never 5173.
- **Samples only at the start and end of a case.** CPU-s of the whole process tree (`/proc/<pid>/stat`: user +
  system, plus reaped children), PSS from `smaps_rollup`. Nothing is polled while the app works; the head-to-head's
  100 ms `/proc` polling slowed what it measured on this 2-core machine.
- **The page side** (headless Chromium from `tests/e2e`): every RPC (sent, replied, bytes), every HTTP request,
  CDP main-thread time. "Waves" are counted as in the open breakdown: a new wave starts when any reply arrived
  between two consecutive sends (`lib/page.mjs` `waves`). That count moves a little with load; the gates count
  waves in lockstep instead (below).
- **Output:** JSON (every run, plus median / min / max of each number) and a markdown table with the baseline and
  target from `targets.json` (copied from docs/batch-41.md's target table).

## The cases

| Case | Ready means | Numbers |
|---|---|---|
| `server-start` | the server is ready (a checkout with s1's start runs `apps/qixi/src/main.ts`, as Qixi does; older ones the bench launcher) | port ms, server CPU-s, PSS |
| `zhinu-empty`, `niulang-empty` | `.conn-live` shown (empty knowledge base) | ready from process start, page ms, server + browser CPU-s and PSS |
| `zhinu-open:<cell>` | `.schematic[data-cell]` has a scene and `canvas.viewer[data-view]` | as above, RPCs, waves, HTTP bytes |
| `niulang-open:<item>` | the viewer's `data-loaded` ≠ 0 | as above, plus `/kb-file` requests and 404s, WASM bytes |
| `zhinu-switch:<a>><b>`, `niulang-switch:<a>><b>`, `niulang-reload:<item>` | the same, after a switch in the same page (Workspace event / `?item=` + popstate / reload) | switch ms, CPU-s of the switch |
| `niulang-edit:page`, `niulang-edit:nopage` | `niulang.feature.edit` replies (and the view shows the new shape) | reply and shown ms, CPU-s, first and last of the edits |
| `latency:<app>:<target>` | as the open | page ms with 100 ms added to every HTTP request and every WebSocket message from the server, the same open without, the difference |
| `idle:zhinu`, `idle:niulang` | settled 3 s after drawn | browser and server cores over 5 s |
| `cli:*`, `kicad-cli:*` | the process ends | wall, CPU-s, peak RSS (GNU time) |
| `kicad:pcbnew-warm-load` | `pcbnew.LoadBoard` returns | each load in one Python process |
| `freecad:*` | the macro's work drawn (`Gui.updateGui()`) | from process start, in-process ms, CPU-s and PSS of the tree |

KiCad and FreeCAD cases skip when the tool isn't installed. Nothing sends keystrokes or clicks to any window: KiCad
runs through kicad-cli and its Python scripting, FreeCAD through a macro it runs itself (`lib/freecad-bench.py`).
eeschema's warm switch can't be driven that way in KiCad 9 (no open command in its IPC API, no Python), see
`lib/native.mjs`.

## The perf gates

`tests/e2e/perf/` (`pnpm perf:gates`, pages built first): counts of work before the first drawing (RPCs, send
waves in lockstep, `/kb-file` requests, page bytes), the server's directory reads for a read-only call, and the
idle main-thread share. Each is a no-regression gate against `tests/e2e/perf/gates.json`; a deliberate change
updates that file in the same commit with a reason (`PERF_GATES_UPDATE=1 PERF_GATES_WHY="…"`, see `gates.ts`).
