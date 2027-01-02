/** `_kb/kb.json`, which marks a folder as a Zhinü knowledge base (D0108 §1), and the files a new one starts with. */
import { VOCABULARY_PATH, vocabularyText } from "./knowledge.ts";
import type { KbConfig } from "./types.ts";
import { KB_SCHEMA_VERSION } from "./types.ts";
import { CHAT_README, LIBRARIES_README } from "./layout.ts";
import { KB_GITIGNORE } from "./cell-paths.ts";
import { KB_GITATTRIBUTES } from "./jsonl.ts";
import { KB_AGENTS_PART, PROJECTS_README_V22, withZhinuPart } from "./kb-files.ts";

export const KB_CONFIG_PATH = "_kb/kb.json";

/** What a person reads when a knowledge base is newer than their Qixi (Q0111). It names no folder: a page may show it. */
export const newerKbText = (version: number): string =>
  `This knowledge base was last used by a newer Qixi (its format is ${version}, this Qixi knows formats up to ${KB_SCHEMA_VERSION}). Update Qixi to open it. Nothing in it was changed.`;

/** The same for one whose format can't be told. */
export const unreadableKbText = `This knowledge base's own file, ${KB_CONFIG_PATH}, can't be read or doesn't say which format it has, so Qixi doesn't open it. Nothing in it was changed. Often two versions of the file were merged and both are still in it, or another program saved it: put the file right, or take it from a backup.`;

/** Parse kb.json. Throws with a readable message if it isn't one. */
export function readKbConfig(text: string): KbConfig {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch (e) {
    throw new Error(`${KB_CONFIG_PATH} isn't valid JSON: ${(e as Error).message}`);
  }
  const o = (v ?? {}) as Record<string, unknown>;
  if (o.format !== "zhinu-kb") throw new Error(`${KB_CONFIG_PATH}: "format" must be "zhinu-kb"`);
  const version = Number(o.kbSchemaVersion);
  if (!Number.isInteger(version) || version < 1) throw new Error(`${KB_CONFIG_PATH}: "kbSchemaVersion" must be a positive integer`);
  if (version > KB_SCHEMA_VERSION) throw new Error(newerKbText(version));
  const list = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : undefined);
  const ignore = list(o.ignore), zones = list(o.zones);
  return {
    format: "zhinu-kb",
    kbSchemaVersion: version,
    ...(typeof o.name === "string" ? { name: o.name } : {}),
    ...(ignore ? { ignore } : {}),
    ...(zones ? { zones } : {}),
  };
}

/**
 * Files for a new knowledge base. Agent guidance is pointed to, not copied
 * (D0110): the root AGENTS.md says where the knowledge base's own conventions
 * are and how to get the engine's guide, so it can't go stale with Zhinü.
 */
/**
 * The migration steps a knowledge base made today already has (batch 35 r1, batch 34 review k2 #7 / d2 #4): written into
 * a new `kb.json` so the migrations don't run their steps once more on it (nothing to do, but a migration log each, and
 * a step re-run later wouldn't know it was never needed). The ids are kb-host's step lists' (V13_STEPS…V17_STEPS; a
 * kb-host test keeps them in step). Older migrations still look once; their steps have nothing to do on a new base.
 */
export const NEW_KB_STEPS: Readonly<Record<string, readonly string[]>> = {
  kbV13Steps: ["sheet-notes"],
  kbV14Steps: ["library-homes"],
  kbV15Steps: ["drawing-view", "drawing-home"],
  kbV16Steps: ["library-step"],
  kbV17Steps: ["whiteboard-view"],
};

export function newKbFiles(name: string): Record<string, string> {
  const config: KbConfig & Record<string, unknown> = { format: "zhinu-kb", kbSchemaVersion: KB_SCHEMA_VERSION, name, ...Object.fromEntries(Object.entries(NEW_KB_STEPS).map(([k, v]) => [k, [...v]])) };
  return {
    [KB_CONFIG_PATH]: JSON.stringify(config, null, 2) + "\n",
    "_kb/README.md": `# ${name}: about this knowledge base

This folder is a knowledge base: ordinary files, organised in folders, connected into a graph by
ids, \`about\` fields and links (Zhinü D0108). Anyone can browse it in a file manager.
Ids like D0108 or Q0005 are Qixi's decision records, listed in Qixi's DECISIONS.md.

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
  - kinds: [project]
    home: ["projects/*/README.md"]
    owner: whoever owns the project
  - kinds: [cell]
    home: ["projects/**/*.cell/README.md", "libraries/*/*/README.md"]
    owner: whoever owns the cell
  - kinds: [fact, expected, role, behaviour, failure, equation, group, sim-result, fault, kept, kept-snapshot]
    home: ["projects/**/knowledge/**", "libraries/**/knowledge/**"]
    owner: design engineering
  - kinds: [unit]
    home: ["projects/**/*.cell/production/units/*/record.md"]
    owner: production
  - kinds: [rework, repair, diagnosis, bring-up-result]
    home: ["projects/**/*.cell/production/units/**"]
    owner: whoever worked on the unit
  - kinds: [capture, reading]
    home: ["projects/**/*.cell/production/units/**", "lab/captures/**", "lab/readings.jsonl"]
    owner: whoever measured (on a unit when there is one)
  - kinds: [instrument]
    home: ["lab/instruments/*"]
    owner: lab
  - kinds: [datasheet, manual]
    home: ["projects/**/released/**", "projects/**/views/datasheet/**", "libraries/**/views/datasheet/**"]
    owner: product management
  - kinds: [drawing]
    home: ["projects/**/views/drawing/**", "libraries/**/views/drawing/**"]
    owner: mechanical engineering
---
# Ownership: one home per kind of information

Each kind of information is written once, in its home (the table above), and linked from
everywhere else. The engine checks this on every write through it and on every \`zhinu kb check\`.

Write here why each home is where it is, and the edge cases (e.g. "calibration notes go with the
instrument, not the measurement, because …"), so agents and people can apply the rules with judgment.

A cell in a library has the same folders as a cell in a project, so each home under \`projects/\` has its
twin under \`libraries/\` (Qixi Q0027). Units and their records stay with project cells.
`,
    // Qixi Q0005 (kbSchemaVersion 6): no shared production/ at the top (units live with their cells), a .gitignore
    // for what is personal or this machine's, AGENTS.md with the read order.
    "projects/README.md": withZhinuPart(undefined, PROJECTS_README_V22),
    "libraries/README.md": LIBRARIES_README,
    "chat/README.md": CHAT_README,
    ".gitignore": KB_GITIGNORE,
    // Qixi Q0012 (e19): the known kinds and relations of knowledge nodes (an open list; unknown words still index).
    [VOCABULARY_PATH]: vocabularyText(),
    // Qixi Q0011 (kbSchemaVersion 7): how git merges the .jsonl files.
    ".gitattributes": KB_GITATTRIBUTES,
    "AGENTS.md": withZhinuPart(undefined, KB_AGENTS_PART),
  };
}
