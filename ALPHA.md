# Zhinü alpha: guide for testers and their AI agents

**If you are an AI agent helping someone try Zhinü, read this whole file first.** It tells you how to install and run Zhinü, and how to answer the tester's questions. `AGENTS.md` and `docs/` are for people *building* Zhinü. Read them only if you need detail for an answer, and **don't change the code or commit anything** unless the tester asks you to.

Zhinü (织女, "zhee-nyoo", the weaver girl of the Chinese star legend) is a schematic editor: a program for drawing electronic circuits. It saves designs in its own format and can import and export KiCad files (KiCad is a free circuit-design suite). It has a knowledge layer, so every part, net and decision can carry notes on *why* it is the way it is and *who* said so. It also has an optional built-in AI chat that can explain the circuit and edit it.

This is an **early private alpha** (November 2026). Expect rough edges. Bug reports are the whole point.

---

## 1. Who is this tester? Adjust how you talk

Ask the tester, or work it out from how they talk:

- **Non-technical tester** (family, friends, no electronics background). Use plain words and don't make them type commands; run the commands yourself. They can't judge whether a circuit is right, and nobody expects them to. Their most useful feedback is: *Could they work out how to do things? What confused them? What looked broken?* Zhinü is meant to be learned by asking its built-in chat ("how do I draw a wire?"), so watching them try that is valuable.
- **Technical tester** (an engineer, or someone who uses KiCad, Altium or OrCAD). Be precise. Their most useful feedback is: *Does it import their real designs correctly? Are the nets and the ERC right? Does the KiCad export open cleanly in KiCad? What would stop them using it for real work?*

---

## 2. Install

Zhinü runs from source for now; there's no installer yet. Everything stays on the tester's computer.

**Supported:** Linux (tested daily). **macOS and Windows: untested in this alpha.** They should work for the web app. If something fails there, that is useful feedback: write down the exact error.

### 2.1 Requirements

| Need | Why | Check |
|---|---|---|
| git | to download the code | `git --version` |
| Node.js **24** | runs Zhinü | `node --version` → `v24.x` |
| pnpm 12 | installs packages (comes with Node through corepack) | `pnpm --version` |
| Access to the private GitHub repo | the code | the tester got an invite from Ben |
| *Optional:* KiCad 9 | KiCad's parts libraries (symbols, footprints) beyond Zhinü's generic parts, KiCad's demo designs, checking exports with `kicad-cli`, and on Linux its ngspice library for simulation. **Zhinü works without it**: drawing with generic parts, checks, export, layout and fab files, datasheets and knowledge; whatever needs KiCad says so | `kicad-cli version` |

Install Node 24 with nvm (Linux/macOS) or nvm-windows / the official installer (Windows), then turn on pnpm:

```bash
nvm install 24
nvm use 24
corepack enable
```

### 2.2 Get the code and install

```bash
git clone <repo URL from Ben's invite> zhinu
cd zhinu
pnpm install
```

`pnpm install` takes a few minutes the first time. Warnings are normal; only an `ERR_` line is a real failure.

### 2.3 Run it

**Web app (simplest, all platforms):**

```bash
pnpm --filter @zhinu/web dev
```

Then open **http://localhost:5173** in a browser (Chrome, Edge or Firefox). Leave the terminal running while you use Zhinü; Ctrl+C stops it.

**Desktop app (Linux; macOS probably works):**

```bash
pnpm desktop
```

This opens Zhinü in its own window. On Windows, run `pnpm --filter @zhinu/web build`, then `apps\zhinu\desktop\node_modules\.bin\electron apps/zhinu/desktop` (untested).

**Check that it works:** the page shows a list of designs, including test designs and, if KiCad is installed, KiCad's demo projects. Open one and you should see a schematic.

### 2.4 Where things are saved

