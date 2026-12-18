# Qixi alpha: guide for testers and their AI agents

**If you are an AI agent helping someone try Qixi, read this whole file first.** It says how to install and run Qixi, how to connect to it, and how to answer the tester's questions. [AGENTS.md](AGENTS.md) is for people *building* Qixi; read it only when you need detail for an answer. **Don't change the code or commit anything** unless the tester asks you to.

Qixi (七夕) is two design tools on one knowledge base:

- **Zhinü** (织女, "zhee-nyoo", the weaver): draws electronic circuits (schematics) and lays out circuit boards. It saves designs in its own format, imports and exports KiCad files, and imports Altium, OrCAD and PADS schematics.
- **Niulang** (牛郎, "nyoh-lahng", the cowherd): mechanical CAD. It models parts, enclosures and assemblies, and reads and writes STEP files.

Every part, net, feature and decision can carry notes on *why* it is the way it is and *who* said so. Both tools have an optional built-in AI chat, and any AI app that speaks MCP can drive them.

This is an **early alpha**. Expect rough edges. Bug reports are the whole point.

---

## 1. Who is this tester? Adjust how you talk

Ask the tester, or work it out from how they talk:

- **Non-technical tester** (no electronics or CAD background). Use plain words and run the commands for them. They can't judge whether a circuit or a model is right, and nobody expects them to. Their most useful feedback: *Could they work out how to do things? What confused them? What looked broken?* Qixi is meant to be learned by asking its built-in chat ("how do I draw a wire?"), so watching them try that is valuable.
- **Technical tester** (an engineer, or someone who uses KiCad, Altium, OrCAD, FreeCAD or another CAD tool). Be precise. Their most useful feedback: *Does it import their real designs correctly? Are the nets and the ERC right? Does the KiCad export open cleanly in KiCad? Do STEP files come in and go out cleanly? What would stop them using it for real work?*

---

## 2. Install

For now Qixi runs from a source checkout. An installer is coming (a small app that installs Qixi, can connect it to your AI, and can add extras such as Python with numpy and scipy); it isn't built yet. Everything stays on the tester's computer.

**Supported:** Linux is tested daily. **macOS and Windows are untested in this alpha.** The web app should work there. If something fails, that is useful feedback: write down the exact error.

### 2.1 Requirements

| Need | Why | Check |
|---|---|---|
| git | to get the code | `git --version` |
| Node.js **24** | runs Qixi | `node --version` → `v24.x` |
| pnpm 12 | installs packages (comes with Node through corepack) | `pnpm --version` |
| *Optional:* ngspice 47 build to stage (§2.5) | Qixi's own copy of ngspice, for simulation | `ls vendor/ngspice` |
| *Optional:* KiCad 9 | KiCad's parts libraries (symbols and footprints) beyond Qixi's own, KiCad's demo designs, **Open in KiCad**, checking exports with `kicad-cli` | `kicad-cli version` |

**Qixi does not need KiCad, FreeCAD or a separate ngspice install.** Without KiCad you still have drawing with Qixi's generic parts and your own libraries, parts made from datasheets, checks, layout, Gerber and drill files, KiCad export, simulation (with ngspice staged), Niulang, and all of the knowledge base. Anything that needs KiCad says so plainly.

Install Node 24 with nvm (Linux, macOS) or nvm-windows or the official installer (Windows), then turn on pnpm:

```bash
nvm install 24
nvm use 24
corepack enable
```

### 2.2 Get the code and install

```bash
git clone <repository URL> qixi
cd qixi
pnpm install
```

`pnpm install` takes a few minutes the first time. Warnings are normal; only an `ERR_` line is a real failure.

### 2.3 Run it

**Both apps, on the Qixi server (all platforms):**

```bash
pnpm --filter @qixi/server-app dev
```

Then open **http://localhost:5173** for Zhinü and **http://localhost:5173/niulang/** for Niulang, in Chrome, Edge or Firefox. Both work on the same knowledge base folder and share one session, so a change made in one shows in the other. Leave the terminal running while you use Qixi; Ctrl+C stops it.

On Linux and macOS, `scripts/qixi-server.sh` does the same in the background and opens the browser (`stop`, `restart` and `status` too). `scripts/niulang-desktop.sh` opens Niulang instead.

**Zhinü alone (lighter, for quick tries):**

```bash
pnpm --filter @zhinu/web dev
```

**Desktop app (Linux; macOS probably works):**

```bash
pnpm desktop
```

