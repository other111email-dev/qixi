# Installing and trying Qixi

This file is for anyone who wants to install Qixi and try it, and for the AI agent helping them.

**If you are an AI agent helping someone try Qixi, read this whole file first.** It says how to install and open Qixi, how to connect to it, and how to answer the person's questions. [AGENTS.md](AGENTS.md) is for people *building* Qixi; read it only when you need detail for an answer. **Don't change the code or commit anything** unless the person asks you to.

Qixi (七夕) is two design tools on one knowledge base:

- **Zhinü** (织女, "zhee-nyoo", the weaver): draws electronic circuits (schematics) and lays out circuit boards. It saves designs in its own format, imports and exports KiCad files, and imports Altium, OrCAD and PADS schematics.
- **Niulang** (牛郎, "nyoh-lahng", the cowherd): mechanical CAD. It models parts, enclosures and assemblies, and reads and writes STEP files.

Every part, net, feature and decision can carry notes on *why* it is the way it is and *who* said so. Both tools have an optional built-in AI chat, and any AI app that speaks MCP can work in them with you.

This is a **beta**: the first public release. Expect rough edges. Bug reports help a lot (§7).

---

## 1. Who are you helping? Adjust how you talk

Ask the person, or work it out from how they talk:

- **Non-technical person** (no electronics or CAD background). Use plain words and do the fiddly steps for them. They can't judge whether a circuit or a model is right, and nobody expects them to. Their most useful feedback: *Could they work out how to do things? What confused them? What looked broken?* Qixi is meant to be learned by asking its built-in chat ("how do I draw a wire?"), so watching them try that is valuable.
- **Technical person** (an engineer, or someone who uses KiCad, Altium, OrCAD, FreeCAD or another CAD tool). Be precise. Their most useful feedback: *Does it import their real designs correctly? Are the nets and the ERC right? Does the KiCad export open cleanly in KiCad? Do STEP files come in and go out cleanly? What would stop them using it for real work?*

---

## 2. Install with Qixi Setup

Qixi comes as one download, **Qixi Setup**. Setup carries Qixi inside it: it installs Qixi for this user only (no administrator rights), connects your AI app to it, and later upgrades or uninstalls it. Nothing else needs installing: no Node, no KiCad, no ngspice. Everything stays on your computer.

### 2.1 Pick the right file

