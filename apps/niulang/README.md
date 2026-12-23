# 牛郎 Niulang

Niulang ("nyoh-lahng", the cowherd) is the mechanical CAD tool of the 七夕 Qixi suite, the companion to [织女 Zhinü](../../README.md). Zhinü handles the schematics and boards; Niulang handles the parts, enclosures and assemblies they go in. Both work on the same knowledge base, so one product folder holds the schematic, the board, the enclosure, the cables and the reasons behind each.

**Status: beta (part of Qixi 0.2.0-beta.2).** Niulang is younger than Zhinü. It models real parts and assemblies, but expect gaps, and expect its file formats to change (each change comes with a migration).

## What it does today

**Parts**
- Sketches with a constraint solver (Niulang's own), dimensions that can be driven by named parameters, and text.
- Features on exact B-rep geometry (OpenCascade, run in a worker: a native build on Linux, WebAssembly elsewhere): pad, pocket, revolve, hole, fillet, chamfer, pattern, mirror, shell, draft, rib, loft, sweep, thicken, split, booleans, and surfaces (extrude, revolve). Parts can have several bodies.
- A feature tree with edit, suppress, reorder, roll back and recompute; direct edits (push and pull a face) recorded in the history, on Niulang's parts and on imported STEP files alike.
- **Named references**: faces and edges you name ("lid inner face") are found again after an edit or a new STEP file, so knowledge stays attached to the right place. Knowledge never points at face numbers.
- Draw to model: draw a closed shape on a face and an arrow out of it (or into it) and Niulang reads it as a pad (or a pocket), by code, with no model needed. You choose what to keep.
- Parameters and configurations (named parameter sets), colours on faces, features and bodies, materials and mass.

**Assemblies**
- Parts placed from the knowledge base or from the library, mated (with proposed mates you keep or drop), driven through their range of motion, checked for clashes (one position or a sweep over the motion), and exploded.
- Measurements, kept with the assembly when you want them.
- Cable routes: a cable's ends plugged into connectors, waypoints you drag, its length checked and proposed back to the cable's part in Zhinü, and a flattened harness drawing.
- Standard hardware: fasteners and connector housings (JST, Molex, pin headers and others) generated as library cells.

**Board in enclosure** (add-on `zhinu-link`)
- A Zhinü board placed in its enclosure; mounting interfaces between board holes and standoffs, proposed by nearest axis; a fit check with outline and lid clearance; and "what's on the other side of hole P5?".

**Drawings and sheet metal** (add-ons `drawings`, `sheet-metal`)
- Part drawings from hidden-line removal, third-angle layout with a title block, dimensions kept against named references, written as SVG, PDF or DXF.
- Sheet metal: base flange, flanges and bends, read from a sheet-metal technology file, with a flat pattern written as DXF.

**In and out**
- STEP import and export; STL and 3MF export.
- STL, OBJ and 3MF import as mesh bodies, which can be edited and, when their faces are simple, made exact.

**Shared with Zhinü**
- The Qixi workbench: windows that dock, fold into tabs and pop out; the Files window and the Workspace; the chat (with no model, a local one or a hosted one); Draw over any window and on the 3D view's faces; whiteboards; the Knowledge wiki of every cell; undo of your own changes; the review of what changed last and who changed it.
- Every change carries provenance: who made it (you, or an agent and its model), when and why.

Planned and not built yet: sculpting, AI help with repairing named references, redlining and a paper round trip for drawings, quick physics checks, assembly instructions from the mates.

## Running it

Niulang runs on the Qixi server, at `/niulang/`, next to Zhinü at `/`. From the repository root:

```bash
pnpm install
pnpm --filter @qixi/server-app dev   # http://localhost:5173/niulang/
```

On Linux and macOS, `scripts/niulang-desktop.sh` starts the Qixi server in the background if needed and opens Niulang in the browser.

To try the demo (a valve preamp board in an enclosure, a good one and a bad one), copy it first so the copy in the repository stays clean:

```bash
kb=$(mktemp -d)/ecc83-kb && cp -r fixtures/niulang/ecc83-kb "$kb"
ZHINU_KB="$kb" ZHINU_CONFIG_DIR=$(mktemp -d) QIXI_PORT=5180 pnpm --filter @qixi/server-app dev   # http://localhost:5180/niulang/
pnpm niulang fit "$kb" ecc83-in-bad-enclosure      # the fit check from the command line
pnpm niulang across "$kb" ecc83-in-enclosure P5    # what sits on the other side of hole P5
```

`pnpm --filter @niulang/app dev` starts Niulang alone on port 5183, for working on its pages. Without `ZHINU_KB` it opens `fixtures/niulang/ecc83-kb` and writes into it, so set `ZHINU_KB` to a copy.

See [INSTALL.md](../../INSTALL.md) for installing, connecting an AI and sending feedback.

## Letting your AI drive it

Niulang's agent tools (`niulang_*`) are part of Qixi's MCP bridge (`packages/mcp/src/main.ts`), on the same live session as Zhinü's, so changes an agent makes show up in your windows. `node packages/kb-niulang/src/mcp.ts --root <kb>` is Niulang's own MCP server over a knowledge base folder, with no app running.

## Where the code is

| Path | What |
|---|---|
| `apps/niulang` | The app's pages (React, Vite): 3D view, sketcher, feature tree, assembly, drawing and route panels |
| `packages/niulang-core` | Portable model: the API, feature and sketch formats, the sketch solver, mates, drive, clash, drawings, sheet metal, routes, add-on manifests (`modules.ts`) |
| `packages/niulang-engine` | The geometry engine on OpenCascade (WebAssembly, in a worker), with tests checked against FreeCAD |
| `packages/kb-niulang` | Niulang on the knowledge base: the session add-on, the CLI (`pnpm niulang`), the MCP server, STEP reading |
| `fixtures/niulang` | Test knowledge bases and parts |

Working on Niulang? Read [AGENTS.md](AGENTS.md) and the top-level [AGENTS.md](../../AGENTS.md).
