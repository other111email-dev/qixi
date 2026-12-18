/**
 * Tests only: the files a new knowledge base started with at kbSchemaVersion 5 (before Qixi Q0005), so the older
 * migrations' tests start from what those knowledge bases really had.
 */
import { CHAT_README, KB_CONFIG_PATH, PRODUCTION_README, PROJECT_OWNERSHIP_RULE, PROJECTS_README, type KbConfig } from "@zhinu/kb";
import { OLD_LIBRARIES_READMES } from "./libraries-technologies-v6.ts";
const LIBRARIES_README = OLD_LIBRARIES_READMES[0]!;

export function newKbFilesV5(name: string): Record<string, string> {
  const config: KbConfig = { format: "zhinu-kb", kbSchemaVersion: 5, name };
  return {
    [KB_CONFIG_PATH]: JSON.stringify(config, null, 2) + "\n",
    "_kb/README.md": `# ${name}: about this knowledge base

This folder is a knowledge base: ordinary files, organised in folders, connected into a graph by
ids, \`about\` fields and links (Zhinü D0108). Anyone can browse it in a file manager.

## Map
Describe the top folders here, one line each, and keep it short; each folder has its own README.

## Conventions
Write this knowledge base's own conventions in \`_kb/conventions.md\` (naming, what goes where).
`,
    "_kb/ownership.md": `---
id: kb-ownership
kind: ownership
# warn: writes go through and problems are reported. block: writes with problems are refused.
# An experiment (Zhinü D0108 §6); decide from \`zhinu kb metrics\` after real use.
mode: warn
rules:
${PROJECT_OWNERSHIP_RULE}  - kinds: [fact, expected, role, behaviour, failure, equation, group, sim-result, fault, kept, kept-snapshot]
    home: ["projects/**/knowledge/**"]
    owner: design engineering
  - kinds: [unit]
    home: ["production/units/*/record.md"]
    owner: production
  - kinds: [rework, repair, diagnosis, bring-up-result]
    home: ["production/units/**"]
    owner: whoever worked on the unit
  - kinds: [capture, reading]
    home: ["production/units/**", "lab/captures/**", "lab/readings.jsonl"]
    owner: whoever measured (on a unit when there is one)
  - kinds: [instrument]
    home: ["lab/instruments/*"]
    owner: lab
  - kinds: [datasheet, manual]
    home: ["projects/**/released/**"]
    owner: product management
---
# Ownership: one home per kind of information

Each kind of information is written once, in its home (the table above), and linked from
everywhere else. The engine checks this on every write through it and on every \`zhinu kb check\`.

Write here why each home is where it is, and the edge cases (e.g. "calibration notes go with the
instrument, not the measurement, because …"), so agents and people can apply the rules with judgment.
`,
    "projects/README.md": PROJECTS_README,
    "libraries/README.md": LIBRARIES_README,
    "production/README.md": PRODUCTION_README,
    "chat/README.md": CHAT_README,
    "AGENTS.md": `# Agents: how to work in this knowledge base

1. Read \`_kb/README.md\` (the map) and the README of each folder on your way down.
2. This knowledge base's own conventions are in \`_kb/conventions.md\` (if present), and where each
   kind of information lives is in \`_kb/ownership.md\`.
3. How ids, \`about\`, links and the index work: run \`zhinu kb guide\`, or read the MCP server's
   instructions if you are connected through \`zhinu-kb-mcp\`.
4. Write nodes with \`zhinu kb write\` (or the kb_write MCP tool) so they are checked as you write;
   after changing files directly, run \`zhinu kb check .\` and fix what it reports.
`,
  };
}
