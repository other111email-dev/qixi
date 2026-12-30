# AGENTS.md: how to work on Qixi

> **Helping someone install or try Qixi (install, run, questions, feedback)?** Read [INSTALL.md](INSTALL.md) instead. This file is for people and AI agents changing Qixi's code.

This repository is the 七夕 Qixi suite: **织女 Zhinü** (schematic and PCB layout, `apps/zhinu` and most of `packages/`) and **牛郎 Niulang** (mechanical CAD, `apps/niulang` and the `niulang-*` / `kb-niulang` packages), served together by the Qixi server (`apps/qixi`). This file applies to the whole repository. Working on Niulang, read [apps/niulang/AGENTS.md](apps/niulang/AGENTS.md) too. Shared code lives in Zhinü's packages (and `packages/ui`, `packages/workbench`, `packages/step`) until Niulang needs it.

Qixi is built the same way we want people to design with it: every meaningful decision is recorded with why it was made, linked to what it affects, and kept current. Most code is written by AI agents and reviewed by the maintainer.

## Start here

| Read | For |
|---|---|
| [README.md](README.md) | What Qixi is |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Packages, the session and command API, add-ons, workers |
| [FORMATS.md](FORMATS.md) | The knowledge base on disk, file formats, schema versions and migrations |
| [DECISIONS.md](DECISIONS.md) | Why things are the way they are. Ids like `D0123` (Zhinü), `Q0041` (the suite) and "Niulang D0005" in code comments are indexed there |
| [RELEASE-NOTES.md](RELEASE-NOTES.md) | What is in the current release |

Before proposing a change that goes against an existing decision, read that decision in [DECISIONS.md](DECISIONS.md). If you still disagree, propose a new decision that replaces it (see *Outside contributions* below). Don't quietly work around it.

## Hard rules

1. **The core works offline and without AI.** Editing, viewing, checks, running simulations, opening and viewing plots, exporting, and everything a person does by hand must never need a network connection or a model. AI is an add-on helper; the built-in chat must still answer its slash commands with no model. Only power features whose whole point is to work without a person (for example turning a picture of a schematic into a schematic) may need a model. Those must work with any provider, including local open-weight models, and must say in their description that they need one.
2. **Free and open-source dependencies only.** Every new dependency (library, tool, font, data set) must be under a licence on the allow list: MIT, ISC, BSD-2-Clause, BSD-3-Clause, Apache-2.0, MPL-2.0, LGPL (only used as a separate library), EPL-2.0 (only when dual-licensed with GPL), the Unlicense, BSL-1.0, Unicode-3.0, Apache-2.0 WITH LLVM-exception, and CC-BY-SA 4.0, CC0 or OFL for data, fonts and assets; in build tools only (never shipped), also BlueOak-1.0.0, Python-2.0, WTFPL and 0BSD. Avoid "open core" packages whose useful parts are paid, source-available licences (BUSL, SSPL, Commons Clause), and anything that requires telemetry. GPL programs (such as `kicad-cli`) may be used only for development and tests, or as an optional separate program the person installs; they are never linked or shipped. KiCad's libraries and 3D models (CC-BY-SA 4.0 with the design exception) are read from the person's own KiCad install or fetched on demand with a record of where they came from. Check licences with `pnpm licenses list` and say in the PR what you checked.
3. **One command API.** The UI never changes a design directly. Every change goes through a command on the session (`packages/core/src/protocol.ts`), and every command a person can give, an agent can give too, through the same API (MCP tools, the CLI, the built-in chat).
4. **Contracts are versioned.** Any change to a file format, the session protocol or another API comes with a `schemaVersion` bump and a migration from the previous version, so older knowledge bases and older clients keep working. Migrations never lose data.
5. **Tests are the safety net.** New behaviour is tested through the command API, not only through the UI. KiCad exports must pass a check with `kicad-cli` (KiCad 9; `tests/kicad-oracle`). Niulang's geometry is checked against FreeCAD (`freecadcmd`) where a check exists.
6. **Provenance on everything.** In product code, every command, fact, proposal, overlay and decision records who made it (a person's handle, or an agent's model id and provider), when, and why. People and models can verify items; an item can carry several verdicts, an agent never verifies its own work, and a person's verdict is final. In this repository, follow the *Provenance* section below.
7. **KiCad behaviour comes from KiCad's source.** Before implementing anything KiCad-compatible (file formats, connectivity, ERC, netlists), read the KiCad source (gitlab.com/kicad/code/kicad, version 9.0.8), cite the file and function in a code comment, and write your own implementation. Never copy KiCad's GPL code. Anything worked out from example files rather than from the source is marked `FITTED` in a comment. The same applies to FreeCAD for Niulang.
8. **Licence: AGPL-3.0-or-later** ([LICENSE](LICENSE), [NOTICE.md](NOTICE.md)); shipped content that Qixi copies into designs is CC0-1.0. Don't add licence headers to files. Keep new dependencies compatible with GPL-3.0 and Apache-2.0 too, so the licence can still change later.

