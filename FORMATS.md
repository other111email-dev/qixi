# Formats

What Qixi writes on disk, and the versions on it. Everything is plain text (JSON, JSONL, Markdown with YAML front
matter, SPICE decks, KiCad text), so a person can read it in a file manager and diff it in git, and an agent can
read it without Qixi running.

The code is the reference. Each section names the file that defines the format. For the code layout, see
[ARCHITECTURE.md](ARCHITECTURE.md).

## Words

- **Knowledge base**: one folder holding everything (Qixi's "workspace" is the person's list of cells in it).
- **Project**: a folder of cells that are worked on together.
- **Library**: a folder of cells owned, updated or pinned as a whole.
- **Cell**: one thing that is designed or bought: a board, an assembly, a part, a cable, a mechanical item.
- **View**: one way of describing a cell: schematic, layout, 3d, assembly, symbol, simulation, and so on.
- **Part**: a cell placed inside another cell (R1, U1, A1).

## The knowledge base folder

Defined in `packages/kb/src/layout.ts`, `packages/kb/src/cell-paths.ts` and `packages/kb/src/config.ts`.

```
<knowledge base>/
  AGENTS.md              guidance for agents working in this folder
  .gitignore             chat/, _kb/local/, AGENTS.local.md, **/derived/
  .gitattributes         merge rules for the .jsonl files (see "JSONL files" below)
  _kb/                   the engine's own files
    kb.json              marks the folder as a knowledge base; holds kbSchemaVersion
    README.md            map of this knowledge base
    ownership.md         which kinds of record live where, and who owns them
    vocabulary.jsonl     the known record kinds and relations
    features.json        which add-ons are on here
    local/               per machine, git-ignored: index/, metrics/, backups/, migrations/, trash/, cells.json
  projects/
    README.md
    <project>/README.md  front matter: id, kind: project, title
    <project>/<cell>/    a cell (below)
  libraries/
    README.md
    <library>/README.md  front matter: format: zhinu-library, schemaVersion, id, kind: library, name, title, owner?, version?, pin?
    <library>/<cell>/    a library cell: an ordinary cell
    testbenches/         reserved: test bench cells for library parts; never placeable
  technologies/
    <id>/README.md       front matter: id, kind, title, version, format, schemaVersion, shippedFrom?, pin?
    <id>/technology.json the rules (see "Technology files")
  production/            what is built (today: units, see below)
  chat/                  raw conversation, per person, git-ignored
    chats/  ink/  whiteboards/  trash/  attachments/  index.json
```

A new knowledge base (`zhinu kb init <dir>`, or the first start of the server) gets this `_kb/kb.json`:

```json
{
  "format": "zhinu-kb",
  "kbSchemaVersion": 21,
  "name": "Example",
  "kbV13Steps": ["sheet-notes"],
  "kbV14Steps": ["library-homes"],
  "kbV15Steps": ["drawing-view", "drawing-home"],
  "kbV16Steps": ["library-step"],
  "kbV17Steps": ["whiteboard-view"]
}
```

The `kbV*Steps` lists record migration steps that are already done, so they never run again on this folder.

`_kb/ownership.md` has a `mode` (`warn`: writes go through and problems are reported; `block`: writes with problems
are refused) and `rules`, each naming record kinds, their home paths and an owner. `zhinu kb check` reports records
outside their home.

`chat/` holds what was said, not what was decided. "Keep this" in the chat turns something worth keeping into a
knowledge record with the cell.

## A cell's folder

Defined in `packages/kb/src/cell-paths.ts` (`cellPaths`; no other code spells out these folders).

```
<cell>/
  README.md                identity in the front matter, description in the body
  knowledge/               all of the cell's knowledge, whatever view it is about
    roles.jsonl  groups.jsonl  chains.jsonl  behaviour.jsonl  probes.jsonl
    fmea.jsonl  answers.jsonl  talk.jsonl  notes.jsonl
    decisions/NNNN-slug.md big decisions, one Markdown file each
    history/YYYY-MM.jsonl  one line per change to a record
    derived/               wiki export, rendered answers, FMEA report (a cache)
  history/  releases/      what spans views (made only when needed)
  production/
    tests/
    units/<serial>/        record.md (front matter: id, kind: unit, serial, design, row, …) and log.jsonl
  views/
    schematic/   schematic.jsonl, kicad/<page>.kicad, history/YYYY-MM.jsonl
    layout/      layout.jsonl (a library cell: footprint.json)
    symbol/      symbol.json (library cells)
    3d/          3d.jsonl, imported/<body>.step (+ .step.json), derived/
    assembly/    assembly.jsonl
    drawing/     drawings.json, derived/ (exports)
    simulation/  setup.json, sims.json, <test>.cir, runs/, scratch/, history/
    models/      <entry>/entry.json and the model file beside it
    config/      config.jsonl
    datasheet/   datasheet.jsonl, data/*.csv, source/*.pdf
    whiteboard/  <name>.json
    firmware/  software/
```

