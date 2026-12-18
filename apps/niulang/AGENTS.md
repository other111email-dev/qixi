# AGENTS.md: how to work on 牛郎 Niulang

This file is for people and AI agents changing Niulang. Read the top-level [AGENTS.md](../../AGENTS.md) first: its hard rules, commands, UI look, core-or-add-on rule, provenance and contribution process all apply here. This file adds what is specific to Niulang. [README.md](README.md) says what Niulang does today.

## How Niulang fits in

- Niulang is not a separate program. Its pages are served by the Qixi server at `/niulang/`, and its commands run on the same session as Zhinü's, as the Niulang add-on of that session (`packages/kb-niulang/src/session-addon.ts`). One history, one undo of your own changes, one chat with both tool sets.
- Niulang owns its model: feature tree, sketches, parameters, named references, assemblies. The geometry engine is OpenCascade compiled to WebAssembly, run in a worker behind Niulang's engine interface (`packages/niulang-engine`). Geometry (meshes, B-rep, derived STEP) is generated, never the source of truth; the source is plain JSON / JSONL in the cell's folder.
- FreeCAD is the reference, not a dependency: Niulang reads and writes STEP, and its engine tests compare results with FreeCAD (`freecadcmd`) when it is installed, the way Zhinü checks against `kicad-cli`. Those tests skip without FreeCAD.

| Package | Portable? | What |
|---|---|---|
| `packages/niulang-core` | yes (no Node types) | The API types (`api.ts`), formats, sketch solver, mates, drive, clash, drawings, sheet metal, routes, add-on manifests (`modules.ts`) |
| `packages/niulang-engine` | no (has Node types) | The engine on OpenCascade (wasm); FreeCAD oracle tests |
| `packages/kb-niulang` | Node | The knowledge base side: session add-on, handlers, CLI (`pnpm niulang`), MCP server, STEP reading in a worker |
| `apps/niulang` | browser | The pages (React, Vite, dockview) |

## Rules specific to Niulang

These come on top of the top-level hard rules.

1. **FreeCAD behaviour comes from FreeCAD's source.** Before implementing anything meant to match FreeCAD (sketch constraints, features, sheet metal, drawings), read the FreeCAD source, cite the file and function in a code comment, and write your own implementation. Never copy its code. Anything worked out from example files instead is marked `FITTED`.
2. **LGPL pieces stay separate.** OpenCascade and FreeCAD are LGPL. They are used only as separate libraries or processes (the OCCT WebAssembly build, `freecadcmd` in tests), never compiled into Niulang's own code.
3. **The knowledge base engine belongs to no tool.** Niulang uses Zhinü's engine (`packages/kb`) and never forks or patches it. If Niulang needs something from the engine, it is an engine change in `packages/kb`, with its own decision, and it must work for Zhinü too.
4. **Named references, never face or edge numbers.** Anything that points at geometry (knowledge, mates, dimensions, interfaces, ink) points at a named reference or a feature, which is found again after edits. Face and edge indices are only for the moment of picking.
5. **Agents propose; people decide.** An agent's change to a part or assembly (a feature, a mate, a drawing reading) is a proposal the person keeps or drops, unless the person has set agent changes to apply at once. Every change records who made it.
6. **Tests through the command API.** New behaviour is tested through the API in `packages/niulang-core/src/api.ts` (unit tests in `packages/kb-niulang` and `packages/niulang-engine`); geometry against FreeCAD where an oracle test exists.

## Core or add-on

Niulang is modular like Zhinü. Its manifests are in `packages/niulang-core/src/modules.ts`: `core` (parts, sketches, features, named references, assemblies, mates, clash, routes, library, STEP), and the add-ons `zhinu-link` (board in enclosure), `drawings` and `sheet-metal`. Ids for planned add-ons (`mesh`, `reverse`, `naming-assist`, `redline`, `paper`, `checks`, `parts`, `instructions`) are reserved with nothing built yet. A new feature names its module; its methods, CLI commands and data paths go in that manifest; its tests turn it on. From a source checkout every add-on is on.

## Developing

```bash
pnpm --filter @qixi/server-app dev               # Niulang at http://localhost:5173/niulang/ (with Zhinü at /)
pnpm --filter @niulang/app dev                   # Niulang's pages alone on 5183; set ZHINU_KB to a copy, or it writes into fixtures/niulang/ecc83-kb
pnpm niulang                                     # the CLI: items, sketches, features, mates, fit, across, drawings, export
node fixtures/niulang/build.ts                   # regenerate Niulang's test knowledge base and parts
pnpm --filter @niulang/core test                 # unit tests (also @niulang/kb, @niulang/engine, @niulang/app)
cd tests/e2e && npx playwright test -c niulang/playwright.config.ts   # browser tests on their own server (5203) over a throwaway copy of the fixture
node packages/kb-niulang/src/mcp.ts --root <kb>  # Niulang's own MCP server over a knowledge base folder
```

## Decisions

Niulang numbers its decisions separately from Zhinü's. In comments, a Niulang decision is "Niulang D0005", a Zhinü one "Zhinü D0109" (or plain `D0109` in Zhinü's code), and a decision about the whole suite `Q0025`. [DECISIONS.md](../../DECISIONS.md) indexes all three. A change that Zhinü would have to follow too (the knowledge base, shared formats, the shared UI in `packages/ui` and `packages/workbench`) is a suite decision. Propose decisions in the PR description as the top-level [AGENTS.md](../../AGENTS.md) describes.
