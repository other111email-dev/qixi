# Architecture

This repo is the 七夕 Qixi suite: 织女 Zhinü, a schematic editor built on a knowledge layer, and 牛郎 Niulang, a
mechanical CAD tool. Both work over the same folder of plain files, the knowledge base (see [FORMATS.md](FORMATS.md)),
through one server and one command API.

For how to build and test, see README.md and AGENTS.md. For why things are the way they are, see DECISIONS.md.

## The picture

```
  Zhinü web app    Niulang web app    Desktop app      zhinu CLI    Claude Code / any MCP client
  (apps/zhinu/web) (apps/niulang)     (Electron)       (packages/   (packages/mcp: zhinu-mcp)
        │                │                 │            cli)               │
        └────────────────┴──── WebSocket JSON-RPC, protocol "zhinu/v5" ────┘
                                   │         (packages/core/src/protocol.ts)
                    ┌──────────────┴───────────────────────────┐
                    │ Qixi server (apps/qixi, packages/server) │
                    │  Session: one per knowledge base         │
                    │   ├─ built-in chat agent (packages/agent)│
                    │   ├─ add-on handlers (on per workspace)  │
                    │   └─ job runner → worker processes       │
                    │        (ngspice, OCCT engine, routing)   │
                    └──────────────┬───────────────────────────┘
                                   │ every change: Engine.dispatch(actor, commands)
                    ┌──────────────┴───────────────────────────┐
                    │ Portable core (packages/core, kb, ...)   │
                    │  model + commands + provenance + checks  │
                    └──────────────┬───────────────────────────┘
                                   │ plain files (JSON, JSONL, Markdown)
                          knowledge base folder
```

The CLI also works on files directly (import, export, `kb check`) without a server. The knowledge base MCP server
(`packages/mcp/src/kb-main.ts`) does the same for agents.

## Monorepo map

"Portable" means the package runs in a browser or any JavaScript host: no Node APIs, no Node types in its tsconfig.
`tests/portability` bundles the portable packages for the browser and runs them with no Node globals. "Host" means
Node, Electron or the browser page.

### Apps

| Path | What it is | Kind |
|---|---|---|
| `apps/qixi` | The Qixi server: one process per knowledge base. Zhinü's pages at `/`, Niulang's at `/niulang/`, one session at `/rpc`, Zhinü's HTTP API at `/api/*`. | host (Node) |
| `apps/zhinu/web` | Zhinü's web app (React, Vite, three.js for 3D). Talks to the session only. | host (browser) |
| `apps/zhinu/desktop` | Zhinü's desktop app (Electron). Runs a session server inside the process on 127.0.0.1 and opens the web app in a window. | host (Electron) |
| `apps/niulang` | Niulang's web app (React, Vite, three.js): items and assemblies in 3D, named references, interfaces, the fit check. Uses Zhinü's session with the Niulang add-on. | host (browser) |

### Packages

