# Release notes

**Use at your own risk:**

- Qixi is free and comes as it is, without any warranty. It can have faults, lose data or stop.
- Parts, models, checks and AI answers can be wrong. **Check your design yourself before you build, power or sell it,** above all where somebody could get hurt.
- Whoever makes Qixi isn't liable for any damage from using it.
- What you make stays yours.

Sections 15 and 16 of the [licence](LICENSE) say what holds for warranty and liability in full.

## 0.2.0-beta.2 (a security fix, and a lot more to design with)

**If you use 0.2.0-beta.1, please update.** It has a security hole in simulation, closed here. Download the new Setup and choose **Upgrade**: your designs, settings and AI connections stay.

### Security

- **A model file could run commands on your computer.** ngspice runs commands it finds in a file. 0.2.0-beta.1 passed on commands in a model file (`.lib` and the like) linked to a part, or in a file that one includes, when you pressed Run, with no warning. A model you downloaded, or a design from someone else, could use this. Qixi now reads those files first and doesn't start the simulation; the message names the file and the line.
- **An AI agent's simulation file could run commands, or write a file, without asking you.** Some spellings slipped past the approval step. They are now caught.
- **A sheet's file name could point outside the design's folder**, and an export then wrote there. New sheets can't have such a name, and an export refuses one.
- We know of nobody who was harmed. Until you update, only simulate with model files and designs you trust.
- **What this changes for you:** if a model file of your own holds a `.control` block or a `*#` line, move those lines into the simulation file.

### Both apps

- **KiCad's parts without KiCad.** Qixi now carries KiCad 9.0.9's symbol and footprint libraries, unchanged. The download grows by about 35 MB and the installed Qixi by about 380 MB. A KiCad on your computer is still used first.
- **Setup asks where your designs go**, so an AI app can start Qixi even if you never opened it.
- **A newer version?** Settings → About → **Check now**. It asks GitHub only when you click.
- **Report a problem** (Settings → About) makes a text with names, paths and addresses taken out as far as Qixi can tell, shows it to you, then opens GitHub's form. Read it before you send it.
- **Several people in one Qixi:** one-time sign-in links, with owner, editor and viewer rights; you see each other's pointers and selections. Off unless you ask for it: Qixi listens only on your own computer, or on your Wi-Fi too when started with `ZHINU_LAN=1`. It's new, so use it on a network you trust and don't open it to the internet.
- **On a phone or tablet:** pan, pinch, tap, drag and wire by finger in the schematic. It needs `ZHINU_LAN=1` as well. Tried with simulated touch only.

### Zhinü

- **Get shared parts** in the Library view fetches parts from a shared library, checks them, and never overwrites one you edited. The library itself isn't public yet; until it is, the button says so.
- **Fixed: wrong results with a lifted ground pin.** The stand-in regulator (also used for an adjustable one with a divider), the stand-in clock oscillator and regulator models made from a datasheet were wrong when their ground pin wasn't at 0 V: 3 V instead of 5 V with the pin at 2 V. Make regulator models you kept from a datasheet again.

### Niulang

- **Work from a part you were given.** STL, OBJ and 3MF files come in as bodies: sketch on, mate to and measure their flat and round faces, with the fit shown.
- **Edit meshes.** Pad, pocket, hole, join, subtract, overlap, move, mirror, scale, cut by a plane, mend, and use fewer triangles. A mesh of flat, round, cone and ball faces can be made exact.
- **Motion.** Gears, belts, racks and screws turn or move one part with another. Tangent, width and slot mates, and mates inside sub-assemblies.
- **Machine parts:** gears, racks, pulleys and springs in the standard hardware.
- **Drawings:** section, detail and broken-out views, each with its own scale.
- **Tolerances:** fits, plus/minus and general tolerances, set once on the part and shown on its drawings.
- **More 3D tools:** pads and pockets up to a face, tapered sides, scale, move, copy, mirror in an assembly, lofts with guides, sweeps along paths in space, twist, and sketches on curved faces. Failures say more clearly what went wrong.
- **Changed:** a sweep round a sharp corner is now mitred, and a sweep that runs through itself fails and says where. Such parts change the next time they are built.

