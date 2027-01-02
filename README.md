# 七夕 Qixi

Qixi is a suite of two design tools that share one knowledge base:

- **织女 Zhinü** ("zhee-nyoo", the weaver): a schematic and PCB layout editor.
- **牛郎 Niulang** ("nyoh-lahng", the cowherd): mechanical CAD for the parts, enclosures and assemblies the boards go in.

The names come from the festival on which the weaver girl and the cowherd meet. In Qixi, the knowledge base is the bridge between the two tools.

Qixi is **AI-native**: any AI app can work in it with you, and every change records who made it. But it **works fully offline and without AI**: everything you do by hand needs no model and no network.

**Status: beta (0.2.0-beta.2).** Expect rough edges, missing pieces and file format changes (each one comes with a migration). See [RELEASE-NOTES.md](RELEASE-NOTES.md) for what is in it.

## What each tool does today

**Zhinü** draws and checks schematics, imports and exports KiCad, imports Altium, OrCAD and PADS schematics, and has its own layout editor with design rule checks and Gerber and drill output. It runs simulations with ngspice and shows the waveforms. Add-ons cover system-level designs (boards and cables as blocks), units by serial number, a lab bench for instruments, fault tables (FMEA), and bring-up and diagnosis.

**Niulang** models parts from sketches and features on exact geometry (OpenCascade), imports and exports STEP, and builds assemblies with mates, motion and clash checks. It also has sheet metal, 2D drawings, cable routes and a check that a Zhinü board fits its enclosure. It is younger than Zhinü.

Both tools are one app, served by one Qixi server (`/niulang/` is Niulang's own page, from before). They work on the same knowledge base folder and share one session, one history and one chat. The installed Qixi is that same server in a desktop app.

## Key ideas

- **A knowledge base, not just files.** A product lives in one folder of plain files (JSON, JSONL, Markdown, STEP). Every part, net, feature and decision can carry notes on *why* it is that way and *who* said so. A wiki view shows it all per cell.
- **One command API.** The UI never changes a design directly. Every change is a command, and the same commands are open to scripts, the command line and AI agents.
- **Provenance on every change.** Each command, fact and proposal records who made it (a person, or an agent with its model id), when and why. Agent work is labelled as AI-made and unverified until a person checks it. A person's verdict is final.
- **AI is optional.** Everything a person does by hand works with no model and no network. If you want AI, any provider works, including local open-weight models.
- **Offline first.** No account, no telemetry, nothing sent anywhere unless you ask (a part search, a hosted AI model).
- **Standalone.** Qixi does not need KiCad, FreeCAD or a separate ngspice install. It ships its own ngspice and KiCad's symbol and footprint libraries. KiCad, when installed, adds its demo designs and checks.

## Install

Download **Qixi Setup** for your computer (Windows, Mac or Linux) from the [release page](https://github.com/other111email-dev/qixi/releases) and open it. Setup installs Qixi for you (no administrator rights, no Node, KiCad or ngspice needed) and can connect your AI app to it. [INSTALL.md](INSTALL.md) has the steps: which file to pick, opening it the first time (the Setups aren't signed yet), where your designs go, connecting an AI and sending feedback. An AI agent can follow it too: ask yours to *"read INSTALL.md, then help me install and try Qixi"*.

Qixi opens as a desktop app, one window for both: **3D** in the bar at the top is Niulang. While it runs, a browser tab at http://localhost:5173 works too.

Developers can also run it from a source checkout (Node 24 and pnpm, [INSTALL.md §8](INSTALL.md#8-from-a-source-checkout-developers)).

## Let your AI drive it

Qixi has its own MCP bridge, so any AI app that speaks MCP (Claude Desktop, Claude Code, Copilot CLI, VS Code with Copilot and others) can work in the running app with you: look at what you see, highlight parts, trace signals, edit, model and simulate, in Zhinü and Niulang. Setup connects it with one click per app and shows the change first; if Qixi isn't open, the bridge starts it in the background. Its changes are labelled with its model id and show up for you to keep or drop. Details in [INSTALL.md](INSTALL.md#5-connect-an-ai).

The app also has its own chat panel. It works with no model at all (slash commands such as `/help`), with a local model (Ollama or any OpenAI-compatible server), or with a hosted one.

## Read more

| File | For |
|---|---|
| [INSTALL.md](INSTALL.md) | Installing with Setup, trying Qixi, reporting problems |
| [RELEASE-NOTES.md](RELEASE-NOTES.md) | What is in this release |
| [ARCHITECTURE.md](ARCHITECTURE.md) | How the code is laid out: packages, the session, add-ons |
| [FORMATS.md](FORMATS.md) | The knowledge base on disk and the file formats |
| [DECISIONS.md](DECISIONS.md) | Why things are the way they are; what the `D0123` / `Q0041` ids in code and UI refer to |
| [AGENTS.md](AGENTS.md) | Rules and commands for people and AI agents working on the code |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Issues and ideas; pull requests aren't taken yet |
| [SECURITY.md](SECURITY.md) | Reporting a security problem privately |
| [NOTICE.md](NOTICE.md), [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) | Qixi's licence in short; what others made that Qixi includes |
| [apps/niulang/README.md](apps/niulang/README.md) | Niulang in more detail |

## Use at your own risk

- Qixi is free and comes as it is, without any warranty. It can have faults, lose data or stop.
- Parts, models, checks and AI answers can be wrong. **Check your design yourself before you build, power or sell it,** above all where somebody could get hurt.
- Whoever makes Qixi isn't liable for any damage from using it.
- What you make stays yours.

<details><summary>Why?</summary>

Volunteers are the lifeblood of Qixi and are the ones who keep it free and open source for everyone. They can't check your design, don't know where it will be used, and couldn't pay if something burned. A wrong number in a datasheet, a model or an AI's answer looks just like a right one, so the last check has to be yours.

</details>

This is a notice, not a contract: see [Licence](#licence), and sections 15 and 16 of [LICENSE](LICENSE) for warranty and liability in full.

## Licence

Copyright (C) 2026 Ben <370136257+other111email-dev@users.noreply.github.com>

Qixi is free software under the **GNU Affero General Public License, version 3 or later** (AGPL-3.0-or-later). The full text is in [LICENSE](LICENSE); [NOTICE.md](NOTICE.md) says the rest in short.

- **Your designs are yours.** What you make with Qixi (schematics, boards, parts, enclosures, knowledge bases, exports, fab files) is not covered by Qixi's licence. Use it under any terms you like.
- **Shipped content is CC0-1.0.** The library parts, templates, technology files and other content Qixi copies into your designs are under CC0-1.0 (no conditions at all), so they can go into any design. [NOTICE.md](NOTICE.md) lists what that covers. Third-party content keeps its own licence ([THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)).

### Questions

**Can I use Qixi in my company, to design products?**
Yes, with no obligations. Using Qixi, at home or in a company, asks nothing of you, and the products you design are yours.

**Can I change Qixi?**
Yes. If you give a changed Qixi to others, or let others use it over a network, you share your changed source with them under the same licence.

**Can I sell what I design with it?**
Yes. Your designs are yours (above).