Every view may have its own `history/`, `releases/`, `derived/` and `imported/`, made only when needed. `derived/`
is always rebuildable and git-ignored. A view has no `knowledge/` of its own: knowledge lives once per cell.

A cell is no longer a `cell.json` file. Its identity is the front matter of `README.md` (cell README
`schemaVersion` 3). `cell.json` and `item.json` from older knowledge bases are still read, and the migrations turn
them into READMEs. Example (from `fixtures/niulang/ecc83-kb`, provenance shortened):

```markdown
---
id: ecc83-in-enclosure
kind: cell
schemaVersion: 3
title: ECC83 board in its enclosure
provenance:
  by: claude-opus-5-5
  date: 2026-11-24T00:00:00Z
  origin: ai
  verification:
    level: unverified
---

# ECC83 board in its enclosure

The ECC83 board on the standoffs of ECC83 enclosure.
```

The kind of a cell (board, assembly, part, …) comes from which views it has.

### The schematic view

Defined in `packages/core/src/schematic-jsonl.ts`. Design format version: `SCHEMA_VERSION` in
`packages/core/src/model.ts` (30).

- `schematic.jsonl`: line 1 is the header; then one object per line, sorted by id: parts, wires, junctions,
  no-connects, labels, sheet boxes, buses, the library symbols the parts use. Coordinates are integers in KiCad's
  schematic unit, 100 nm, so connection points compare exactly. Each line carries its provenance as `prov`.
- `kicad/<page>.kicad`: for pages that came from KiCad, the KiCad text Zhinü does not model and the original object
  order, so a KiCad export gives back what came in.
- `history/YYYY-MM.jsonl`: one line per saved batch of changes.

From `fixtures/cards` (after migration):

```jsonl
{"kind":"schematic","schemaVersion":30,"unit":"100nm","name":"card-a","root":"card-a.kicad_sch","uuid":"980e4f9d-d2c2-4547-9fcd-0b18057ea99a"}
{"id":"00676da2-568e-4b10-8daa-d8588b8659ed","kind":"global-label","text":"SIG","at":[1193800,368300],"angle":180,"shape":"passive","prov":{"by":"fixture","at":"2026-12-12T10:37:32.772Z","why":"drawn from a Protel netlist","role":"engineer","txn":1}}
```

A history line:

```json
{"id":"2026-12-12T10:37:32Z-kt97","at":"2026-12-12T10:37:32.763Z","by":{"id":"fixture","kind":"human","role":"engineer"},"changes":[{"text":"created design \"card-a\""}]}
```

An agent's `prov` names the model as `by`, with `agent: { id, provider }` and `for` (the person it acted for).

### The simulation view

Defined in `packages/core/src/sim-setup.ts`.

```
views/simulation/
  setup.json            the current setup: tests, variables, parameters, corners, outputs with specs, with or without the board's copper (schemaVersion 3)
  sims.json             who wrote each test file, what the person approved
  <test>.cir            test files: plain ngspice text that includes the cell's generated circuit
  history/YYYY-MM.jsonl edits to the setup and test files
  runs/<time>/          one Run press (time in UTC, e.g. 2026-12-09_04-12-03)
    run.json            who, when, why, state, revisions of every cell (run record schemaVersion 2)
    setup.json  <test>.cir   as they ran (frozen)
    results.jsonl       one line per point: values, corner, outputs, pass or fail
    points/<n>/<test>/  deck.cir  out.raw  log.txt  plot-view.json
  scratch/<time>/       an agent's one-off decks: deck.cir out.raw log.txt run.json
```

`out.raw` is ngspice's ASCII raw file. A run with one test and no sweep has one point, `points/1/<test>/`.

### The config view

Defined in `packages/core/src/cell-table.ts`. A cell's options, part numbers and variants, one config per line.
From `fixtures/cards`:

```jsonl
{"kind":"config","schemaVersion":2,"limits":{"A2":{"option":"slot","title":"Card slot","replace":["card-a","card-b",null]}}}
{"config":"WS-A","partNumber":"WS-1000-A","title":"Workstation with card A","parts":{"A2":{"replace":"card-a"}}}
{"config":"WS-B","partNumber":"WS-1000-B","title":"Workstation with card B","basedOn":"WS-A","parts":{"A2":{"replace":"card-b"}}}
```

