/**
 * Knowledge base engine: data model (D0108, D0109).
 *
 * A knowledge base is a folder of ordinary files. The engine turns it into a
 * graph:
 *   - a **node** is anything with an id: a file, or an entry in a file
 *     (a root-level array item or map value with an `id`, a JSONL line);
 *     files without an id still become nodes with an implicit `path:` id, so
 *     an unconverted folder can be audited as-is;
 *   - a **subject** is something nodes are *about*, written `kind:value`
 *     (`net:3f2a…`, `unit:0042`, `instrument:A-0412`, `folder:production`).
 *     A node can be a subject's home (`is`); most of the graph comes from
 *     `about`, not hand-written links;
 *   - **edges**: `about`, typed `link`s (by id, with a path hint), `mention`s
 *     found in prose, `part-of` (entry → its file).
 *
 * Portable (D0019): no Node APIs; the host lists and reads files.
 */

/** 2: items live in projects (`projects/<project>/<item>/`, D0364); 1 had them in `products/<item>/`. */
/** 1: items in products/. 2: projects/ (D0364). 3: the root layout, production/units/, chat/, _kb/backups/ (D0459, D0460). */
export const KB_SCHEMA_VERSION = 22; // 22: a cell's folder name ends in `.cell`, and folders under projects/ are free (Qixi Q0577, Q0578; kb-host kb-v22.ts). 21: one libraries/testbenches/ folder for the whole knowledge base (reserved, never placeable; its README and libraries/README.md say so); each library bench (`testbench_for`, beside its part) moved there, named by what it tests without -tb- (old folder kept in its README's formerPaths), its part its first `tests:` entry and its slot (`slot:` the designators using the part's model); paths naming the old folder rewritten outside history (Qixi Q0045, batch 38 b10). 20: the knowledge folder by kind: each knowledge/knowledge.jsonl split into roles, groups, chains, behaviour, probes, fmea, answers, talk and notes .jsonl (ids kept); `expected` records → `probe` (source run kept, copied number dropped); knowledge/history/ per folder (first versions, views' knowledge history lines copied); ownership homes and .gitattributes by kind (Qixi Q0042, batch 38 b7). 19: one knowledge home per cell: every views/<view>/knowledge/ merged into <cell>/knowledge/ (knowledge.jsonl by id, clashes renamed <id>~<view> and logged), a derived/ directly under a cell into knowledge/derived/ (Qixi Q0037, batch 37 H1). 18: the datasheet as records, views/datasheet/datasheet.jsonl + data/*.csv + source/*.pdf; knowledge/family.json and a library cell's table.jsonl dissolved into them (Qixi Q0036, batch 37 X1). 17: whiteboards are a view of a cell, <cell>/views/whiteboard/<name>.json (moved out of chat/whiteboards/; empty ones to the trash; unmatched ones stay, listed) (Qixi Q0031, batch 35 t8). 16: a library cell's stored STEP inside the cell, views/3d/imported/<cell>.step (moved out of libraries/<lib>/models/; unused ones to the trash) (Niulang 0234, batch 35 v1). 15: a cell's drawings are its own Drawing view, views/drawing/ (drawings.json and its exports moved out of views/3d/ and views/assembly/), and `_kb/ownership.md` gains the drawing kind's home (Niulang 0231, batch 34 d2). 14: `_kb/ownership.md` gives library cells the homes project cells have (views/3d, views/assembly, views/layout/derived, knowledge/, views/datasheet/), added to the existing rules, nothing else changed (Qixi Q0027, batch 34 k2). 13: sheet text → `note` knowledge nodes with a place on their page, picked per export (Qixi Q0026, batch 33 m3). 12: a cell's ink in chat/ink/ by place (was its schematic view's overlays.json), review comments as `question` / `reply` knowledge nodes (was comments.json) (Qixi Q0024, batch 33 m2). 11: the datasheet view, views/datasheet/ (was common/datasheets/ and the pilot's <cell>/datasheet/), PDFs kept in git (Qixi Q0023, batch 33 m1). 10: the config view, views/config/config.jsonl (was table.jsonl), with Niulang's configurations as its configs (Qixi Q0021, batch 32 g9). 9: model entries in views/models/<entry>/ of every cell; library views/spice/model.json and common/sim-models/ moved there (Qixi Q0020, batch 32 g8). 8: views/spice → views/simulation, the one run shape (Qixi Q0016, batch 31 f7). 7: view and knowledge files as .jsonl, .gitattributes (Qixi Q0011, batch 27 night B; F1–F4 add their formats). 6: _kb/local/, units with their cells, project and cell READMEs, views/<view>/ (Qixi Q0005, Q0006, Q0008). 4: cell files, item.json → cell.json (D0467). 5: each cell's chats and whiteboards in chat/ (D0468)
/** Version of the engine's own index format (what's cached under _kb/index/). */
export const INDEX_FORMAT = 11; // 11: a datasheet.jsonl's record ids scoped to their file, the last line of an id wins (Q0036, batch 37 fixK). 10: export-notes ids (one per export target in every cell, Q0026) scoped to their knowledge.jsonl (batch 33 trial fix). 9: kept run-v1.json copies and plot views' strip ids aren't KB-wide ids (batch 32 g7). 8: `said` (a hash of a node's quoted words) and titles built from the aliases when a line has none (Qixi Q0013). 7: release-rules and fault-note ids scoped to their knowledge.jsonl (Q0012 review). 6: derived/ files are one node each, `prov` on lines read, `{ subject }` in about (Qixi Q0012, e19). 3: `item:` subjects read as `cell:` (D0467). 4: machine paths in shared files reported (Qixi Q0005). 5: links to cells by folder reported (Qixi Q0007)