This opens Zhinü in its own window. At first start it asks where to keep your designs. On Windows, run `pnpm --filter @zhinu/web build`, then `apps\zhinu\desktop\node_modules\.bin\electron apps/zhinu/desktop` (untested).

**Check that it works:** Zhinü's page shows a list of cells, including test designs and, if KiCad is installed, KiCad's demo projects. Open one and you should see a schematic. Niulang's page opens with the Files window on the Workspace tab.

### 2.4 Where things are saved

- **Designs:** one knowledge base folder. A new one is `~/Documents/Qixi`; an existing `~/Desktop/Qixi` is used if it is there. To use another folder, set `ZHINU_KB=/some/folder` before starting.
- **Settings** (chat model, hotkeys, add-ons): `~/.config/zhinu/` (or `ZHINU_CONFIG_DIR`).
- **Just trying things?** Start a throwaway instance that leaves the real folders alone:
  ```bash
  ZHINU_KB=$(mktemp -d) ZHINU_CONFIG_DIR=$(mktemp -d) QIXI_PORT=5180 pnpm --filter @qixi/server-app dev
  ```
  Then open http://localhost:5180 (and http://localhost:5180/niulang/).
- **Niulang's demo** (a valve preamp board in an enclosure, one good and one bad): copy it first, so the copy in the repo stays clean:
  ```bash
  kb=$(mktemp -d)/ecc83-kb && cp -r fixtures/niulang/ecc83-kb "$kb"
  ZHINU_KB="$kb" ZHINU_CONFIG_DIR=$(mktemp -d) QIXI_PORT=5180 pnpm --filter @qixi/server-app dev
  ```

Qixi never moves or deletes your folder. When a new version changes the file layout, the folder is migrated the first time the server opens it; back it up before updating if it holds work you care about.

### 2.5 Simulation: Qixi's own ngspice

Qixi ships its own ngspice (version 47, the program only, no GPL parts), so simulation needs no KiCad, no ngspice install and no Python. The installer will include it. **In a source checkout it isn't in git**: it goes in `vendor/ngspice/<system>-<cpu>/` (`linux-x64`, `win32-x64`, `darwin-arm64`, `darwin-x64`), staged by a script from an ngspice build:

```bash
scripts/stage-ngspice.sh <install-root> <system-cpu> <COPYING>
```

- `<install-root>`: a folder with `bin/`, `lib/ngspice/` and `share/ngspice/`. On Windows, the `Spice64` folder from the official ngspice 47 download. On Linux and macOS, a `make install DESTDIR=…` prefix of ngspice 47 built from the release tarball with `--with-x=no --enable-xspice --enable-osdi --enable-cider --without-readline --without-editline`.
- `<COPYING>`: ngspice's COPYING file from the same release.

The script leaves out the GPL `table` code model (so the `table2d` and `table3d` models need your own ngspice) and the prebuilt Verilog-A models.