## Developing

```bash
nvm use 24            # Node 24 LTS; pnpm 12 comes through corepack
pnpm install
pnpm check            # type-check + all unit tests
pnpm e2e              # browser tests (Playwright; first: cd tests/e2e && npx playwright install chromium): two workers, then the @perf speed tests alone
pnpm --filter @qixi/server-app dev   # the Qixi server: Zhinü at http://localhost:5173/, Niulang at /niulang/, the session at ws://localhost:5173/rpc
pnpm --filter @zhinu/web dev         # Zhinü alone on http://localhost:5173 (test designs + KiCad demos)
ZHINU_KB=$(mktemp -d) ZHINU_CONFIG_DIR=$(mktemp -d) QIXI_PORT=5180 pnpm --filter @qixi/server-app dev   # throwaway instance for trying edits
scripts/qixi-server.sh [start|stop|restart|status]   # the Qixi server in the background, opens the browser
scripts/menu-entry.sh [--dry-run]   # Linux: one "Qixi" in the applications menu for this checkout; the older zhinu.desktop / niulang.desktop of this checkout go to ~/Desktop/Qixi_backup
pnpm desktop          # the desktop app (Electron), as Setup installs it: the Qixi server (5173 first, else a free port), one window; pnpm desktop:check runs it hidden as a smoke test
scripts/build-setup.sh --release . --no-release --ngspice vendor/ngspice   # Qixi Setup for this system (apps/setup) from this checkout, as the Setup workflow does; scripts/setup-appimage-check.sh <AppImage> installs and checks it on a fake home (Linux)
cd tests/e2e && node desktop/draw-on-page.mjs   # drives the desktop app (a visible window): draw on a web page in the browser tile
scripts/standalone-check.sh    # runs the suites with KiCad, ngspice and FreeCAD hidden (Linux, bubblewrap)
node scripts/fetch-kicad-libraries.mjs   # KiCad's symbols and footprints, pinned (scripts/kicad-libraries.json), into vendor/kicad-libraries/ (see INSTALL.md)
scripts/stage-ngspice.sh <install-root> <system-cpu> <COPYING>   # stage Qixi's own ngspice into vendor/ngspice/ (see INSTALL.md)
node fixtures/kicad/build.ts   # regenerate the KiCad test designs
pnpm zhinu check <file.kicad_sch>   # compare Zhinü's nets with kicad-cli
scripts/fetch-test-designs.sh  # open-source Altium/OrCAD designs for the import tests (into ~/.cache/zhinu/test-designs)
pnpm zhinu import <file.kicad_sch> <dir>   # import into Zhinü's own format
pnpm zhinu log <dir>           # history + provenance summary
pnpm zhinu export <dir> <out>  # write a KiCad project back out
node packages/mcp/src/main.ts --model <id> --provider <name>   # MCP bridge (stdio) into the live session (.mcp.json registers it for Claude Code); Niulang's tools are its niulang_* tools on the same session
# The bridge finds Qixi by --url, ZHINU_URL, the running desktop app's server.json (in the settings folder), then ws://localhost:5173/rpc; run by an installed Qixi it starts that Qixi in the background when none is running.
# Set ZHINU_AGENT_MODEL=<your model id> before starting Claude Code so changes carry it; without it the model is read from Claude Code's session log, else recorded as "model not reported".
node packages/kb-niulang/src/mcp.ts --root <kb>   # Niulang's own MCP server over a knowledge base folder (never writes into fixtures/niulang unless that path is given)
pnpm zhinu kb check <dir> [--all]   # knowledge base engine: links, mentions, READMEs
node packages/mcp/src/kb-main.ts --root <dir>   # the same engine as an MCP server (no session needed)
pnpm zhinu kb write <kb> <path> --node '<json>' [--agent <model>]   # write one node, checked against _kb/ownership.md; metrics: pnpm zhinu kb metrics <kb>
pnpm zhinu system <kb> <cell-dir>   # system netlist one layer up; also `zhinu unit …` (`unit as-built|traveler|scan`) and `zhinu lab …` (`zhinu lab simulate DPO2014B` runs a simulated scope)
pnpm zhinu datasheet read|show|symbol <kb> …   # datasheet → pin table, characteristics, symbol proposal; `zhinu fit <kb> <mpn>` fits a model to it (add-on sim-models)
node fixtures/datasheets/build.ts   # regenerate the test datasheets (made-up parts)
pnpm zhinu tech list|show|copy|import-kicad|refresh|decide|review <kb> …   # technology files (fab and PDK rules as data): shipped in packages/board/src/layout/technologies/, a knowledge base's own in technologies/ at its top (`zhinu tech seed <kb>`)
pnpm zhinu faults <kb> <cell-dir> [--csv out.csv]   # fault library / FMEA of a design: stored in its knowledge/, report printed
pnpm zhinu lab supply <kb> <id> status|set <ch> <V> <A>|on|off <ch>   # supplies, checked against limits; also `zhinu lab console <kb> --path /dev/ttyUSB0 --unit SN`, `zhinu lab ports`, `zhinu lab simulate SUPPLY|DUT`
pnpm zhinu bringup plan <kb> <cell-dir>   # bring-up checklist; `zhinu bringup start|show|record <kb> <serial> …`, `zhinu diagnose start|show|observe|ruleout|confirm <kb> <serial> …`
pnpm zhinu features list|on|off <id> [<kb>]   # which add-ons are on in a knowledge base; the commands above from `system` on need theirs on
pnpm zhinu cell list|table|row|bom|move <kb> …   # cells by id, a cell's table (options, SKUs, variants: <cell>/table.jsonl), moving a cell between projects; `node fixtures/cards/build.ts` rebuilds the cards fixture
pnpm niulang …                 # Niulang's CLI (items, sketches, features, mates, fit, drawings, export; `pnpm niulang` lists them)
ZHINU_FEATURES=core pnpm --filter @qixi/server-app dev   # from a source checkout every add-on is on by default; `core` (or ids) for a narrower server
cd tests/e2e && ZHINU_E2E_FEATURES=core npx playwright test   # the core-only e2e pass: the specs in core-specs.ts (ZHINU_E2E_CORE_ALL=1 for every spec); default is all on
cd tests/e2e && npx playwright test -c niulang/playwright.config.ts   # Niulang's browser tests (own server on 5203, over a throwaway copy of fixtures/niulang/ecc83-kb)
```