/** One file as the host lists it. `stamp` changes when the file changes (e.g. size + mtime). */
export interface FileEntry {
  path: string;          // relative to the knowledge base root, "/" separators
  size: number;
  /** Modification time in ms, if the host knows it (used for README checks). */
  mtime?: number;
  /** Anything that changes when the content changes; files with an unchanged stamp aren't re-read. */
  stamp: string;
}

export type ReadText = (path: string) => Promise<string>;

/** What a node says it is about. One of `subject` or `ref` is set. */
export interface AboutRef {
  /** `kind:value`, e.g. `net:3f2a…`, `unit:0042`. */
  subject?: string;
  /** Another node, by id (or path). */
  ref?: string;
  alias?: string;
  rev?: string;
  /** Context, not the thing itself (e.g. the design a fact about net VIN belongs to): connected, but claims don't apply to it. */
  context?: boolean;
}

/** A link as written in a file, before resolution. */
export interface RawLink {
  rel: string;           // "links-to" for plain Markdown links, "wikilink", or a typed relation
  /** Target node id, when the link names one. */
  to?: string;
  /** Target path, resolved against the knowledge base root (no leading "/"). */
  path?: string;
  /** Target subject, from a `#kind:value` fragment. */
  subject?: string;
  /** For wikilinks: the name to look up. */
  name?: string;
  text?: string;
  /** The path exactly as written in the file (for link repair). */
  raw?: string;
}

export interface KbNode {
  id: string;
  /** True when the file gave the id; false for implicit `path:` ids. */
  explicitId: boolean;
  /** The file this node lives in (for a sidecar: the file it describes). */
  path: string;
  /** Where in the file, for entries: `/key` or `/3` (root level), `L12` (JSONL line). */
  pointer?: string;
  /** The sidecar file that gave this node its data, if any. */
  sidecar?: string;
  kind: string;
  title?: string;
  about: AboutRef[];
  /** Subjects this node is the home of. */
  is: string[];
  aliases: string[];
  links: RawLink[];
  /** For entries: the id of the file node. */
  parent?: string;
  generated?: boolean;
  /** Content hash of this node (the file's text, or the entry's JSON), so quotes can tell when their source changed. */
  hash?: string;
  /** Values this node states about its subjects: `{ "expected-voltage": "12 V" }` (D0108 §6, contradictions). */
  claims?: Record<string, unknown>;
  /** Text copied from other nodes, with the source's hash when it was copied (D0108 §6, stale quotes). */
  quotes?: Quote[];
  /** Ids this node replaces (from `supersedes` links): their claims no longer count. */
  supersedes?: string[];
  /** Who wrote it and when, if the file says (D0016); shown next to contradictions. */
  provenance?: { by?: string; date?: string; origin?: string; verification?: string };
  /** A hash of the person's quoted `words`, when the node has them: nodes saying the same words are one statement (Qixi Q0013, `kb check`'s "merge?"). */
  said?: string;
}

export interface Quote {
  from: string;
  hash?: string;
  /** Which claim or field was copied, if only part of the source. */
  field?: string;
}

/** Per-file extraction, cached by stamp so unchanged files aren't re-read. */
export interface FileRecord {
  path: string;
  stamp: string;
  size: number;
  mtime?: number;
  /** content hash (cyrb53, hex) of the text, for text files that were read. */
  hash?: string;
  type: "markdown" | "json" | "jsonl" | "text" | "sidecar" | "other";
  nodes: KbNode[];
  /** Distinct word-like tokens per node id, for finding mentions. */
  tokens: Record<string, string[]>;
  /** Problems found while reading the file. */
  problems: Finding[];
}