### Known limits

- Tested daily on Linux. The Windows and macOS versions have had little use on real computers.
- **Windows and macOS use the WebAssembly engine** for Niulang; only the Linux Qixi carries the native one.
- **Setup and Qixi are unsigned** (no Microsoft or Apple signature, not notarized), so the systems warn on first start. Windows: **More info**, then **Run anyway**. macOS 15 and later: System Settings → Privacy & Security → **Open Anyway**; earlier: right-click → **Open**. [INSTALL.md](INSTALL.md) §2.2 has the steps.
- Large meshes are slow: a pocket in a mesh of 193,000 triangles took 33 seconds.
- Mesh tools were tested mostly on made-up files, not on real scans or downloads.
- Qixi's ngspice leaves out the GPL `table` code model, so the `table2d` and `table3d` models need your own ngspice.
- AI help with named references, redlining, physics checks and assembly instructions are planned for Niulang, not built.
- Much of the code was written by AI agents and is labelled that way. The author reviews the design and uses and tests the app by hand a lot; most of the code itself has not been read line by line by a person.

## 0.2.0-beta.1 (the first public release)

The first public release of Qixi: Zhinü (schematics and boards) and Niulang (mechanical CAD) on one knowledge base. It is a **beta**: usable, with rough edges, and its formats can still change (always with a migration). Install it with **Qixi Setup**, one download per system ([INSTALL.md](INSTALL.md)).

### Now open source

- **Qixi is free software under the GNU AGPL, version 3 or later** ([LICENSE](LICENSE), [NOTICE.md](NOTICE.md)). Using it, at home or in a company, asks nothing of you.
- **Your designs are yours.** What you make with Qixi is not covered by its licence.
- **Shipped content is CC0-1.0:** the library parts, templates, technology files and other content Qixi copies into your designs can go into any design, with no conditions.
- Settings → About in both apps says so, with a link to the licence and to the source of the version you run.
- Bug reports and ideas go to the repository's issues ([CONTRIBUTING.md](CONTRIBUTING.md)); security problems privately ([SECURITY.md](SECURITY.md)).

### Faster and lighter

Since 0.1.0-alpha.1, most of the work went into speed, measured against KiCad and FreeCAD on the same computer.