Which ngspice Qixi uses, in order: `ZHINU_NGSPICE` (a program you name), Qixi's own copy (`ZHINU_NGSPICE_HOME`, then the app's, then `vendor/`), `ngspice` on the PATH, then an ngspice shared library (KiCad's, or `ZHINU_LIBNGSPICE`). The simulation status says which one it found. So if you'd rather not stage a copy, installing ngspice from your package manager also works.

### 2.6 Add-ons

Qixi has a core and add-ons (layout, fab package, system level, units, lab bench, fault library, bring-up, Niulang's drawings and sheet metal, and more). **From a source checkout every add-on is on**, including ones added later. Installed copies will start with the core only. To narrow a checkout down:

```bash
pnpm zhinu features list            # which add-ons exist and which are on
pnpm zhinu features off <id> <kb>   # turn one off in a knowledge base
ZHINU_FEATURES=core pnpm --filter @qixi/server-app dev   # the core only, for a knowledge base with no setting of its own
```

The Features page in the app does the same.

### 2.7 KiCad on macOS and Windows

On Linux, Qixi finds KiCad's parts in `/usr/share/kicad`. On other systems, point it at KiCad's folders before starting:

- macOS: `KICAD9_SYMBOL_DIR=/Applications/KiCad/KiCad.app/Contents/SharedSupport/symbols` (and `KICAD9_FOOTPRINT_DIR=…/footprints`)
- Windows (PowerShell): `$env:KICAD9_SYMBOL_DIR="C:\Program Files\KiCad\9.0\share\kicad\symbols"` (and `KICAD9_FOOTPRINT_DIR`)

For KiCad's demo designs, set `KICAD_DEMOS_DIR` to KiCad's `demos` folder in the same way.

### 2.8 Updating

```bash
git pull
pnpm install
```

Then restart the server (it loads its code only at start). Designs in the knowledge base folder are kept.

### 2.9 Troubleshooting

| Problem | Fix |
|---|---|
| `Port 5173 is in use` | Qixi is already running (open http://localhost:5173), or set `QIXI_PORT=5180` |
| `engine "node" is incompatible` / syntax errors at start | Wrong Node version: `nvm use 24` |
| `pnpm: command not found` | `corepack enable` (with Node 24 active) |
| Parts search shows no KiCad parts | KiCad isn't installed, or set `KICAD9_SYMBOL_DIR` (§2.7). Qixi's own parts still work |
| Simulation says ngspice not found | Stage Qixi's copy (§2.5), install ngspice, or set `ZHINU_NGSPICE` to the program |
| Verilog-A models say OpenVAF isn't installed | Optional, only for Verilog-A models: put `openvaf` on your PATH or set `ZHINU_OPENVAF` |
| Niulang page is blank at `/niulang/` | You started Zhinü alone (`@zhinu/web`); start the Qixi server instead (§2.3) |
| Blank page | Look in the browser console (F12) and the terminal for red errors; report them (§7) |

---

## 3. AI is optional

**Qixi works fully without AI.** Every feature can be reached by keys and clicks. Press **?** for the list of keys. The chat panel works with no model too: `/help` lists its commands (for example `/why C1`, `/stale`, and in Niulang `/fit` and `/across P5`).

To give the built-in chat a model, open the chat panel and pick a provider in its settings:

- **Local model (free, private):** install Ollama, pull a model that supports tool calling (for example `ollama pull qwen3`), and Qixi finds it at `http://localhost:11434`. Any OpenAI-compatible server works (llama.cpp, LM Studio, …).
- **Anthropic (Claude):** set `ANTHROPIC_API_KEY` in the environment before starting the server.
- **Hosted OpenAI-compatible service:** set `ZHINU_OPENAI_API_KEY` and give the URL in the chat settings.
- **Claude Code:** if `claude` is installed, it can be the chat's model.

**Privacy:** Qixi has no telemetry and sends nothing anywhere by itself. A hosted AI provider receives what the chat sends it, which includes parts of the open design. Part search contacts distributors only when you search. The session map (the "local" / "online" pill in the top bar) shows what leaves the computer.

---

## 4. Things to try

Give the tester tasks that suit them. Don't do the tasks for them; help when they're stuck, and note *where* they got stuck. That is the feedback.

**Everyone, in Zhinü (about 20 minutes):**
1. Open a demo design. Zoom (wheel or pinch), pan, click a part to see its card.
2. Press **?** and look at the keys.
3. Ask the chat (if set up) "what does this circuit do?" or "show me the power path".
4. Make a new cell and draw something tiny: a battery, a resistor and an LED. Place parts, wire them, change the resistor's value.
5. Undo and redo. Close the cell and open it again: is everything still there?
6. Open the cell's 📖 Knowledge page (the wiki) and look around.

**Everyone, in Niulang (about 20 minutes, on the demo from §2.4):**
1. Open the `ecc83-in-enclosure` assembly. Turn, zoom and pan the 3D view; click a face.
2. Open `ecc83-in-bad-enclosure` and run the fit check (or type `/fit` in the chat). What does it say is wrong?
3. Make a new part: a sketch, then a pad. Add a fillet. Change a dimension.
4. Draw on the 3D view (**D**): a closed shape on a face with an arrow out of it. Keep what Niulang reads from it.

**Technical testers, in addition:**
5. Import one of your own KiCad 9 schematics (or an Altium, OrCAD or PADS one). Are the net names, ERC and BOM what your tool gives?
6. Export to KiCad and open the result in KiCad. Does it open cleanly? Did anything change or go missing? (`pnpm zhinu check <file.kicad_sch>` compares Zhinü's nets with `kicad-cli`.)
7. Add a fact to a part ("C1 is decoupling for U1, keep within 5 mm"), then change C1's value. The fact should be marked out of date (`/why C1` or `/stale` in the chat).
8. Simulate: open the `sim_opamp` test design, pick a stand-in for U1 and run it. Look at the waveforms.
9. Lay out a small board: place parts by the schematic, route, run DRC, write Gerber and drill files.
10. In Niulang: import a STEP file of your own, name a few faces, mate two parts and drive a mate. Export STEP and open it in your CAD tool.

---

## 5. Connect an AI

Qixi's MCP server (`packages/mcp/src/main.ts`) connects an AI app to the **running** Qixi session at `ws://localhost:5173/rpc`, so the server must be running first. The AI then sees what the tester sees and can highlight parts, trace signals, explain the circuit, edit, model and simulate, in both Zhinü and Niulang (Niulang's tools start with `niulang_`). Its changes are labelled with its model id and marked as AI-made, and the person can keep, drop or undo them (the Agent changes setting decides whether an agent's edits wait for a yes or apply at once).

**Claude Code:** run `claude` in the repository folder. `.mcp.json` there registers the bridge as `zhinu`. Optional: set `ZHINU_AGENT_MODEL=<model id>` before starting Claude Code, so changes record it exactly (otherwise Qixi reads it from Claude Code's session log, or marks it "model not reported"; it never guesses).

**Claude Desktop:** add the bridge to its config file (`claude_desktop_config.json`; Settings › Developer › Edit Config):

```json
{
  "mcpServers": {
    "qixi": {
      "command": "/full/path/to/node",
      "args": ["/full/path/to/qixi/packages/mcp/src/main.ts"],
      "env": { "ZHINU_URL": "ws://localhost:5173/rpc" }
    }
  }
}
```

Use the full path to a Node **24** program (`which node` after `nvm use 24`), since Claude Desktop doesn't load nvm. Restart Claude Desktop after editing.

**Other MCP apps:** any app that starts stdio MCP servers works the same way: the command is `node <repo>/packages/mcp/src/main.ts`, with these options:

| Option | Means |
|---|---|
| `--url ws://localhost:5180/rpc` | another port (or `ZHINU_URL`) |
| `--model <id>` `--provider <name>` | the identity recorded on changes (or `ZHINU_AGENT_MODEL`, `ZHINU_AGENT_PROVIDER`) |
| `--cell <id>` | work on this cell, whatever the windows show (by default the agent follows the person's last-used window) |

**Without a running app:** `node packages/mcp/src/kb-main.ts --root <knowledge base folder>` is an MCP server for the knowledge base itself (read, search, check, write with provenance), with no Qixi session needed.

---

## 6. Answering the tester's questions

- **Prefer what's on screen.** Answer from the running app (through MCP if you're connected) before reading code.
- **For "how do I…?":** the **?** key list and the built-in chat are the intended ways to learn Qixi. Point the tester there, as well as answering.
- **For "why does it work like this?":** the reasons are summarised in [DECISIONS.md](DECISIONS.md), indexed by the ids you see in the app and the code (`D0123` for a Zhinü decision, `Q0041` for one about the whole suite). Give a short answer and name the decision.
- **For "is this a bug?":** if it crashes, loses work, shows something wrong, or differs from KiCad, yes, report it. If it's "not built yet", [RELEASE-NOTES.md](RELEASE-NOTES.md) may say so; it's still worth a short note.
- **Don't guess** about electronics, mechanics or what Qixi does. If you're not sure, say so and check (the app, the docs, the code).
- **Don't fix Qixi's code** in the tester's copy unless they ask. Their copy should stay the same as everyone else's so reports can be reproduced.

**Quick facts for answers:**
- Qixi is built by one maintainer, mostly with AI coding agents. Every AI-made change is labelled; the provenance system exists for exactly that.
- Open source is planned; the licence isn't chosen yet, so all rights are reserved for now.
- Zhinü has its own layout editor and its own Gerber writers. KiCad is optional (its libraries, demos, Open in KiCad, checks).
- Niulang has its own modeller on OpenCascade. FreeCAD is not needed; it is used only as a reference when building Niulang.

---

## 7. Reporting feedback

Feedback goes to the repository's **issues** (or however the maintainer asked you to send it). One issue per problem. Help the tester write it, then **show them the text and get their OK before posting**. Include:

- **What they tried, what happened, what they expected.** Use their own words where you can.
- **App:** Zhinü or Niulang.
- **Kind:** bug / confusing / missing / idea.
- **Who:** technical or non-technical tester (leave out names unless they want to be credited).
- **System:** OS, browser or desktop app, `node --version`, the commit (`git rev-parse --short HEAD`).
- **Errors:** red lines from the terminal or the browser console (F12), pasted as text.
- **Screenshot** if it's visual.
- **The design**, only if the tester is happy to share it.

General impressions ("it was fun", "I gave up because…") are just as welcome. Put them in one issue titled `Impressions: <name or "anonymous">`.