`zhinu export <dir> <out> --row WS-B` exports that config: its unfitted parts are marked DNP and its changed values
written.

### Library cells

Defined in `packages/kb/src/library-layout.ts` (library format `LIBRARY_SCHEMA_VERSION` 9, in
`packages/core/src/library.ts`). A library cell is an ordinary cell. Its README front matter adds `library`, `name`,
`partKind`, `role`, `sourcing` and `revisions`. Its symbol is `views/symbol/symbol.json`, its footprint
`views/layout/footprint.json`, its 3D `views/3d/model3d.json` (and a stored STEP at
`views/3d/imported/<cell>.step`), its simulation models `views/models/<entry>/entry.json`, and its datasheet the
records in `views/datasheet/` (a family's table in `data/family.csv`, ordering codes in `data/ordering.csv`, the
maker's PDF in `source/`).

Test benches for library parts live in `libraries/testbenches/` (defined in `packages/kb/src/testbench.ts`). Their
README front matter says `tests:` (the cell ids they test), `fits:` (what may fill the slot) and `slot:` (the
designators swapped per run). Nothing in that folder can be placed as a part.

## Niulang's files

Defined in `packages/niulang-core/src/format.ts` and `packages/kb/src/view-3d.ts`. All in a cell's folder:

| File | Holds |
|---|---|
| `views/3d/imported/<body>.step` | geometry brought in from any CAD tool, kept read-only; `<body>.step.json` beside it describes the body |
| `views/3d/3d.jsonl` | parameters, body trees, sketches, features, named references (view schemaVersion 2) |
| `views/3d/derived/<body>.step` | a body rebuilt from the feature tree (git-ignored) |
| `views/assembly/assembly.jsonl` | the cells placed inside, their transforms, mates and drive limits (view schemaVersion 4) |
| `views/drawing/drawings.json` | the cell's drawings; exports in `views/drawing/derived/` |
| `knowledge/roles.jsonl` | `interface` and `intent` records: how two cells meet, what a feature is for |

Lengths are in millimetres. Named references are stable ids, never face numbers. From `fixtures/niulang/ecc83-kb`
(after migration, provenance shortened):

```jsonl
{"kind":"assembly","schemaVersion":4,"unit":"mm","assembly":"asm-ecc83-in-enclosure"}
{"id":"asm-ecc83-in-enclosure.board","kind":"instance","cell":"ecc83-pp","name":"ECC83 board","transform":{"translate":[-119.285,138.525,6],"rotate":[0,0,0,1]}}
{"id":"asm-ecc83-in-enclosure.enclosure","kind":"instance","cell":"ecc83-enclosure","name":"ECC83 enclosure","order":1}
```

```json
{"id":"if-ecc83-in-enclosure-p5","kind":"interface","about":[{"alias":"P5","footprint":"ecc83-pp/P5"},{"ref":"ref-ecc83-enclosure-standoff-2","alias":"Standoff 2"}],"title":"P5 on Standoff 2","interface":"mounting","sides":[{"item":"ecc83-pp","ref":"P5","side":"board"},{"item":"ecc83-enclosure","namedRef":"ref-ecc83-enclosure-standoff-2","side":"mechanical"}],"tolerance":0.2,"prov":{"by":"claude-opus-5-5","at":"2026-11-24T00:00:00Z","origin":"ai"}}
```

## Knowledge records

Defined in `packages/kb/src/knowledge.ts` (the record) and `packages/kb/src/knowledge-files.ts` (the folder).

Every record shares one shape, then adds its kind's own fields:

| Field | Meaning |
|---|---|
| `id` | unique in the folder; kept when a record moves, so links keep working |
| `kind` | an open word, for example `role`, `behaviour`, `probe`, `decision`, `note`, `fact`, `interface` |
| `about` | subjects: `part:<id>`, `pin:<id>.<n>`, `net:<part id>.<pin>`, `cell:`, `group:`, `chain:`, `feature:`, `face:`, `unit:`, … each with an optional `alias` |
| `title`, `text` | text is Markdown; the title is left out when it would only repeat the subjects |
| `status` | `current` (left out), `superseded` or `retired`; each change appended to `statusHistory` (`by`, `at`, `why`) |
| `basis` | a snapshot of what the record describes; out of date is computed from it, never stored |
| `links` | `[{ rel, to }]`: `because`, `evidence`, `supersedes`, `amends`, `parent`, … |
| `parts` | per-subject values when one statement says different things about its subjects |
| `place`, `audience` | a note shown on a schematic page, and who it is for (file schemaVersion 2 only) |
| `prov` | provenance, last on the line |

One statement is one record: what a person says at one time about one thing is one record, about every subject it
names. A later change to part of it is a new record that `amends` the old one.

Which file a record lives in follows its kind, and a kind never changes, so a record never moves between files:

| File | Kinds |
|---|---|
| `roles.jsonl` | `role`, `intent`, `interface` |
| `groups.jsonl` | `group` |
| `chains.jsonl` | `chain` |
| `behaviour.jsonl` | `overview`, `behaviour`, `equation`, `decision` |
| `probes.jsonl` | `probe` |
| `fmea.jsonl` | `failure-mode`, `failure`, `fault-note` |
| `answers.jsonl` | `answer-template`, `answer-override`, `walkthrough` |
| `talk.jsonl` | `talk`, `talk-reply` |
| `notes.jsonl` | `note`, `measurement`, `fact`, `question`, `reply`, `observation`, `doubt`, `attempt`, and any kind not listed |

The same folder shape is used at any level: a cell's, a project's, a unit's or the knowledge base's own `knowledge/`.

From `fixtures/cards` (after migration), `knowledge/behaviour.jsonl`:

```jsonl
{"kind":"knowledge","schemaVersion":1}
{"id":"1a6e","kind":"decision","about":[{"subject":"config:workstation/low-cost"},{"subject":"cell:workstation"}],"text":"Distributor build: board-1's low-cost config (R7 off, C3 22 µF) and brass screws, because the enclosure is the small one.","prov":{"by":"fixture","at":"2026-12-12T10:37:33.309Z","origin":"human"}}
```

`knowledge/history/YYYY-MM.jsonl` has one line per change: `id`, `at`, `by`, `why`, `change` (written, removed, …),
`file`, `record`, `recordKind` and the record `after` the change.

### Provenance and verification

Defined in `packages/core/src/provenance.ts`.

- **Who:** a person by handle, or an agent by model id, with its provider, its session and the person it acted for.
  When an MCP client does not report its model, the record says "model not reported" instead of guessing.
- **Origin:** `human`, `ai`, `joint` or `imported`. A source may be named: `datasheet`, `simulation`,
  `measurement`, `calculation`, `human-judgement`, `ai-inference`, `import`.
- **When and why:** `at` (ISO 8601) and an optional `why`.
- **Verification:** a list of verdicts, each with `level`, `by`, `kind` (`person` or `model`), `how` (`reviewed`,
  `simulation`, `re-derived`, `measured`), `at` and an optional `note`. Levels:

  | Level | Means |
  |---|---|
  | `unverified` | nobody has checked it (the default; left out of a `prov` line) |
  | `acknowledged` | a person approved a larger whole that includes it, without checking this item |
  | `verified` | a person or a model checked this item |
  | `disputed` | a person, a model or a check raised doubts |

  A model never verifies its own work. A person's verdict settles an item over any model's; between people, the
  latest wins. Changing a verified item marks it stale. Verification history is only appended to.

## JSONL files

Defined in `packages/kb/src/jsonl.ts`. View and knowledge files are written one object per line, the header first,
then objects sorted by id, in a canonical form (no diff when nothing changed). `.gitattributes` gives them a merge
driver (`merge=qixi`, registered in a clone with `zhinu kb git-setup`) that merges object by object, and history
months `merge=union`. Without the driver, git merges line by line, which still works for different objects. A clash
the driver cannot settle is left as a `conflict` record and shown as Before / After.

## Versions, migrations and backups

Every file format and the session protocol carry a version. Readers refuse a file newer than they understand and
say to update. Current versions (from the code):

| What | Version | Defined in |
|---|---|---|
| Knowledge base (`_kb/kb.json` `kbSchemaVersion`) | 21 | `packages/kb/src/types.ts` |
| Design format (`schematic.jsonl` header) | 30 | `packages/core/src/model.ts` |
| Session protocol | `zhinu/v5` (accepts v1–v4) | `packages/core/src/protocol.ts` |
| Knowledge files | 1, or 2 when a record has a `place` | `packages/kb/src/knowledge.ts` |
| Cell README front matter | 3 | `packages/kb/src/cell-paths.ts` |
| Layout (`layout.jsonl`) | 8 | `packages/board/src/layout/model.ts` |
| Technology file | 3 | `packages/board/src/layout/tech-file.ts` |
| Library format | 9 | `packages/core/src/library.ts` |
| Simulation setup / run record | 2 / 2 | `packages/core/src/sim-setup.ts` |
| Config view | 2 | `packages/core/src/cell-table.ts` |
| 3D view / assembly view | 2 / 4 | `packages/kb/src/view-3d.ts` |
| Features (`_kb/features.json`) | 3 | `packages/core/src/modules.ts` |
| Chat index | 4 | `packages/kb/src/layout.ts` |
| Worker messages | `qixi-worker/1` | `packages/core/src/jobs.ts` |

**Migrations.** The server runs the knowledge base migrations in order when it opens an older folder (also
`zhinu kb migrate <dir>`, with `--dry-run` to see the plan). Each step is in `packages/kb-host/src/` (`kb-v7.ts` …
`kb-v21.ts` and the earlier ones). Migrations never delete: old files go to `_kb/local/backups/kb-v<N>/<their old
path>`, and each run writes a record to `_kb/local/migrations/`. A design file of an older format opens, and its next
save writes the current format. Old paths are still read for one version as a fallback.

## Technology files

Defined in `packages/board/src/layout/tech-file.ts` and `packages/kb/src/technology-layout.ts`. A technology (a PCB
fab's rules, a chip PDK, a sheet-metal shop) is a folder: `README.md` with front matter, and `technology.json`.
`kind` is open: Zhinü's layout reads `pcb`, `ic` and `package`; other kinds are read by the tool that knows them.
Lengths are text with a unit (`"0.1 mm"`, `"4 mil"`) or nanometres as a number. Each rule may carry `cite` (the
quoted line it came from) and `reviews`; `sources` say when each source was last checked; `proposals` are changes
waiting for a person to keep or reject. A big PDK is pinned, not copied: its install path per machine is in
`_kb/local/technologies.json`.

Shipped technologies are in `packages/board/src/layout/technologies/`. A knowledge base keeps its own copies in
`technologies/`, seeded from the shipped ones (`zhinu tech seed <kb>`); a copy records which shipped version it came
from. From `jlc-2layer-1.6mm/README.md`:

```yaml
---
id: jlc-2layer-1.6mm
kind: pcb
title: JLCPCB 2-layer FR-4, 1.6 mm, 1 oz
version: 1
format: zhinu-technology
schemaVersion: 3
shippedFrom: Zhinü
---
```

## KiCad files in and out

Read and written in-process by `packages/kicad-io`; KiCad does not need to be installed.

- **Import.** Opening a `.kicad_sch` (or `zhinu import <file.kicad_sch> <dir>`) reads the schematic and its
  sub-sheets into the schematic view: `schematic.jsonl` for what Zhinü models, `kicad/<page>.kicad` for the rest of
  the KiCad text, `history/` for the import itself (origin `imported`). `zhinu import` also copies the KiCad
  project files into `<dir>/kicad/`.
- **Export.** `zhinu export <dir> <out>` (or Export in the app) writes a KiCad 9 project. Pages that came from KiCad
  are written back from their kept text with the edits applied. Layouts export to `.kicad_pcb`.
- **Checks.** `zhinu check <file.kicad_sch>` compares Zhinü's netlist with `kicad-cli`'s, when KiCad is installed;
  `tests/kicad-oracle` does the same for the test designs.
- **Other tools.** Netlists go both ways in several formats (`packages/kicad-io/src/netlist-formats.ts`). Altium
  `.SchDoc`, OrCAD Capture `.DSN` and PADS Logic ASCII schematics are read by the `interop` add-on. A layout goes out
  as Specctra DSN for an outside router and its session file comes back in.

## The session protocol

`packages/core/src/protocol.ts`: JSON messages over a WebSocket at `ws://<host>:5173/rpc`. The first message is
`hello`:

```json
{ "id": 1, "method": "hello", "params": { "protocol": "zhinu/v5", "actor": { "kind": "human", "id": "alex" } } }
```

An agent's actor is `{ "kind": "agent", "id": "<connection>", "model": "<model id>", "provider": "<provider>",
"onBehalfOf": "<person>" }`. Edits are `dispatch` calls with a list of commands and an optional reason:

```json
{ "id": 2, "method": "dispatch", "params": { "commands": [{ "type": "wire.add", "args": { "sheet": "<sheet file>", "a": { "x": 50.8, "y": 50.8 }, "b": { "x": 76.2, "y": 50.8 } } }], "why": "join R1 to C1" } }
```

Coordinates on the wire are millimetres; files store them in 100 nm units. Replies are `{ id, result }` or
`{ id, error: { message } }`; broadcasts are `{ event, data }`.
