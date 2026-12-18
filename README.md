# 七夕 Qixi

Qixi is a suite of two design tools that share one knowledge base:

- **织女 Zhinü** ("zhee-nyoo", the weaver): a schematic and PCB layout editor.
- **牛郎 Niulang** ("nyoh-lahng", the cowherd): mechanical CAD for the parts, enclosures and assemblies the boards go in.

The names come from the festival on which the weaver girl and the cowherd meet. In Qixi, the knowledge base is the bridge between the two tools.

**Status: early alpha (0.1.0-alpha.1, unreleased).** Expect rough edges, missing pieces and file format changes (each one comes with a migration). See [RELEASE-NOTES.md](RELEASE-NOTES.md) for what is in it.

## What each tool does today

**Zhinü** draws and checks schematics, imports and exports KiCad, imports Altium, OrCAD and PADS schematics, and has its own layout editor with design rule checks and Gerber and drill output. It runs simulations with ngspice and shows the waveforms. Add-ons cover system-level designs (boards and cables as blocks), units by serial number, a lab bench for instruments, fault tables (FMEA), and bring-up and diagnosis.

**Niulang** models parts from sketches and features on exact geometry (OpenCascade, in WebAssembly), imports and exports STEP, and builds assemblies with mates, motion and clash checks. It also has sheet metal, 2D drawings, cable routes and a check that a Zhinü board fits its enclosure. It is younger than Zhinü.

Both tools run in one Qixi server: Zhinü at `/`, Niulang at `/niulang/`. They work on the same knowledge base folder and share one session, one history and one chat. The installed Qixi is that same server in a desktop app.

## Key ideas

- **A knowledge base, not just files.** A product lives in one folder of plain files (JSON, JSONL, Markdown, STEP). Every part, net, feature and decision can carry notes on *why* it is that way and *who* said so. A wiki view shows it all per cell.
- **One command API.** The UI never changes a design directly. Every change is a command, and the same commands are open to scripts, the command line and AI agents.
- **Provenance on every change.** Each command, fact and proposal records who made it (a person, or an agent with its model id), when and why. Agent work is labelled as AI-made and unverified until a person checks it. A person's verdict is final.
- **AI is optional.** Everything a person does by hand works with no model and no network. If you want AI, any provider works, including local open-weight models.
- **Offline first.** No account, no telemetry, nothing sent anywhere unless you ask (a part search, a hosted AI model).
- **Standalone.** Qixi does not need KiCad, FreeCAD or a separate ngspice install. It ships its own ngspice. KiCad, when installed, adds its parts libraries and its demo designs.

## Try it

Download **Qixi Setup** for your computer (Windows, Mac or Linux) from the release page and open it. Setup installs Qixi for you (no administrator rights, no Node, KiCad or ngspice needed) and can connect your AI app to it. [ALPHA.md](ALPHA.md) has the steps: which file to pick, opening it the first time, where your designs go, connecting an AI and sending feedback. An AI agent can follow it too: ask yours to *"read ALPHA.md, then help me install and try Qixi"*.

Qixi opens as a desktop app: Zhinü in the Qixi window, Niulang in a window of its own, both on the same designs. While it runs, a browser tab at http://localhost:5173 works too.

Developers can also run it from a source checkout (Node 24 and pnpm, [ALPHA.md §8](ALPHA.md#8-from-a-source-checkout-developers)).

## Let your AI drive it

Qixi has its own MCP bridge, so any AI app that speaks MCP (Claude Desktop, Claude Code, Copilot CLI, VS Code with Copilot and others) can work in the running app with you: look at what you see, highlight parts, trace signals, edit, model and simulate, in Zhinü and Niulang. Setup connects it with one click per app and shows the change first; if Qixi isn't open, the bridge starts it in the background. Its changes are labelled with its model id and show up for you to keep or drop. Details in [ALPHA.md](ALPHA.md#5-connect-an-ai).

The app also has its own chat panel. It works with no model at all (slash commands such as `/help`), with a local model (Ollama or any OpenAI-compatible server), or with a hosted one.

## Read more

| File | For |
|---|---|
| [ALPHA.md](ALPHA.md) | Installing with Setup, running and testing the alpha |
| [RELEASE-NOTES.md](RELEASE-NOTES.md) | What is in this release |
| [ARCHITECTURE.md](ARCHITECTURE.md) | How the code is laid out: packages, the session, add-ons |
| [FORMATS.md](FORMATS.md) | The knowledge base on disk and the file formats |
| [DECISIONS.md](DECISIONS.md) | Why things are the way they are; what the `D0123` / `Q0041` ids in code and UI refer to |
| [AGENTS.md](AGENTS.md) | Rules and commands for contributors, people and AI agents |
| [apps/niulang/README.md](apps/niulang/README.md) | Niulang in more detail |

## Licence

Not decided yet. Until a licence is chosen, all rights are reserved. Qixi is meant to become open source. Every dependency is already checked against a list of allowed free and open-source licences.
