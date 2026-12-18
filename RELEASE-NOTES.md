# Release notes

## 0.1.0-alpha.1 (unreleased)

The first alpha of Qixi: Zhinü (schematics and boards) and Niulang (mechanical CAD) on one knowledge base. It runs from a source checkout (see [ALPHA.md](ALPHA.md)); an installer is coming. Everything here is early. Formats will change, always with a migration.

### The suite

- **One Qixi server** serves Zhinü at `/` and Niulang at `/niulang/`, over one knowledge base folder, with one session, one history and one chat with both apps' tools.
- **The knowledge base** is a folder of plain files: projects, cells (anything you design or buy: a board, a part, an assembly, a cable), libraries, chats and production records. It explains itself to people and agents with READMEs. Older folders are migrated when the server first opens them.
- **Knowledge on everything.** Facts, notes, design intent, roles, signal chains, probes (expected readings with their source) and decisions, attached to parts, pins, nets, features and named faces. Each record keeps its history. Facts go out of date when the thing they are about changes.
- **The Knowledge wiki.** Every cell has a wiki: a home page, indexes, a page per part, net, chain or feature, with Talk and History (compare, restore). Pages are made from the records live, never stored.
- **Provenance.** Every change records who made it (a person, or an agent with its model id and provider), when and why. Agent work is marked as AI-made and unverified until a person checks it; people and other models can give verdicts, and a person's is final. Each person can undo their own changes.
- **The workbench.** Windows dock, fold into tabs when space runs out and pop out into their own browser windows; the layout is kept per cell. A Files window with the Workspace (the cells you work on) and the knowledge base. One look across both apps, light and dark.
- **Draw anywhere.** Ink over any window (a schematic, a layout, a 3D view, a PDF, a plot, a text file), kept with the design and shown to the chat. Whiteboards are a view of a cell.
- **Add-ons.** A bare core plus add-ons turned on per knowledge base (the Features page, `zhinu features`). From a source checkout every add-on is on.
- **Standalone.** No KiCad, FreeCAD or separate ngspice install is needed. Qixi ships its own ngspice 47 (the program only, without its GPL parts). A check runs every test suite with KiCad, ngspice and FreeCAD hidden.

### AI, optional

- **Works with no model.** Every feature has keys and clicks (press **?**). The chat answers slash commands (`/help`, `/why C1`, `/stale`, `/fit`) with no model.
- **Any provider.** Local models through Ollama or any OpenAI-compatible server, Anthropic, hosted OpenAI-compatible services, or Claude Code as the chat's model (with its own tools, its permission prompts shown as chat cards).
- **MCP bridge.** Any MCP app can drive the live session: look at what you see, highlight, trace signals, edit, simulate, model. A second MCP server works on a knowledge base folder with no app running.
- **Agents propose; you decide.** Agent edits show as proposals with a visual before and after, kept or dropped (or applied at once, if you choose). Agents show things without moving your view, write walkthroughs, and can change any setting when asked.
- **Checked by code.** Where an agent reads a picture, a PDF, a datasheet or a drawing, plain code checks the result against the source before you see it.
- **No telemetry.** The session map shows who is connected, which models, and what leaves the computer.

### Zhinü: schematics

- A schematic editor with KiCad-compatible connectivity: buses, hierarchical sheets, multi-unit parts, net names identical to KiCad's.
- **KiCad 9** import and export (export checked with `kicad-cli`), KiCad's libraries and demos when KiCad is installed.
- **Import** of Altium (`.SchDoc`), OrCAD Capture (`.DSN`) and PADS Logic schematics; netlists out for Altium, OrCAD, Allegro, PADS, CADSTAR, CDL, EDIF and SPICE; PDF export.
- Porting a schematic from a PDF or a picture through the chat, checked by code.
- ERC and a release check; BOM; configurations, options and variants in one table per cell.
- **Libraries:** a generic library (resistors, capacitors, sources, switches, common ICs by package), your own libraries of cells (symbol, footprint, model, datasheet, 3D, knowledge in one folder), and a symbol editor. Part search across distributors with your own keys, contacted only when you search.
- **Datasheets:** read a datasheet's pin table, characteristics and package drawing by code, and propose a symbol and a footprint from it.
- Sketch to schematic: draw a rough circuit and have it recognised.
- A system level: boards and cables as blocks, the netlist one layer up, and the interconnect table (add-on `system`).

### Zhinü: simulation

