/**
 * The shared files Zhinü writes into a knowledge base (Qixi Q0005, batch 27 e8): `AGENTS.md`, `projects/README.md`,
 * the ownership homes for the v6 layout. Zhinü owns only the part between its markers; the rest is the person's.
 * Portable (D0019).
 */
import { FRONT_MATTER } from "./front-matter.ts";

/** Zhinü's part of a file it wrote is between these markers; the rest is the person's (e8). */
export const ZHINU_PART_START = "<!-- zhinu: start (written by Zhinü; edit outside these lines) -->";
export const ZHINU_PART_END = "<!-- zhinu: end -->";

export const KB_AGENTS_PART = `# Agents: how to work in this knowledge base

Read in this order (Qixi Q0005):

1. \`AGENTS.md\` (this file): shared, the rules for everyone working in this knowledge base.
2. the \`AGENTS.md\` of each folder on the way from \`projects/\` to the cell, when there is one: that folder's rules.
3. \`AGENTS.local.md\`, when there is one: this person's own preferences (git-ignored).

Where a later file contradicts an earlier shared one, the shared one wins; say so when you notice.

- Read \`_kb/README.md\` (the map) and the README of each folder on your way down; where each kind of information
  lives is in \`_kb/ownership.md\`.
- A cell is a folder whose name ends in \`.cell\` (Q0578); it never holds another cell. In it (Q0008): \`README.md\` (identity in the front matter), \`views/<view>/\` (schematic, layout, 3d,
  assembly, …), \`knowledge/\` at the lowest level that holds everything it is about, \`production/units/<serial>/\`.
  Anything in a \`derived/\` folder is rebuilt by a tool: never edit it.
- \`chat/\` and \`_kb/local/\` are personal / this machine's: never shared, never cited as the source of a fact.
- Knowledge (Q0012, by kind since Q0042): a \`knowledge/\` folder holds one file per kind (\`roles.jsonl\`,
  \`groups.jsonl\`, \`chains.jsonl\`, \`behaviour.jsonl\`, \`probes.jsonl\`, \`fmea.jsonl\`, \`answers.jsonl\`,
  \`talk.jsonl\`, \`notes.jsonl\` for every other kind), one node per line (id, kind, about, text, prov, status,
  basis, links), every change to a node logged in \`knowledge/history/\`; write through the engine (it picks the
  file); a probe names the run or capture giving its value, never a number of your own; big decisions are \`knowledge/decisions/NNNN-slug.md\`; the known words are in
  \`_kb/vocabulary.jsonl\` (a new word is fine: say what it means there). Nothing is deleted: supersede or retire a
  node with why. A doubt is added, never edited into what it doubts.
- One statement, one node (Q0013): what a person says at one time about one thing is one node: \`about\` lists every
  subject, \`text\` the whole statement, \`parts\` (\`[{subject, value}]\`) what differs per subject, their \`words\`
  and \`prov\` once ("top cube red, then green, then blue, bottom white" is one node with four parts, not four
  nodes). Split only for a reason: different sources, different times, or things checked separately (a measurement
  on each unit, an observation by each technician). To change one part later, add a node that \`amends\` the old one
  (\`links: [{rel: "amends", to}]\`) and names the changed part; the old one stays. No stored copies: leave out a
  \`title\` that only repeats the aliases and the text, keep \`at\` in \`prov\` only.
- Before proposing a change, look for \`attempt\` nodes and superseded decisions about the same parts, nets and
  groups (\`kb_about\`): it may have been tried already, and why it didn't work is written there. When a change is
  reverted or a branch dropped, ask "why are we dropping this?" and record an attempt (on main).
- Ids such as Q0005, D0108 or "Niulang D0005" are Qixi's own decision records (the suite, Zhinü, Niulang): their
  titles and status are listed in Qixi's DECISIONS.md. This knowledge base's own decisions are in its \`knowledge/\`.
- How ids, \`about\`, links and the index work: \`zhinu kb guide\`. Write nodes with \`zhinu kb write\` (or the
  kb_write MCP tool); after changing files directly, run \`zhinu kb check .\` and fix what it reports.
`;

/** The part of a file Zhinü wrote, replaced; the person's lines kept. A file without markers that is exactly an old
 * Zhinü text (`olds`) is replaced whole; any other file gets Zhinü's part added at the top. */