- **Portable packages.** `packages/core`, `packages/kicad-io`, `packages/render` and `packages/kb` must run in a browser as well as in Node. Their tsconfig has no Node types, so `fs`, `process` and the like fail the type check; don't add Node types there. `packages/kb` (the knowledge base engine) must also import nothing from the editor packages. `tests/portability` bundles them for the browser and runs them with no Node globals; if it fails with "Portable code imports Node module", move that code to a host package.
- **Hosts.** `packages/server`, `packages/mcp`, `packages/cli`, `apps/zhinu/web`, `apps/niulang` and `apps/qixi` are hosts (Node or browser). The session protocol is in `packages/core/src/protocol.ts`; the client in `client.ts` works with any standard WebSocket.
- **Strippable TypeScript.** Code that Node runs directly (CLI, scripts, the server) must use only TypeScript syntax that can be stripped (`erasableSyntaxOnly` is on): no `enum`, no constructor parameter properties, no `namespace`.
- **Tests that need KiCad.** `tests/kicad-oracle` runs reference tests against `kicad-cli` (KiCad 9) and skips when it isn't installed. Everything else must pass without KiCad, FreeCAD or ngspice installed.
- **Supply-chain guard.** `pnpm-workspace.yaml` sets `minimumReleaseAge` (14 days), so newly published package versions aren't installed. Don't lower it.
- **Type-checking memory.** A repo-wide type check of every package at once can use a lot of memory; `pnpm -r --workspace-concurrency=1 typecheck` checks one package at a time.

## One look for the UI