- ngspice runs from the schematic: operating point, DC, transient, AC and sweeps, with stand-in models for parts that have none.
- A plot window for waveforms, with measurements and computed traces (in Python, optional).
- XSPICE digital parts with automatic bridges; Verilog-A models compiled with OpenVAF (optional).
- Agent-written and fitted models: an agent writes a SPICE or Verilog-A model from a datasheet, or a template is fitted to the datasheet's points, each with checks (add-on `sim-models`).
- Test benches kept in the library, run with whichever part fills their slot.

### Zhinü: boards

- A 2D and 3D board viewer linked to the schematic, with 3D models from STEP (fetched on demand when KiCad isn't installed).
- **Zhinü's own layout editor** (add-on `layout`): place by schematic, move, rotate, flip, lock, shapes on any layer, tracks and vias, pours, a ratsnest, DRC with explanations and waivers, update from the schematic, and an autorouter. Specctra DSN out and session in, for an external router.
- **Technology files:** board-house and chip-process rules as data (for example JLCPCB and the open GF180MCU process), editable per knowledge base.
- **Fab outputs** (add-on `fab`): Gerber X2 and Excellon drill files from Zhinü's own writers, and a JLCPCB package with the assembly BOM and placement. KiCad project and board export.

### Zhinü: making and fixing boards (add-ons)

- **Units** (`units`): a record per board and assembly by serial number, what is installed where, rework, an as-built overlay, travelers and scans.
- **Lab bench** (`lab`): instruments (real, or simulated for trying it out) on one console; power supplies checked against limits; scope captures and readings recorded with the instrument that took them.
- **Fault library** (`faults`): what each part failing would do, an FMEA report and CSV, coverage gaps.
- **Bring-up and diagnosis** (`bringup`): a bring-up checklist from the design, run on a unit, and a guided diagnosis when a step fails.
- **Technician answers** (`answers`): answers to "no output at this stage" questions, rendered by code from the signal chain and expected readings.
- **Phones and tablets:** the web app installs as an app and pairs over the local network; photos from the camera go to the knowledge base.
- **Companion** (`companion`): a small pixel-art Zhinü and her magpie who live in the app, point at things and suggest breaks.

### Niulang: parts

- Sketches with Niulang's own constraint solver, parameters and text.
- Features on exact geometry (OpenCascade in WebAssembly): pad, pocket, revolve, hole, fillet, chamfer, pattern, mirror, shell, draft, rib, loft, sweep, thicken, split, booleans and surfaces; several bodies per part.
- A feature tree with edit, suppress, reorder, roll back and recompute; direct edits (push and pull a face) recorded in the history, also on imported STEP files.
- **Named references** that are found again after edits and after a new STEP file, so knowledge stays on the right face.
- Draw to model: a shape and an arrow drawn on a face become a pad or a pocket, read by code.
- Colours, materials, mass and configurations.

### Niulang: assemblies

- Parts from the knowledge base and the library, mates (proposed or added), driving a mate through its motion, clash checks at one position or over a sweep, exploded views and measurements.
- Cable routes in the assembly, with lengths proposed back to the cable in Zhinü, and a flattened harness drawing.
- Standard hardware generated as library cells: fasteners and connector housings and headers.
- **Board in enclosure** (add-on `zhinu-link`): mounting interfaces between a board and its enclosure, a fit check, and "what's on the other side of this hole?".

### Niulang: drawings and outputs

- **Drawings** (add-on `drawings`): part views by hidden-line removal, third-angle layout, title block, dimensions on named references; SVG, PDF and DXF.
- **Sheet metal** (add-on `sheet-metal`): base and edge flanges and bends from a sheet-metal technology file, and the flat pattern as DXF.
- STEP import and export; STL and 3MF export.

### Known limits

- Runs from a source checkout only; tested daily on Linux, untested on macOS and Windows. The installer isn't built yet.
- No licence chosen yet; all rights reserved for now.
- Without KiCad, parts come from the generic library, your own libraries and datasheets; KiCad's own libraries need KiCad installed.
- Qixi's ngspice leaves out the GPL `table` code model, so the `table2d` and `table3d` models need your own ngspice.
- Niulang is younger than Zhinü. Mesh bodies, AI help with named references, redlining, physics checks and assembly instructions are planned, not built.
- Much of the code was written by AI agents and is labelled that way. The maintainer reviews the design and uses and tests the app by hand a lot; most of the code itself has not been read line by line by a person.