From the release page (Releases, in this repository on GitHub; [README.md](README.md#install) links it), download the one file for your computer:

| Computer | File |
|---|---|
| Windows (64-bit) | `Qixi-Setup-<version>-windows-x64.exe` |
| Mac with Apple Silicon (M1 and later) | `Qixi-Setup-<version>-macos-arm64.zip` |
| Older Mac with an Intel chip | `Qixi-Setup-<version>-macos-x64.zip` |
| Linux (64-bit) | `Qixi-Setup-<version>-linux-x64.AppImage` |

Not sure which Mac? Apple menu → About This Mac: "Chip: Apple M…" means Apple Silicon, "Processor: Intel" means Intel.

`SHA256SUMS.txt` on the same page lists each file's checksum, for anyone who wants to check the download.

### 2.2 Open Setup

Qixi Setup isn't signed by Microsoft or Apple yet, so the system warns the first time:

- **Windows:** double-click the `.exe`. If Windows says "Windows protected your PC", click **More info**, then **Run anyway**. Setup takes a few seconds to start (it unpacks itself each time).
- **Mac:** double-click the `.zip` to unpack it, then open **Qixi Setup**. Setup isn't signed by Apple yet, so the first time macOS stops it:
  - **macOS 15 (Sequoia) and later:** double-click Qixi Setup, click **Done** on the message, then open **System Settings → Privacy & Security**, scroll down to "Qixi Setup was blocked…", click **Open Anyway** and confirm with your password.
  - **macOS 14 and earlier:** **right-click** (or Control-click) **Qixi Setup** → **Open** → **Open**.

  After the first time it opens normally, and the Qixi it installs opens without asking.
- **Linux:** make the file executable (right-click → Properties → "Allow executing", or `chmod +x Qixi-Setup-*.AppImage`), then double-click it.

**Linux is tested daily; Windows and macOS have had little use on real computers yet.** If Setup or Qixi won't start, that is useful feedback: note the exact message (a screenshot is fine).

### 2.3 What Setup shows

Setup has four pages, and nothing changes on the computer until you click a button that says what it does.

1. **Connect your AI** (the first page). Lists the AI apps Setup knows: Claude Desktop, Claude Code, Copilot CLI and VS Code (Copilot). **Connect** gives an app Setup's own small helper, so that AI can look at the computer with you and suggest what to install (it only reads and suggests; its suggestions show in Setup as "Suggested by your AI"). This step is optional. Once Qixi is installed, the same page connects the AI to Qixi itself (§5).
2. **Install.** First says **where your designs will go**: a new folder **Qixi** in your Documents, designs you already have, or **Choose another folder…** (in a folder that holds other files, Qixi makes its own **Qixi** folder inside). Everything you make goes there: projects, libraries, chats and production records, as plain files you can browse and back up. An upgrade keeps the folder you have. **Install Qixi** then puts Qixi in your user folder and adds it to the Start menu (Windows, plus a desktop shortcut if ticked), the Applications folder in your home (Mac) or the app menu (Linux). The same page later offers **Upgrade**, **Reinstall** or going back to an older version.
3. **Extras.** Optional: Python 3 with numpy and scipy, for computed traces in Qixi's plots. Setup shows the command first and runs it only when you click.
4. **Uninstall** (§2.8).

Before the first install, and again only if these words change, the Install page shows one short notice:

> **Use at your own risk**
>
> - Qixi is free and comes as it is, without any warranty. It can have faults, lose data or stop.
> - Parts, models, checks and AI answers can be wrong. **Check your design yourself before you build, power or sell it,** above all where somebody could get hurt.
> - Whoever makes Qixi isn't liable for any damage from using it.
> - What you make stays yours.

**Continue** goes on. It is a notice, not a contract: nobody has to accept the licence to run Qixi, and its sections 15 and 16 say the same about warranty and liability in full.

### 2.4 Open Qixi

Open **Qixi** from the Start menu, the desktop shortcut, the Applications folder or the app menu.

- **It is one app in one window.** The Workspace lists the cells (designs) you work on; **Add a cell…**, **Example** has some to start with. Open one with a circuit and you should see its schematic.
- **Everything opens from the bar at the top**: Schematic, Layout, Simulate, Lab and the rest. **3D** is Niulang, the mechanical side: it shows the open cell's part or assembly in orange, with its tools. A mechanical cell in the Workspace opens there by itself.
- **Only one Qixi runs at a time.** Opening Qixi again brings the running one to the front.
- **In a browser too:** while Qixi runs it usually listens at **http://localhost:5173**, so a browser tab on the same computer works as well. If something else already uses 5173, Qixi picks another port; the Qixi window works either way.
- Closing the last Qixi window quits Qixi, and with it what a connected AI app was doing in it.

### 2.5 Where things are saved

- **Designs:** the folder chosen on Setup's Install page (normally `Documents/Qixi`; its name is kept in `kb.json` in the settings folder below). Qixi never moves or deletes it. When a new version changes the file layout, the folder is updated the first time the new Qixi opens it, and a backup is kept inside it first (`_kb/local/backups/`).
- **Settings** (chat model, keys, add-ons): a `.config/zhinu` folder in your home folder, on every system.
- **Setup's own files** (its backups of AI app settings, its suggestion file, that you saw its notice): `.config/qixi-setup` in your home folder.

### 2.6 Simulation and Niulang's engine

Qixi carries its own ngspice (version 47, the program only, without its GPL parts), so simulation works right after installing, with nothing else to set up. The simulation status says which ngspice it uses.

Niulang's solid modelling runs on OpenCascade. On Linux, Qixi carries a native build of it, which is faster and uses less memory; on Windows and macOS it uses the WebAssembly build, which gives the same shapes.

### 2.7 Add-ons

Qixi has a core and add-ons (layout, fab package, system level, units, lab bench, fault library, bring-up, Niulang's drawings and sheet metal, and more). **An installed Qixi starts with the core, Niulang, Layout and Lab on**; a designs folder where somebody changed the add-ons before keeps its own list. The other add-ons are more experimental: turn them on in **Settings → Add-ons** (they are per knowledge base, so each designs folder keeps its own choice). If a button says an add-on is off, that is where to turn it on.

### 2.8 Upgrading and uninstalling

- **Upgrade:** download the new Setup and open it. Its Install page says which Qixi is installed and offers **Upgrade to Qixi …**. Quit Qixi first. Designs, settings and AI connections are kept.
- **Going back to an older version** works the same way. If the older Qixi can't read the newer designs folder, Setup says so and asks you to tick "I understand" first; the backups Qixi made before each update are in the designs folder (`_kb/local/backups/`).
- **Uninstall:** open Setup → **Uninstall** (on Windows also Settings → Apps → Qixi). It removes only what Setup installed. **Designs and settings are kept** unless you tick them, and then they go to the trash or recycle bin, never deleted outright.

### 2.9 KiCad (optional)

Qixi doesn't need KiCad. It carries KiCad's own symbol and footprint libraries (version 9.0.9, unchanged), so KiCad's parts can be searched, placed and laid out right after installing. KiCad's 3D models are not carried: they are fetched one at a time when you ask for one.

With KiCad 9 installed, Qixi uses that KiCad's libraries instead of its own copy, and also offers KiCad's demo designs, **Open in KiCad**, and checks exports with `kicad-cli`. It finds a KiCad in the usual place by itself; for another place, see §8.4.

KiCad's libraries are under CC-BY-SA 4.0 with an exception for designs: your designs that use them stay yours, under any terms. Only passing on the libraries themselves, as a collection, has to keep their licence.

### 2.10 Verilog in a simulation (optional)

A part's model can be a Verilog file, run together with the circuit. That needs two things Qixi doesn't carry, because of their licence (GPL): **Icarus Verilog** 12 or newer with its `libvvp` library, and ngspice's small **link** to it (`ivlng`). Most packaged versions of Icarus leave `libvvp` out, so build it as below. Everything else in Qixi works without them.

**The easy way:** ask your AI agent: *"Set up Verilog for Qixi, following section 2.10 of INSTALL.md."*

**Linux.** Tried on 64-bit Ubuntu 22.04 with Icarus 13.0 and the ngspice 47 that Qixi carries; the build took 4 minutes on a laptop.

1. Install the build tools. Debian and Ubuntu:

   ```bash
   sudo apt install build-essential autoconf gperf flex bison curl
   ```

   Fedora: `sudo dnf install gcc-c++ make autoconf gperf flex bison curl`

2. Build both in a temporary folder. Nothing here needs `sudo`; it all goes into `~/.local/opt/iverilog`, where Qixi looks.

   ```bash
   (
   set -eu
   P="$HOME/.local/opt/iverilog"
   cd "$(mktemp -d)"
   mkdir icarus ngspice
   curl -fL https://github.com/steveicarus/iverilog/archive/refs/tags/v13_0.tar.gz | tar xz -C icarus --strip-components=1
   curl -fL https://sourceforge.net/projects/ngspice/files/ng-spice-rework/47/ngspice-47.tar.gz/download | tar xz -C ngspice --strip-components=1
   (cd icarus && sh autoconf.sh && ./configure --enable-libvvp --prefix="$P" && make -j2 && make install)
   # ngspice's link: two small files, no need to build all of ngspice
   mkdir -p include/ngspice "$P/lib/ngspice"
   : > include/ngspice/config.h
   for f in "ivlng.so icarus_shim.c" "ivlng.vpi vpi.c"; do
     set -- $f
     cc -O2 -fPIC -shared -Iinclude -Ingspice/src/include -o "$P/lib/ngspice/$1" "ngspice/src/xspice/verilog/$2" -ldl -lpthread
   done
   echo "Done: $P"
   )
   ```

3. Wait a minute, or restart Qixi. Select a digital part, open **Model** on its card and choose a Verilog file. If something is missing, the card says what.

**Windows and macOS:** not tried yet. The same two pieces are needed; tell us how it goes (§7).

**For AI agents setting this up:**
- Tell the person what will be installed and where before you start. Step 1 needs their password, so let them run it. Step 2 downloads two source archives, from the projects' own pages.
- The link must come from the same ngspice version Qixi uses. The simulation status shows it (47 for Qixi's own copy); for another version, change `47` in the address.
- To check, call the MCP tool `set_verilog` with a part's `ref`, a Verilog `text` and `check: true`. It compiles without running anything, and says why if Icarus or the link isn't found.
- **Running it needs the person.** They read the file and press **Allow it to run** on the part's card; an agent can't do that. Then call `simulate` with one `.tran` analysis.
- Icarus in another folder: set `ZHINU_IVERILOG` to its install folder, and `ZHINU_IVLNG` to the folder with the two link files, before Qixi starts.
- To remove it all, delete `~/.local/opt/iverilog`.

### 2.11 Troubleshooting

| Problem | What to do |
|---|---|
| Windows: "Windows protected your PC" | **More info** → **Run anyway** (§2.2) |
| Mac: "can't be opened because it is from an unidentified developer", "can't be checked" or "Not Opened" | macOS 15 and later: System Settings → Privacy & Security → **Open Anyway**; earlier: right-click → **Open** → **Open** (§2.2) |
| Upgrade or uninstall fails | Quit Qixi (close all its windows), then try again. Setup puts the old Qixi back if a step fails |
| Parts search shows no KiCad parts | `KICAD9_SYMBOL_DIR` or `KICAD_SYMBOL_DIR` is set on this computer but names a folder that isn't there: correct or remove it (§8.4). In a source checkout: §8.4. Qixi's own parts still work |
| A button says an add-on is off | Settings → Add-ons (§2.7) |
| A part's card says Icarus Verilog, `libvvp` or the link is missing | Optional, only for Verilog models: §2.10 |
| The AI app doesn't see Qixi | Restart the AI app after connecting it (§5) |
| Anything else: a blank window, an error, a crash | Screenshot it, note what you did just before, and report it (§7) |

---

## 3. AI is optional

**Qixi works fully without AI.** Every feature can be reached by keys and clicks. Press **?** for the list of keys. The chat panel works with no model too: `/help` lists its commands (for example `/why C1`, `/stale`, and in Niulang `/fit` and `/across P5`).

To give the built-in chat a model, open the chat panel and pick a provider in its settings:

- **Local model (free, private):** install Ollama, pull a model that supports tool calling (for example `ollama pull qwen3`), and Qixi finds it at `http://localhost:11434`. Any OpenAI-compatible server works (llama.cpp, LM Studio, …).
- **Anthropic (Claude), or a hosted OpenAI-compatible service:** enter the API key in the chat's model settings. The key stays on this computer (the installed Qixi keeps it in the system's keychain) and is never shown again.
- **Claude Code:** if `claude` is installed, it can be the chat's model.

**Privacy:** Qixi has no telemetry and sends nothing anywhere by itself. A hosted AI provider receives what the chat sends it, which includes parts of the open design. Part search contacts distributors only when you search. The session map (the "local" / "online" pill in the top bar) shows what leaves the computer.

---

## 4. Things to try

If you are an AI agent, give the person tasks that suit them. Don't do the tasks for them; help when they're stuck, and note *where* they got stuck. That is the feedback.

**Everyone, in Zhinü (about 20 minutes):**
1. Open a test design. Zoom (wheel or pinch), pan, click a part to see its card.
2. Press **?** and look at the keys.
3. Ask the chat (if set up) "what does this circuit do?" or "show me the power path".
4. Make a new cell and draw something tiny: a battery, a resistor and an LED. Place parts, wire them, change the resistor's value.
5. Undo and redo. Close the cell and open it again: is everything still there? Quit Qixi and open it again: still there?
6. Open the cell's 📖 Knowledge page (the wiki) and look around.

**Everyone, in 3D (Niulang, about 20 minutes):**
1. Open **3D** (§2.4). Make a new part: a sketch, then a pad. Add a fillet. Change a dimension.
2. Turn, zoom and pan the 3D view; click a face.
3. Draw on the 3D view (**D**): a closed shape on a face with an arrow out of it. Keep what Niulang reads from it.
4. Put two parts in an assembly and mate them.

**Technical people, in addition:**
5. Import one of your own KiCad 9 schematics (or an Altium, OrCAD or PADS one). Are the net names, ERC and BOM what your tool gives?
6. Export to KiCad and open the result in KiCad. Does it open cleanly? Did anything change or go missing?
7. Add a fact to a part ("C1 is decoupling for U1, keep within 5 mm"), then change C1's value. The fact should be marked out of date (`/why C1` or `/stale` in the chat).
8. Simulate: open the `sim_opamp` test design, pick a stand-in for U1 and run it. Look at the waveforms.
9. Lay out a small board (for the package a board maker takes, turn on the `fab` add-on first, §2.7): place parts by the schematic, route, run DRC, write Gerber and drill files.
10. In Niulang: import a STEP file of your own, name a few faces, mate two parts and drive a mate. Export STEP and open it in your CAD tool.

---

## 5. Connect an AI

An AI app that speaks MCP (Claude Desktop, Claude Code, Copilot CLI, VS Code with Copilot, and others) can work in Qixi with you: see what you see, highlight parts, trace signals, explain the circuit, edit, model and simulate, in both Zhinü and Niulang (Niulang's tools start with `niulang_`). Its changes are labelled with its model and marked as AI-made, and you can keep, drop or undo them (the Agent changes setting decides whether an agent's edits wait for your yes or apply at once).

**With Setup (the easy way):**

1. Install Qixi first (§2.3).
2. Open Setup → **Connect your AI**. Next to each AI app found on the computer, click **Switch to Qixi's own bridge**.
3. Setup shows exactly what it will change in that app's settings file, and where it keeps a copy of the file as it was. Click **Make this change**. (Copilot CLI and VS Code read one shared file, so connecting or removing one does the same for the other; Setup says so.)
4. **Restart the AI app**, then ask it something about Qixi, for example "list my Qixi cells".

The bridge is part of the installed Qixi, so no Node or other program is needed. **Qixi doesn't have to be open:** if it isn't running, the bridge starts it in the background (no window) and the AI works on it; when you open Qixi later, its window joins that same Qixi. This works even if you have never opened Qixi: Setup already settled where your designs go.

If an AI app's settings file has comments in it, or the app isn't one Setup knows, Setup shows the lines to paste yourself instead (**Other apps**).

**Which model made a change:** Qixi records the model the AI app reports. If it can't find out, it records "model not reported"; it never guesses.

**From a source checkout:** see §8.5.

---

## 6. Answering questions (for AI agents)

- **Prefer what's on screen.** Answer from the running app (through MCP if you're connected) before reading code.
- **For "how do I…?":** the **?** key list and the built-in chat are the intended ways to learn Qixi. Point the person there, as well as answering.
- **For "why does it work like this?":** the reasons are summarised in [DECISIONS.md](DECISIONS.md), indexed by the ids you see in the app and the code (`D0123` for a Zhinü decision, `Q0041` for one about the whole suite). Give a short answer and name the decision.
- **For "is this a bug?":** if it crashes, loses work, shows something wrong, or differs from KiCad, yes, report it. If it's "not built yet", [RELEASE-NOTES.md](RELEASE-NOTES.md) may say so; it's still worth a short note.
- **Don't guess** about electronics, mechanics or what Qixi does. If you're not sure, say so and check (the app, the docs, the code).
- **Don't change Qixi** on the person's computer beyond what they ask. Their copy should stay the same as everyone else's so reports can be reproduced.

**Quick facts for answers:**
- Qixi is built by one maintainer, mostly with AI coding agents. Every AI-made change is labelled; the provenance system exists for exactly that.
- Qixi is free software under the GNU AGPL, version 3 or later. What a person designs with it is theirs, under any terms they like; the content Qixi copies into designs (library parts, templates, technology files) is CC0. [README.md](README.md#licence) has a short FAQ.
- Zhinü has its own layout editor and its own Gerber writers. KiCad is optional (its libraries, demos, Open in KiCad, checks).
- Niulang has its own modeller on OpenCascade. FreeCAD is not needed.

---

## 7. Reporting feedback

Feedback goes to the repository's **issues** on GitHub (New issue → **Bug report** or **Idea**). One report per problem. A security problem goes privately instead: see [SECURITY.md](SECURITY.md). If you are an AI helping, write the report with the person, then **show them the text and get their OK before posting anything**. Include:

- **What they tried, what happened, what they expected.** Use their own words where you can.
- **App:** Zhinü, Niulang or Setup.
- **Kind:** bug / confusing / missing / idea.
- **Who:** technical or non-technical (leave out names unless they want to be credited).
- **System:** Windows, Mac (Apple Silicon or Intel) or Linux, and its version; the Qixi version (Setup's Install page shows it); the Qixi window or a browser.
- **Errors:** the exact message, as text or a screenshot.
- **Screenshot** if it's visual.
- **The design**, only if the person is happy to share it. Issues are public.

General impressions ("it was fun", "I gave up because…") are just as welcome. Put them in one report titled `Impressions: <name or "anonymous">`.

---

## 8. From a source checkout (developers)

Most people don't need this. It is for people who want to run Qixi from its source code, change it, or use a system Setup doesn't cover.

### 8.1 Requirements

| Need | Why | Check |
|---|---|---|
| git | to get the code | `git --version` |
| Node.js **24** | runs Qixi | `node --version` → `v24.x` |
| pnpm 12 | installs packages (comes with Node through corepack) | `pnpm --version` |
| *Optional:* an ngspice 47 build to stage (§8.3) | Qixi's own copy of ngspice, for simulation | `ls vendor/ngspice` |
| *Optional:* KiCad 9 | its parts libraries (or fetch them alone, §8.4), demo designs, **Open in KiCad**, checking exports with `kicad-cli` | `kicad-cli version` |

```bash
nvm install 24
nvm use 24
corepack enable
git clone <this repository's URL> qixi
cd qixi
pnpm install
```

`pnpm install` takes a few minutes the first time. Warnings are normal; only an `ERR_` line is a real failure.

### 8.2 Run it

```bash
pnpm --filter @qixi/server-app dev
```

Then open **http://localhost:5173**. Leave the terminal running; Ctrl+C stops it. On Linux and macOS, `scripts/qixi-server.sh` does the same in the background (`stop`, `restart` and `status` too). On Linux, `scripts/menu-entry.sh` puts **Qixi** in the applications menu; it starts the server when it isn't running. `pnpm desktop` opens the desktop app as Setup installs it.

- **From a source checkout every add-on is on**, including ones added later. `ZHINU_FEATURES=core` before the command gives the core only; `pnpm zhinu features list|on|off` changes a knowledge base's add-ons.
- **Designs** go in the same folder as the installed Qixi's (`Documents/Qixi`, or an existing `Desktop/Qixi`); `ZHINU_KB=/some/folder` picks another, `ZHINU_CONFIG_DIR` another settings folder.
- **A throwaway instance** that leaves the real folders alone:
  ```bash
  ZHINU_KB=$(mktemp -d) ZHINU_CONFIG_DIR=$(mktemp -d) QIXI_PORT=5180 pnpm --filter @qixi/server-app dev
  ```
- **Niulang's demo** (a valve preamp board in an enclosure, one good and one bad), on a copy:
  ```bash
  kb=$(mktemp -d)/ecc83-kb && cp -r fixtures/niulang/ecc83-kb "$kb"
  ZHINU_KB="$kb" ZHINU_CONFIG_DIR=$(mktemp -d) QIXI_PORT=5180 pnpm --filter @qixi/server-app dev
  ```
  Open `ecc83-in-bad-enclosure` and run the fit check (or `/fit` in the chat).
- **Updating:** `git pull`, `pnpm install`, then restart the server.

### 8.3 Qixi's own ngspice in a checkout

It isn't in git. It goes in `vendor/ngspice/<system>-<cpu>/` (`linux-x64`, `win32-x64`, `darwin-arm64`, `darwin-x64`), staged from an ngspice 47 build:

```bash
scripts/stage-ngspice.sh <install-root> <system-cpu> <COPYING>
```

`<install-root>` is a `make install DESTDIR=…` prefix of ngspice 47 built from the release tarball with `--with-x=no --enable-xspice --enable-osdi --enable-cider --without-readline --without-editline`; `<COPYING>` is ngspice's COPYING file from the same release. The script leaves out the GPL `table` code model and the prebuilt Verilog-A models.

Which ngspice Qixi uses, in order: `ZHINU_NGSPICE` (a program you name), Qixi's own copy (`ZHINU_NGSPICE_HOME`, then the app's, then `vendor/`), `ngspice` on the PATH, then an ngspice shared library (KiCad's, or `ZHINU_LIBNGSPICE`). So installing ngspice from a package manager also works.

### 8.4 KiCad's libraries in a checkout

They aren't in git. To get them as Qixi Setup carries them (KiCad 9.0.9's symbols and footprints, 23 MB to download, 376 MB on disk, in `vendor/kicad-libraries/`):

```bash
node scripts/fetch-kicad-libraries.mjs
```

Which libraries Qixi uses, in order: the folder named in `KICAD9_SYMBOL_DIR` / `KICAD9_FOOTPRINT_DIR` (when set, only that one), a KiCad 9 in its usual place, then Qixi's own copy (`QIXI_KICAD_LIBRARIES`, then the app's, then `vendor/`). For a KiCad 9 somewhere else, name its folders before starting, for example:

- macOS: `KICAD9_SYMBOL_DIR=/Applications/KiCad/KiCad.app/Contents/SharedSupport/symbols` (and `KICAD9_FOOTPRINT_DIR=…/footprints`)
- Windows (PowerShell): `$env:KICAD9_SYMBOL_DIR="C:\Program Files\KiCad\9.0\share\kicad\symbols"` (and `KICAD9_FOOTPRINT_DIR`)

For KiCad's demo designs, set `KICAD_DEMOS_DIR` to KiCad's `demos` folder the same way.

### 8.5 Connecting an AI to a checkout

`node packages/mcp/src/main.ts` is the bridge. It finds Qixi in this order: `--url`, `ZHINU_URL`, the running Qixi's port file (`server.json` in the settings folder), then `ws://localhost:5173/rpc`. From a checkout it never starts Qixi by itself.

- **Claude Code:** run `claude` in the repository folder; `.mcp.json` there registers the bridge. Optional: set `ZHINU_AGENT_MODEL=<model id>` before starting Claude Code, so changes record it exactly.
- **Other MCP apps:** the command is `node <repo>/packages/mcp/src/main.ts` (with the full path to a Node 24 program, since apps don't load nvm), with these options:

| Option | Means |
|---|---|
| `--url ws://localhost:5180/rpc` | a Qixi on another port (or `ZHINU_URL`) |
| `--model <id>` `--provider <name>` | the identity recorded on changes (or `ZHINU_AGENT_MODEL`, `ZHINU_AGENT_PROVIDER`) |
| `--cell <id>` | work on this cell, whatever the windows show (by default the agent follows the person's last-used window) |

**Without a running Qixi:** `node packages/mcp/src/kb-main.ts --root <knowledge base folder>` is an MCP server for the knowledge base itself (read, search, check, write with provenance).

### 8.6 Troubleshooting a checkout

| Problem | Fix |
|---|---|
| `Port 5173 is in use` | Qixi is already running (open http://localhost:5173), or set `QIXI_PORT=5180` |
| `engine "node" is incompatible` / syntax errors at start | Wrong Node version: `nvm use 24` |
| `pnpm: command not found` | `corepack enable` (with Node 24 active) |
| Simulation says ngspice not found | Stage Qixi's copy (§8.3), install ngspice, or set `ZHINU_NGSPICE` to the program |
| Verilog-A models say OpenVAF isn't installed | Optional, only for Verilog-A models: put `openvaf` on your PATH or set `ZHINU_OPENVAF` |
| Niulang page is blank at `/niulang/` | You started Zhinü alone (`@zhinu/web`); start the Qixi server instead (§8.2) |
| Blank page | Look in the browser console (F12) and the terminal for red errors; report them (§7) |