| Path | Name | What it is | Kind |
|---|---|---|---|
| `packages/core` | `@zhinu/core` | Design model, connectivity, the command engine, provenance, the session protocol and client, module registry. | portable |
| `packages/kicad-io` | `@zhinu/kicad-io` | KiCad schematic, symbol, footprint and board read and write; netlist formats; Altium, OrCAD and PADS readers. | portable |
| `packages/render` | `@zhinu/render` | Turns a design into drawing primitives. | portable |
| `packages/board` | `@zhinu/board` | Board model, board file import, Zhinü's layout model, DRC, LVS, routing helpers, technology files. | portable |
| `packages/kb` | `@zhinu/kb` | The knowledge base engine: a folder of files read as a graph. Imports nothing from the editor packages. | portable |
| `packages/niulang-core` | `@niulang/core` | Niulang's file formats (bodies, sketches, features, named references, assemblies, interfaces, drawings) and the checks on them. | portable |
| `packages/step` | `@qixi/step` | STEP reading for both apps (occt-import-js, OpenCascade in WebAssembly, loaded on first use). | portable |
| `packages/words` | `@qixi/words` | The rules and the notice about risk, as data: the server's pages and Setup show the same words. | any |
| `packages/ui` | `@qixi/ui` | The shared look: one stylesheet on theme variables, a palette per app, light and dark. | browser |
| `packages/workbench` | `@qixi/workbench` | Shared workbench pieces: file explorer, ink layer, chat core, whiteboard drawing, behind adapters each app supplies. | browser |
| `packages/view3d` | `@qixi/view3d` | The 3D view of an assembly and its breadboard, drawn by both apps: the viewer, part shapes and colours, where a live run has the parts. | browser |
| `packages/server` | `@zhinu/server` | The live session: open cells, connections, the job runner, add-on handlers, file hosts, the ngspice runner. | host (Node) |
| `packages/agent` | `@zhinu/agent` | The agent tools (one list, shared by the MCP bridge and the built-in chat) and the chat agent with its model providers. | host (Node) |
| `packages/mcp` | `@zhinu/mcp` | MCP servers over stdio: `zhinu-mcp` into a live session, `zhinu-kb-mcp` on a knowledge base folder. | host (Node) |
| `packages/cli` | `@zhinu/cli` | The `zhinu` command-line tool. | host (Node) |
| `packages/kb-host` | `@zhinu/kb-host` | Node host for the knowledge base engine: walks the folder, keeps the index, writes nodes, runs migrations. | host (Node) |
| `packages/kb-zhinu` | `@zhinu/kb-zhinu` | Opens a knowledge base with Zhinü's plugin: finds the designs in it and maps their knowledge into the graph. | host (Node) |
| `packages/kb-niulang` | `@niulang/kb` | Niulang's host: opens a knowledge base with Zhinü's and Niulang's plugins, reads STEP bodies, Niulang's session add-on, tools, CLI and MCP server. | host (Node) |
| `packages/niulang-engine` | `@niulang/engine` | Niulang's modelling engine: OCCT compiled to WebAssembly in a worker process on the server's job runner, and a native OCCT worker (`native/`, N0239) used when it starts (`NIULANG_ENGINE=wasm` turns it off). | host (Node) |
| `packages/lab` | `@zhinu/lab` | Lab bench host: instrument registry, SCPI drivers (LAN, USB-TMC, serial), supplies, the device console, simulated instruments. | host (Node) |

Other top-level folders: `fixtures/` (test designs and knowledge bases, built by scripts), `tests/` (`e2e` with
Playwright, `kicad-oracle`, `portability`), `scripts/` (start, check and packaging scripts).

## Headless core and one command API

The core holds the document and knows nothing about screens. The UI never changes a document directly. Every change
is a command, and the same commands are open to the web app, the CLI, scripts, the built-in chat and MCP agents.

- **Commands.** `Engine.dispatch` in `packages/core/src/engine.ts` takes an actor and a list of
  `{ type, args }` calls, for example `{ type: "wire.add", args: { sheet, a, b } }`. Args are checked with zod.
  A transaction is all or nothing, logged with its actor, time, reason and the patches to undo it. Undo and redo are
  transactions too, so the log shows who undid what. Simulation, plot, notes, chains, answers and library bindings
  add their own command tables beside the engine's.
- **The model.** `packages/core/src/model.ts`. Zod schemas are the source of truth; types are inferred from them.
  The design format version is `SCHEMA_VERSION` there (30 today).
- **The session protocol.** `packages/core/src/protocol.ts`: JSON-RPC-style messages over a WebSocket.

  ```
  client → server  { id, method, params }
  server → client  { id, result } | { id, error: { message } }
  server → client  { event, data }        (broadcasts)
  ```

  Each connection first sends `hello` with its protocol (`PROTOCOL`, now `"zhinu/v5"`) and its actor. The server
  still accepts `zhinu/v1` to `v4` (`PROTOCOLS_ACCEPTED`) and maps old method names (`packages/core/src/renames.ts`).
  Edits arrive as the `dispatch` method; other methods read state, run jobs or work on files. `Methods` and
  `Events` in `protocol.ts` list them all; add-ons add their own method tables.
- **The client.** `packages/core/src/client.ts` works with any standard WebSocket, so the same code runs in the
  browser, in Node and in agents.
- **Versioned contracts.** Every file format and the protocol carry a version (`schemaVersion`, `kbSchemaVersion`,
  the protocol string). A change comes with a version bump and a migration; readers refuse files newer than they
  understand. See [FORMATS.md](FORMATS.md).

## The server