export type EdgeVia = "about" | "link" | "mention" | "part-of";
export type EdgeStatus = "ok" | "broken" | "stale-hint" | "ambiguous";

export interface KbEdge {
  from: string;
  via: EdgeVia;
  rel: string;
  /** Target node id (resolved). */
  to?: string;
  /** Target subject. */
  subject?: string;
  status: EdgeStatus;
  /** For a stale hint: the path the link should now point at, and the path as written. */
  fix?: string;
  raw?: string;
  /** For ambiguous links and mentions: every candidate. */
  candidates?: string[];
  /** The text that produced a mention, or a link's text. */
  text?: string;
}

export type Severity = "error" | "warn" | "info";

export interface Finding {
  severity: Severity;
  code:
    | "duplicate-id" | "broken-link" | "stale-hint" | "ambiguous-link" | "about-unresolved"
    | "invalid-json" | "invalid-front-matter" | "missing-readme" | "readme-may-be-stale" | "not-scanned"
    | "outside-home" | "stale-quote" | "contradiction" | "invalid-ownership"
    /** A machine path in a shared file (Qixi Q0005). */
    | "absolute-path"
    /** A link to a cell by its folder, not its id (Qixi Q0007): breaks when the cell moves to another project. */
    | "path-link"
    /** A knowledge node's kind the vocabulary doesn't know (Qixi Q0012): information, not an error. */
    | "unknown-kind"
    /** Knowledge below the level that holds all it is about (Q0012's lowest-level rule): information. */
    | "knowledge-placement"
    /** Nodes in one file with the same quoted words by the same author within a minute: one statement split (Qixi Q0013); a person decides. */
    | "merge-hint";
  path: string;
  node?: string;
  message: string;
  /** A suggested replacement (e.g. the current path for a stale hint). */
  fix?: string;
  /** Other nodes involved (the other side of a contradiction, the source of a stale quote). */
  others?: string[];
  /** Stable identity of the problem, when its message can change without the problem changing (e.g. provenance in it). */
  key?: string;
}

export interface SubjectInfo {
  key: string;
  /** Nodes that declare they are this subject's home. */
  homes: string[];
  aliases: string[];
}

export interface KbIndex {
  indexFormat: number;
  /** From _kb/kb.json, when the folder is a Zhinü knowledge base. */
  kb?: KbConfig;
  files: Record<string, FileRecord>;
  nodes: Record<string, KbNode>;
  edges: KbEdge[];
  subjects: Record<string, SubjectInfo>;
  /** alias → node ids / subject keys it may name. */
  aliases: Record<string, string[]>;
  findings: Finding[];
  /** The ownership table in force (from _kb/ownership.md), if any. */
  ownership?: Ownership;
}

/** One home per kind of information (D0108 §6). */
export interface OwnershipRule {
  /** Node kinds this rule covers. */
  kinds: string[];
  /** Where they live: path globs relative to the root (`*` within a folder, `**` across folders). */
  home: string[];
  owner?: string;
  note?: string;
}

export interface Ownership {
  /** warn: writes go through and problems are reported; block: writes with problems are refused (D0108 §6, an experiment). */
  mode: "warn" | "block";
  rules: OwnershipRule[];
}

export interface KbConfig {
  format: "zhinu-kb";
  kbSchemaVersion: number;
  name?: string;
  /** Path prefixes not to index (in addition to dot-folders and _kb/index/). */
  ignore?: string[];
  /** Top folders to show as sections (optional; nothing depends on names). */
  zones?: string[];
}

/**
 * A plugin teaches the engine about files it can't read generically (D0109 §2):
 * e.g. Zhinü says a fact in facts.json is about part U3 and net VIN, and that
 * "U3" and "VIN" are names of those subjects. Plugins see the nodes the engine
 * extracted and return changes; they never touch the cached file records.
 */
export interface KbPlugin {
  name: string;
  contribute(ctx: { nodes: Readonly<Record<string, KbNode>>; files: Readonly<Record<string, FileRecord>> }): PluginContribution;
}

export interface PluginContribution {
  /** Fields to set on existing nodes (replaces those fields). */
  patches?: Record<string, Partial<Omit<KbNode, "id" | "path">>>;
  /** Nodes that aren't files of their own (e.g. a design as a whole). */
  nodes?: KbNode[];
  /** Subjects with their names and homes (e.g. part:<uuid> called "U3"). */
  subjects?: { key: string; aliases?: string[]; homes?: string[] }[];
}