- Designs autosave to the knowledge base folder: **`~/Desktop/Qixi`** if you have one, else an older **`~/Desktop/Zhinu Designs`** (used where it is), else **`~/Documents/Qixi`** (the desktop app asks at first run). To use another folder, set `ZHINU_KB=/some/folder` before starting (`ZHINU_WORKSPACE`, its old name, works too). `scripts/tidy-desktop.sh` renames an old `~/Desktop/Zhinu Designs` to `~/Desktop/Qixi` and puts old backups and links into `~/Desktop/Qixi_backup` (prints its plan; `--apply` to do it; Q0004).
- Settings (chat model, hotkeys, add-ons): `~/.config/zhinu/`.
- **Just trying things?** Start a throwaway instance that leaves the real folders alone:
  ```bash
  ZHINU_KB=$(mktemp -d) ZHINU_CONFIG_DIR=$(mktemp -d) pnpm --filter @zhinu/web dev --port 5180
  ```
  Then open http://localhost:5180.

### 2.5 KiCad on macOS and Windows

On Linux, Zhinü finds KiCad's parts in `/usr/share/kicad/symbols`. On other systems, point it at KiCad's symbols folder before starting:

- macOS: `KICAD_SYMBOL_DIR=/Applications/KiCad/KiCad.app/Contents/SharedSupport/symbols`
- Windows (PowerShell): `$env:KICAD_SYMBOL_DIR="C:\Program Files\KiCad\9.0\share\kicad\symbols"`

For the KiCad demo designs, set `KICAD_DEMOS_DIR` to KiCad's `demos` folder in the same way.

### 2.6 Updating to a newer alpha

```bash
git pull
pnpm install
```

Then restart the server. Designs in the workspace folder are kept.

### 2.7 Troubleshooting