`apps/qixi/src/qixi-server.ts` starts one HTTP server per knowledge base (port 5173 by default, `QIXI_PORT`), with
both apps' pages and one session at `/rpc`. The knowledge base is `$ZHINU_KB`, else the person's saved choice, else a
default folder named `Qixi`.

- **Session** (`packages/server/src/session.ts`). Holds the open cells. Each connection has its own open cell;
  connections on the same cell share it. An agent connection follows a person's window, or names its own cell.
  Every handler that changes a design goes through the core engine, so each change has its actor. Actors carry a
  role, and methods that need a capability are refused for roles without it.
- **Migrations on start** (`packages/server/src/index.ts`). Opening an older knowledge base runs the migrations in
  order up to the current `kbSchemaVersion`, keeping the old files in `_kb/local/backups/`.
- **Jobs** (`packages/server/src/jobs.ts`, shapes in `packages/core/src/jobs.ts`). Heavy work runs in worker
  processes that speak one JSON object per line (`qixi-worker/1`). Each run shows in the job list, can be stopped,
  and a crash comes back as an error; the session stays up.
- **Add-on factories.** The session builds handlers only for add-ons that are on (`addonFactories` in
  `session.ts`). A host can hand in its own add-ons (`packages/server/src/host-addon.ts`); this is how Niulang's
  add-on (`packages/kb-niulang/src/session-addon.ts`) joins the session without Zhinü's packages importing Niulang.
  A method of an add-on that is off is absent, and the refusal says which add-on to turn on.

## Clients

- **Web apps.** `apps/zhinu/web` and `apps/niulang` are React apps. They read state and send commands through the
  session client; they do not write files. Shared look and widgets come from `packages/ui` and `packages/workbench`.
- **Desktop.** `apps/zhinu/desktop/main.mjs` (Electron) runs the session server in-process on 127.0.0.1, so there
  is nothing to start in a terminal. Browser tabs inside the app are sandboxed webviews with no Node access.
- **CLI.** `packages/cli/src/main.ts` (`pnpm zhinu …`): import, export, check against `kicad-cli`, `kb …`, `tech …`,
  `features …` and the add-ons' commands. Add-on commands are refused for a knowledge base where the add-on is off.
- **MCP bridges.** `packages/mcp/src/main.ts` (`zhinu-mcp`) connects an MCP client to the live session at
  `ws://localhost:5173/rpc`; the agent's edits land in the same cell a person sees. `packages/mcp/src/kb-main.ts`
  (`zhinu-kb-mcp --root <folder>`) works on a knowledge base folder with no session. Niulang's own MCP server is
  `packages/kb-niulang/src/mcp.ts`; inside a live session its tools are the `niulang_*` tools of the session bridge.
- **Agents and tools.** `packages/agent/src/tools.ts` is the one tool list. The MCP bridge and the built-in chat
  (`packages/agent/src/agent.ts`) both use it, and each tool calls session methods, so agents have no back door.
  An add-on's tools are tagged with their module (`inModule`) and hidden while it is off. Chat providers are in
  `packages/agent/src/providers/`: any OpenAI-compatible endpoint (the default points at a local server on
  `localhost:11434`), Anthropic, and Claude Code.

## Provenance on every command

`packages/core/src/provenance.ts`. Every change has an actor: a person (`{ kind: "human", id }`) or an agent
(`{ kind: "agent", id, model, provider, onBehalfOf? }`). The engine stamps provenance as a side effect: created
objects get `origin`, `createdBy` and `createdAt`; changed objects get `modifiedBy` and `modifiedAt`, and a verified
object becomes stale.

Verification is a list of verdicts (`unverified`, `acknowledged`, `verified`, `disputed`), each saying who, when and
how. People and models can verify. An agent never verifies its own work: the engine refuses it. A person's verdict
settles an item over any model's (`settleVerification`). The MCP bridges record the model id from `--model` or
`ZHINU_AGENT_MODEL`; when the client does not say, they record the client's name and mark the model as not
reported, rather than guess.

## Knowledge base engine

- `packages/kb` reads a folder of ordinary files as a graph: nodes have ids, `about` subjects and links. It builds
  the index, answers queries, checks links and ownership (`_kb/ownership.md`), and writes nodes. It knows nothing
  about schematics or CAD.