New panels, tabs and controls reuse the shared styles in `packages/ui/src/style.css` (`@qixi/ui`, shared by Zhinü and Niulang). Colours come only from the theme variables (`--accent`, `--border`, `--bg`, …), which each app sets in `packages/ui/src/palettes/`. Use the rounded `.chip` / `.chip.on` for toggles and choices, `.mini` and `primary` buttons, and the existing input and select styling. Don't bring your own button, toggle or colour CSS. If something new is needed, add it to `style.css` for both apps. Reviews check this.

Other UI rules: words, not icons, on bars, buttons, menus and forms (icons only in tree views such as the Workspace and the feature tree); a few named tools with keys rather than icon rows; showing something (a highlight, a probe, a walkthrough step) never moves the person's view.

## Core or add-on

Qixi ships with a bare core; add-ons are turned on per knowledge base (`zhinu features on <id>`, or the Features page). A new feature says which it is:

- **Zhinü add-on:** a manifest in `packages/core/src/modules.ts` (methods, CLI commands, panels, data paths); its agent tools tagged with `inModule` in `packages/agent/src/tools.ts`; its server handlers in the session's `addonFactories`; its web buttons behind `z.has(id)`.
- **Niulang add-on:** a manifest in `packages/niulang-core/src/modules.ts` (methods, CLI commands, data paths).
- **Tests turn it on:** `process.env.ZHINU_FEATURES = "<id>"` in server tests; e2e specs skip with `test.skip(!addonsOn(id), …)`.

From a source checkout every add-on is on; an installed Qixi and a server start with the core, Niulang, Layout and Lab (when the knowledge base has no setting of its own).

**Connectivity rules learned from KiCad** are written at the top of `packages/core/src/connectivity.ts`, and each has a test design. If you change a rule, a fixture must prove it against `kicad-cli`.

## Provenance

We record **who, when, why, whether an AI was involved, and whether a person verified it**, in the product and in this repository. Unverified AI work is fine, as long as it is labelled honestly.

- **Identities:** people use their handle. Agents use their model id (for example `claude-opus-5-5`), plus the provider when it isn't obvious (for example `qwen3-coder via ollama (local)`).
- **Verification levels** (in product data and decision records): `unverified` (no person has reviewed it; the default for agent work), `acknowledged` (a person approved a larger whole that includes it, without reviewing this item), `verified` (a person reviewed and confirmed this item), `disputed` (a person or a check raised doubts, with a reason).
- **Never claim verification you can't point to.** When unsure, use the lower level. **Praise is not approval:** "nice" or "looks good" doesn't accept or verify anything. If you think a person means approval, ask, and record only a clear yes, quoting it.
- **An agent never verifies its own work**, and never records `accepted`, `rejected` or `deferred` in a person's name without that person's words as evidence.
- **Commits** carry trailers:
  ```
  Agent: <model id, or "none">
  Directed-by: <your handle>
  Human-reviewed: no        # yes only if a person reviewed this diff
  Decisions: D0123, Q0041   # the decisions this change follows or proposes, if any
  ```

## Outside contributions

Issues are welcome. **Pull requests aren't taken yet** ([CONTRIBUTING.md](CONTRIBUTING.md)): for now Qixi has one author. When that changes, this is how a change will be described. The project's decision records, plan and changelog are kept by the maintainers, so you don't edit them directly. Instead:

- **Small fixes and refactors** with no change in behaviour need only a clear commit message with the trailers above.
- **A user-visible change** (a feature, a file format, the API, a dependency) gets a short *Release notes* line in the PR description: what changed, in plain words.
- **A choice someone could reasonably question later** (architecture, a library, a format, a UI approach, scope) gets a **Decision** section in the PR description:
  ```
  ## Decision
  Title: <one line>
  Applies to: <code paths or areas>
  Context: <why a choice was needed>
  Decision: <what you chose>
  Alternatives: <what else you considered, and why not>
  Consequences: <what follows, what it costs>
  Replaces: <decision id, if it goes against an existing one>
  Proposed by: <your handle, or your model id and who directed you>
  ```
  The maintainers file it as a decision record (status `proposed`, `unverified`) and add it to [DECISIONS.md](DECISIONS.md) when they accept it.
- **A format or API change** also says, in the PR, which `schemaVersion` it bumps and how the migration works.
- **New behaviour** comes with tests through the command API.

**Rule of thumb:** if a future contributor (person or agent) might ask "why is it like this?", write the answer down now, in the PR.