| Problem | Fix |
|---|---|
| `Port 5173 is in use` | Zhinü is already running (open http://localhost:5173), or use `--port 5180` |
| `engine "node" is incompatible` / syntax errors on startup | Wrong Node version: `nvm use 24` |
| `pnpm: command not found` | `corepack enable` (with Node 24 active) |
| Parts search shows no KiCad parts | Run `node scripts/fetch-kicad-libraries.mjs` (KiCad's symbols and footprints without KiCad), install KiCad, or set `KICAD_SYMBOL_DIR` (§2.5) |
| Simulation says ngspice not found | Install KiCad 9 (it includes ngspice) or ngspice itself; or set `ZHINU_LIBNGSPICE` to the `libngspice` file |
| Verilog-A models say OpenVAF isn't installed, or ngspice can't load the compiled model | Optional, only for Verilog-A models. Put `openvaf` on your PATH or set `ZHINU_OPENVAF` to it. KiCad 9's ngspice 43 needs an OSDI 0.3 build (OpenVAF 23.5 / OpenVAF-Reloaded `osdi_0.3`); ngspice 44+ takes any |
| Blank page | Look in the browser console (F12) and the terminal for red errors; report them (§6) |
| `git clone` asks for a password / says not found | Accept the GitHub invite first; use `gh auth login` or an SSH key |

---

## 3. AI chat (optional)

**Zhinü works fully without AI.** Every feature can be reached by hotkeys and clicking. Press **?** for the list. Chat is an add-on helper.

To use the built-in chat, open the chat panel and pick a provider in its settings:

- **Local model (free, private):** install [Ollama](https://ollama.com), run `ollama pull qwen3` (or another model that supports tool calling), and Zhinü finds it at `http://localhost:11434`. Any OpenAI-compatible server works (llama.cpp, LM Studio…).
- **Anthropic (Claude):** set `ANTHROPIC_API_KEY` in the environment before starting the server.
- **Hosted OpenAI-compatible service:** set `ZHINU_OPENAI_API_KEY` and give the URL in the chat settings.
- **Claude Code:** if `claude` is installed, it can be the chat's model.

**Agents outside the app:** a coding agent such as Claude Code, run in this folder, can drive the live session through Zhinü's MCP server (`.mcp.json` registers it; it connects to `ws://localhost:5173/rpc`, so the web app must be running). That lets you, the agent, look at what the tester sees: highlight parts, trace signals, explain the circuit.

**Privacy:** Zhinü has no telemetry and sends nothing anywhere by itself. A hosted AI provider (Anthropic, OpenAI…) receives what the chat sends it, which includes parts of the open design. Part search contacts distributors only when you search.

---

## 4. Things to try

Give the tester tasks that suit them. Don't do the tasks for them; help when they're stuck, and note *where* they got stuck. That is the feedback.

**Everyone (about 20 minutes):**
1. Open a demo design. Zoom (wheel or pinch), pan, click a part to see its details.
2. Press **?** and look at the hotkeys.
3. Ask the chat (if set up) "what does this circuit do?" or "show me the power path".
4. Make a new design and draw something tiny: a battery, a resistor and an LED. Place parts, connect them with wires, change the resistor's value.
5. Undo and redo. Close the design and open it again: is everything still there?

**Technical testers, in addition:**
6. Import one of your own KiCad 9 schematics. Are the net names, ERC and BOM what KiCad gives?
7. Export to KiCad and open the result in KiCad. Does it open cleanly? Did anything change or go missing?
8. Add a fact to a part ("C1 is decoupling for U1, keep within 5 mm"), then change C1's value. It should be marked out of date (type `/why C1` or `/stale` in the chat; `/help` lists the chat commands, which need no model).
9. Optional: simulate (needs ngspice). Open the `sim_opamp` test design, pick a stand-in for U1, and run it.
10. Optional add-ons: `pnpm zhinu features list` shows them. They're off by default; they're more experimental.

You can check the import of a KiCad file yourself with `pnpm zhinu check <file.kicad_sch>`, which compares Zhinü's nets with `kicad-cli`.

---

## 5. Answering the tester's questions

- **Prefer what's on screen.** Answer from the running app (through MCP if you're connected) before reading code.
- **For "how do I…?":** the **?** hotkey list and the built-in chat are the intended ways to learn Zhinü. Point the tester there, as well as answering.
- **For "why does it work like this?":** the reasons are recorded in `apps/zhinu/docs/decisions/` (one file per decision) and `apps/zhinu/docs/PLAN.md`. Search them (`grep -ri <topic> docs/decisions`) and give a short answer that links to the record.
- **For "is this a bug?":** if it crashes, loses work, shows something wrong, or differs from KiCad, yes, report it. If it's "not built yet", `apps/zhinu/docs/PLAN.md` usually says so. It's still worth a short note if the tester missed it.
- **Don't guess** about electronics or about what Zhinü does. If you're not sure, say so and check (the app, the docs, the code).
- **Don't fix Zhinü's code** in the tester's copy unless they ask. Their copy should stay the same as everyone else's so reports can be reproduced.

**Quick facts for answers:**
- Built by Ben, mostly with AI coding agents. Every AI-made change is labelled; there's a provenance system for exactly that.
- Open source is planned; the license isn't chosen yet. **Please don't share the code or the repo outside the invited testers.**
- Pronounced "zhee-nyoo". Named after 织女, the weaver: it weaves the circuit and the knowledge about it together.
- Zhinü has its own layout editor (an add-on) and its own Gerber writers; KiCad is optional (export, its libraries, checks). Without KiCad, simulation needs ngspice installed on its own (bundling it is planned).

---

## 6. Reporting feedback

Feedback goes to **GitHub Issues** on the private repo. One issue per problem. Help the tester write it, then **show them the text and get their OK before posting** (with `gh issue create` or in the browser). Include:

- **What they tried, what happened, what they expected.** Use their own words where you can.
- **Kind:** bug / confusing / missing / idea.
- **Who:** technical or non-technical tester (useful context; leave out names unless they want to be credited).
- **System:** OS, browser or desktop app, `node --version`, the commit (`git rev-parse --short HEAD`).
- **Errors:** red lines from the terminal or the browser console (F12). Paste them as text.
- **Screenshot** if it's visual.
- **The design file**, only if the tester is happy to share it.

General impressions ("it was fun", "I gave up because…") are just as welcome. Put them in one issue titled `Impressions: <name or "anonymous">`.