- **Niulang's native engine on Linux.** The Linux Qixi carries OpenCascade 8.0.1 built for the computer, not only for WebAssembly. It gives the same shapes. Opening a big assembly is up to a third faster, and the engine uses about a fifth of the memory it did. Windows and macOS keep the WebAssembly engine for now.
- **Programs start faster.** The Qixi server, the `zhinu` command and the MCP bridge start from pre-built code. The server is ready with less than half the work it did; a `zhinu` command starts in a fraction of a second.
- **Pages load faster.** Each app loads about half as much code before its first screen. Other windows load their code when you first open them (a window whose code can't load says so and offers to try again).
- **Zhinü opens the cell first**, then the side panels, so a big design shows sooner. Switching cells takes about a third of the work.
- **Niulang opens an item in one request**, with every level of a nested assembly (sub-assemblies used to show only their top level). Listing and opening items read only what they need.
- **Feature edits cost about a third** of what they did.
- **The 3D views turn and zoom smoothly**, even with big parts: each part is drawn in one go.
- **3D models come as meshes made once on the server**, so pages no longer download STEP files and the STEP reader for them.
- **Nothing heavy blocks the server.** Opening a big assembly in Niulang no longer holds up everything else.
- **Lighter at rest.** An idle page uses almost no CPU; Niulang's helpers stop after 10 minutes without use; an empty server uses about a third of the memory.
- `kicad-cli`, when installed, no longer rewrites your KiCad settings.

### Fixes

- A board opened again shows its latest layout.
- A STEP file rewritten with the same size (an edit that changes only digits) shows its new shape.
- A Plot strip zoomed right after another keeps its zoom; a table row picked right after another stays picked.
- A window switched to a cell that can't open says why, instead of "Opening…" for good.

### Known limits

- Tested daily on Linux. Each Setup passed a smoke test on GitHub's machine for its system (install, start, simulate, upgrade, connect an AI, uninstall), but the Windows and macOS ones have had little use on real computers yet.
- **Windows and macOS use the WebAssembly engine** for Niulang; only the Linux Qixi carries the native one.
- **Setup and Qixi are unsigned** (no Microsoft or Apple signature, not notarized), so the systems warn on first start. Windows: **More info**, then **Run anyway**. macOS 15 and later: System Settings → Privacy & Security → **Open Anyway**; earlier: right-click → **Open**. [INSTALL.md](INSTALL.md) §2.2 has the steps.
- If an AI app starts Qixi before Qixi was ever opened, Qixi first asks where to keep the designs; the AI's first request then times out. Open Qixi once first, or answer and ask again.
- Without KiCad, parts come from the generic library, your own libraries and datasheets; KiCad's own libraries need KiCad installed.
- Qixi's ngspice leaves out the GPL `table` code model, so the `table2d` and `table3d` models need your own ngspice.
- Niulang is younger than Zhinü. Mesh bodies, AI help with named references, redlining, physics checks and assembly instructions are planned, not built.
- Much of the code was written by AI agents and is labelled that way. The author reviews the design and uses and tests the app by hand a lot; most of the code itself has not been read line by line by a person.

## 0.1.0-alpha.1 (a private pre-release)

The first alpha of Qixi: Zhinü (schematics and boards) and Niulang (mechanical CAD) on one knowledge base. It installs with **Qixi Setup**, one download per system (see [INSTALL.md](INSTALL.md)). Everything here is early. Formats will change, always with a migration.

### Installing: Qixi Setup

- **One download per system:** Windows (`.exe`), macOS for Apple Silicon and for Intel (`.zip`), Linux (`.AppImage`). Setup carries Qixi inside it and installs it for the current user only, with no administrator rights; nothing else is needed (no Node, KiCad or ngspice).
- **Install, upgrade, go back, uninstall.** Setup shows which Qixi is installed and which it carries. Upgrades keep designs, settings and AI connections; going back to an older Qixi warns first when the designs folder is newer. Uninstall removes only what Setup installed and keeps designs and settings unless ticked, and then moves them to the trash.
- **Connect your AI** (Setup's first page): Claude Desktop, Claude Code, Copilot CLI and VS Code (Copilot). Each change to an app's settings is shown first, applied only on your click, with a copy of the file kept. Apps Setup doesn't know, or settings files with comments, get the lines to paste.
- **Extras on request:** Python 3 with numpy and scipy, the command shown before it runs.
- Setup has its own small MCP helper too, so an AI app can look at what is installed and suggest options; it changes nothing but its suggestion.
- The apps aren't signed by Microsoft or Apple yet: Windows asks to confirm the first start; on a Mac the first open of Setup goes through System Settings → Privacy & Security → Open Anyway (macOS 15 and later) or right-click → Open (earlier).

### The installed Qixi

- **The same Qixi as from source:** the Qixi server in a desktop app, with Zhinü and Niulang, one session and both apps' tools for agents. Zhinü opens in the Qixi window; **Open Niulang** (and **Open Zhinü** back) in the key list opens the other app in its own window.
- **One Qixi per person:** opening it again brings the running one to the front. It listens on `localhost:5173` when that port is free (another free port otherwise), so a browser tab on the same computer works too. Web pages from other sites can't reach the session.
- **Designs** go in a folder chosen at first start (`Documents/Qixi` suggested).
- **Qixi's own MCP bridge** comes with it and runs on Qixi's own program, so AI apps need no Node. It finds the running Qixi by itself; if Qixi isn't running, it starts it in the background, and opening Qixi later joins that one. Setup switches each AI app to it ("Switch to Qixi's own bridge").
- **Add-ons:** an installed Qixi starts with the core and Niulang on; the others are turned on in Settings → Add-ons.
- **Its own ngspice** for every system, and Qixi's own icon.

### The suite

- **One Qixi server** serves Zhinü at `/` and Niulang at `/niulang/`, over one knowledge base folder, with one session, one history and one chat with both apps' tools.
- **The knowledge base** is a folder of plain files: projects, cells (anything you design or buy: a board, a part, an assembly, a cable), libraries, chats and production records. It explains itself to people and agents with READMEs. Older folders are migrated when the server first opens them.
- **Knowledge on everything.** Facts, notes, design intent, roles, signal chains, probes (expected readings with their source) and decisions, attached to parts, pins, nets, features and named faces. Each record keeps its history. Facts go out of date when the thing they are about changes.
- **The Knowledge wiki.** Every cell has a wiki: a home page, indexes, a page per part, net, chain or feature, with Talk and History (compare, restore). Pages are made from the records live, never stored.
- **Provenance.** Every change records who made it (a person, or an agent with its model id and provider), when and why. Agent work is marked as AI-made and unverified until a person checks it; people and other models can give verdicts, and a person's is final. Each person can undo their own changes.
- **The workbench.** Windows dock, fold into tabs when space runs out and pop out into their own browser windows; the layout is kept per cell. A Files window with the Workspace (the cells you work on) and the knowledge base. One look across both apps, light and dark.
- **Draw anywhere.** Ink over any window (a schematic, a layout, a 3D view, a PDF, a plot, a text file), kept with the design and shown to the chat. Whiteboards are a view of a cell.
- **Add-ons.** A bare core plus add-ons turned on per knowledge base (Settings → Add-ons, `zhinu features`). An installed Qixi starts with the core and Niulang; from a source checkout every add-on is on.
- **Standalone.** No KiCad, FreeCAD or separate ngspice install is needed. Qixi ships its own ngspice 47 (the program only, without its GPL parts). A check runs every test suite with KiCad, ngspice and FreeCAD hidden.

### AI, optional

- **Works with no model.** Every feature has keys and clicks (press **?**). The chat answers slash commands (`/help`, `/why C1`, `/stale`, `/fit`) with no model.
- **Any provider.** Local models through Ollama or any OpenAI-compatible server, Anthropic, hosted OpenAI-compatible services, or Claude Code as the chat's model (with its own tools, its permission prompts shown as chat cards).
- **MCP bridge.** Any MCP app can drive the live session: look at what you see, highlight, trace signals, edit, simulate, model. It ships with the installed Qixi and starts Qixi when needed. A second MCP server works on a knowledge base folder with no app running (from a source checkout).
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
- **Phones and tablets** (from a source checkout only, not yet in the installed Qixi): Zhinü's own dev server with `ZHINU_LAN=1` pairs a phone over the local network (`/phone` in the chat), and photos from its camera go to the knowledge base.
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

- Tested daily on Linux. Each Setup on the release page passed a smoke test on GitHub's machine for its system (install, start, simulate, upgrade, connect an AI, uninstall), but the Windows and macOS ones have had little use on real computers yet.
- Setup and Qixi are unsigned (no Microsoft or Apple signature, not notarized), so the systems warn on first start.
- If an AI app starts Qixi before Qixi was ever opened, Qixi first asks where to keep the designs; the AI's first request then times out. Open Qixi once first, or answer and ask again.
- No licence chosen yet (0.2.0-beta.1 is AGPL-3.0-or-later).
- Without KiCad, parts come from the generic library, your own libraries and datasheets; KiCad's own libraries need KiCad installed.
- Qixi's ngspice leaves out the GPL `table` code model, so the `table2d` and `table3d` models need your own ngspice.
- Niulang is younger than Zhinü. Mesh bodies, AI help with named references, redlining, physics checks and assembly instructions are planned, not built.
- Much of the code was written by AI agents and is labelled that way. The maintainer reviews the design and uses and tests the app by hand a lot; most of the code itself has not been read line by line by a person.