export function withZhinuPart(text: string | undefined, part: string, olds: string[] = []): string {
  const block = `${ZHINU_PART_START}\n${part.trimEnd()}\n${ZHINU_PART_END}\n`;
  if (text === undefined || !text.trim()) return block;
  const a = text.indexOf(ZHINU_PART_START), b = text.indexOf(ZHINU_PART_END);
  if (a >= 0 && b > a) return text.slice(0, a) + block + text.slice(b + ZHINU_PART_END.length).replace(/^\r?\n/, "");
  const norm = (s: string) => s.replace(/\s+/g, " ").trim();
  if (olds.some((o) => norm(o) === norm(text))) return block;
  return `${block}\n${text}`;
}

/** The AGENTS.md every knowledge base had before Q0005 (D0110's), replaced whole when untouched. */
export const OLD_AGENTS = [`# Agents: how to work in this knowledge base

1. Read \`_kb/README.md\` (the map) and the README of each folder on your way down.
2. This knowledge base's own conventions are in \`_kb/conventions.md\` (if present), and where each
   kind of information lives is in \`_kb/ownership.md\`.
3. How ids, \`about\`, links and the index work: run \`zhinu kb guide\`, or read the MCP server's
   instructions if you are connected through \`zhinu-kb-mcp\`.
4. Write nodes with \`zhinu kb write\` (or the kb_write MCP tool) so they are checked as you write;
   after changing files directly, run \`zhinu kb check .\` and fix what it reports.
`];

export const PROJECTS_README_V6 = `# Projects

One folder per project (Qixi Q0005, Q0007): where cells are developed together. Folder names are slugs (lowercase,
dashes); the title is in the project's \`README.md\`. Each project holds:

- \`README.md\`: front matter (\`id\`, \`kind: project\`, \`title\`, \`main\`: the top cell, what the project makes) and a
  description;
- optional \`AGENTS.md\`: rules for agents in this project (read after the knowledge base's, before your own);
- optional \`production/\`: what its cells share (a line fixture, a build plan);
- one folder per cell, flat (Q0008): \`README.md\`, \`views/<view>/\`, \`knowledge/\`, \`production/units/<serial>/\`.
  Which cell holds which comes from the cells' inside views, never from nesting folders.
`;

/** Since kbSchemaVersion 22: folders are free, a cell's ends in `.cell` (Qixi Q0577, Q0578). */
export const PROJECTS_README_V22 = `# Projects

Your cells, sorted as you like (Qixi Q0577): a cell straight in here, or in folders of your own, to any depth.

- A folder whose name ends in \`.cell\` is a cell (Q0578): \`README.md\`, \`views/<view>/\`, \`knowledge/\`,
  \`production/units/<serial>/\`. A cell never holds another cell: which cell holds which comes from the cells' inside
  views, so moving one to another folder breaks no link.
- Any other folder is yours. It may have a \`README.md\` (front matter: \`id\`, \`kind: project\`, \`title\`,
  \`main\`: the cell it is about) and an \`AGENTS.md\` (rules for agents, read after the knowledge base's and before your
  own); neither is needed. \`production/\` holds what its cells share (a line fixture, a build plan).
`;

/** `_kb/ownership.md`'s homes for the v6 layout (front matter text; comments kept). Niulang's homes get their library
 * twins here too (Qixi Q0027); the other library homes come from kbSchemaVersion 14 (`withLibraryHomes`). */
export function rewriteOwnershipV6(text: string): string {
  const m = FRONT_MATTER.exec(text);
  if (!m) return text;
  let fm = m[1]!;
  fm = fm
    .replace(/"projects\/\*\/_project\.json"/g, `"projects/*/README.md"`)
    .replace(/"projects\/\*\*\/cell\.json", "projects\/\*\*\/item\.json"/g, `"projects/*/*/README.md", "libraries/*/*/README.md"`)
    .replace(/"projects\/\*\*\/mechanical\/\*\*"/g, `"projects/**/views/3d/**", "libraries/**/views/3d/**", "projects/**/views/assembly/**", "libraries/**/views/assembly/**", "projects/**/views/layout/derived/**", "libraries/**/views/layout/derived/**"`)
    .replace(/"production\/units\/\*\/record\.md"/g, `"projects/*/*/production/units/*/record.md"`)
    .replace(/"production\/units\/\*\*"/g, `"projects/*/*/production/units/**"`);
  const at = m[0].indexOf("\n") + 1;
  return text.slice(0, at) + fm + text.slice(at + m[1]!.length);
}


export const OLD_PROJECTS_READMES = [`# Projects

One folder per project: what you work on together, like a project PCB in Altium (D0364). Each project folder has
\`_project.json\` (its title and main item) and one folder per item in it: a Zhinü design (\`hardware/\` and
\`knowledge/\`), a board, a part, an enclosure or an assembly (\`cell.json\`, \`mechanical/\`), and may have
\`firmware/\`, \`software/\` and \`released/\` (D0108).
`];