- `packages/kb-host` walks the folder on disk, keeps the index in `_kb/local/index/`, and runs the migrations.
- `packages/kb-zhinu` and `packages/kb-niulang` are plugins: they find each app's cells and map their knowledge into
  the graph.
- `zhinu kb check|show|search|write|migrate|metrics` and the `zhinu-kb-mcp` server expose the same engine.

## Simulation

`packages/server/src/sim/ngspice.ts` runs ngspice as a separate program, through the job runner. It looks, in order,
for: `$ZHINU_NGSPICE`; Qixi's own copy (`vendor/ngspice/<platform>-<arch>/` in a build that includes one, staged by
`scripts/stage-ngspice.sh`, or `$ZHINU_NGSPICE_HOME`); `ngspice` on the PATH; the ngspice shared library driven by a
small Python helper (`ngspice-shared.py`). Decks write ASCII raw files, read by `packages/core/src/sim-raw.ts`. The
simulation view's files and runs are described in [FORMATS.md](FORMATS.md). Nothing is downloaded.

## Layout and board

`packages/board` holds the board model and Zhinü's own layout editor model (`packages/board/src/layout/`): placement,
shapes on layers, pours, routing, DRC, LVS, GDS, Specctra DSN for an outside router. Technologies (fab and PDK rules)
are data files (`packages/board/src/layout/tech-file.ts`; shipped ones in `packages/board/src/layout/technologies/`).
Fab files (Gerbers, drill, assembly BOM, pick and place) are in `packages/board/src/fab` and the server's `fab-*`
hosts. KiCad board read and write is in `packages/kicad-io`.

## Niulang

Niulang's formats and checks are in `packages/niulang-core`. Its host (`packages/kb-niulang`) reads STEP bodies into
face fingerprints, solves sketches, keeps assemblies, mates, routes and drawings, and serves Niulang's methods as a
session add-on. Modelling runs in `packages/niulang-engine`: OCCT compiled to WebAssembly (LGPL-2.1, a separate
library) in a worker process, or a native worker program linked to OCCT 8.0.1 as shared libraries (built from source by
`native/build-occt.sh`; carried by the Linux Qixi), which answers the same messages. Named references are stable ids chosen by a person or a tool, never face numbers.

## Add-ons

`packages/core/src/modules.ts` is the one registry. Core modules are always on: schematic, knowledge, ERC and release
check, BOM and parts, datasheets, simulation, chat and agents, board viewer, draw. Add-ons are off until turned on
for a knowledge base: system level, units and travelers, lab bench, fault library (FMEA), technician answers,
bring-up and diagnosis, layout editor, fab package, agent-written and fitted models, Altium / OrCAD / PADS import,
session map, companion. Niulang is a host add-on; its manifest is in `packages/niulang-core/src/modules.ts`.

Each manifest lists what the add-on owns: session methods, events, CLI commands, web panels, knowledge kinds and data
paths. Hosts look it up to leave out what is off: the server's handlers, the agent's tools, the web app's panels
(`z.has(id)`). Which add-ons are on is stored in `_kb/features.json` (`zhinu features list|on|off`, or the Features
page). `$ZHINU_FEATURES` (`all`, `core`, or ids) overrides it for tests and scripted setups. Turning an add-on off
never deletes its files.

## Rules the architecture keeps

- **Offline, and no AI needed.** Editing, viewing, checks, simulation, plots and exports never need a network or a
  model. With no model configured, nothing asks for one. Features whose whole point is to work without a person may
  need a model, and must work with any provider, local open-weight models included.
- **Standalone.** KiCad, ngspice and FreeCAD are optional. KiCad files are read and written in-process; KiCad's
  behaviour is reimplemented from its source. KiCad's symbols and footprints come from a KiCad install, else from the
  copy Qixi Setup carries (`packages/server/src/kicad-libraries.ts`). A feature that needs an outside tool (`kicad-cli`
  cross-checks, simulation without a bundled ngspice, FreeCAD as Niulang's test oracle) says what is missing and how to
  get it. Tests that need one skip with a reason. `scripts/standalone-check.sh` hides all three and runs the suites.
- **Portable core.** Model, commands, formats and the knowledge base engine run in any JavaScript host. Time and ids
  come from the host.
- **FOSS dependencies only**, checked against an allow list.
