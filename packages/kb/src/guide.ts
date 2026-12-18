/**
 * The engine's own guide for agents (D0110): how any knowledge base works.
 * Shipped with the engine and served from it (CLI `zhinu kb guide`, MCP
 * instructions), never copied into knowledge bases, so it can't go stale.
 * Hardware know-how (enriching a netlist, fault libraries) is Zhinü's, not
 * the engine's; a knowledge base's own conventions live in the knowledge base.
 */
export const KB_GUIDE = `# Working in a Zhinü knowledge base

A knowledge base is a folder of ordinary files (Markdown, JSON, JSONL, and anything else) that the
engine turns into a graph. You can read and write the files directly; the engine indexes them.

## Rules for agents, and where things are (Qixi Q0005, Q0008)
- Read \`AGENTS.md\` at the top, then the project's \`projects/<project>/AGENTS.md\` if it has one, then
  \`AGENTS.local.md\` (the person's own). Where a later one contradicts an earlier shared one, the shared one
  wins: follow it and say so.
- \`chat/\` and \`_kb/local/\` are personal / this machine's: never shared, never the home of a fact. No path on
  this computer (\`/usr/…\`, \`C:\\…\`) in a shared file; those go in \`_kb/local/\`.
- A cell is a folder: \`README.md\` (its identity in the front matter), \`views/<view>/\` (schematic, layout, 3d,
  assembly, …), \`knowledge/\` at the lowest level that holds everything it is about, \`production/units/<serial>/\`.
  Anything in a \`derived/\` folder is rebuilt by a tool: never edit it.
- Simulations (Q0016): a cell's \`views/simulation/\` holds its current setup (\`setup.json\`: change it through
  the sim_setup tools), its test files (\`<test>.cir\`) and every run (\`runs/<time>/\`, kept until a person
  deletes it). Knowledge goes at the level it is about: the device cell's \`knowledge/\` for what it is for, its
  specs and facts kept from a run (linking the run); the cell's \`knowledge/\` (by kind, Q0042: a verdict in notes.jsonl) for what a
  test checks and why, its stimulus and load assumptions, and a run's verdict (\`about: [{test: ac}]\`,
  \`about: [{run: 2026-12-09_04-12-03}]\`); never inside a run folder. A testbench is a cell of its own
  (\`testbench_for: <cell id>\` in its README), in the device's project.

## Nodes
- A node is anything with an \`id\`: a Markdown file (id in its YAML front matter), a JSON file
  (\`"id"\` at the root), or an entry in a collection file (a root-level array item or map value with
  \`"id"\`, or a JSONL line with \`"id"\`). Files without an id are still nodes, called \`path:<path>\`.
- Give new files an id that never changes, even when the file moves (a short readable one like
  \`RMA-118\`, or a UUID).
- Any other file (CSV, PNG, PDF) gets an id and fields from a sidecar: \`capture.csv.json\` next to
  \`capture.csv\`.

## Say what a node is about (most of the graph)
- \`about\`: what this node concerns, as \`kind: value\` subjects:
  \`about: [{net: 3f2a…, alias: VIN}, {unit: "0042"}, {instrument: A-0412}]\`, or another node by
  id: \`about: [{id: diag-a3b2}]\`.
- \`is\`: the subject this node is the home of (a unit's record: \`is: {unit: "0042"}\`).
- Prefer \`about\` to links: two files about net VIN are connected without linking to each other.

## Links, only for what about can't say
- Typed and by id, with a path for people: front matter / JSON
  \`links: [{rel: evidence-for, to: diag-a3b2, hint: ../diagnoses/2026-11-19.md}]\`; in Markdown text
  \`[the diagnosis](../diagnoses/2026-11-19.md "diag-a3b2")\` (the title is the id).
- The engine follows the id, so moves don't break links; \`zhinu kb check\` reports paths to update.
- A fragment can name a subject: \`[VIN](../hardware/#net:3f2a…(VIN))\`.
- Don't use \`[[wiki links]]\` for new text (names collide); they are read, but only for old content.

## Say it once
- Don't restate a fact that has a home elsewhere: link to it. Generated files (\`generated: true\`)
  are rebuilt from their sources; never edit them.
- Each folder has a README saying what belongs there and why; update it when you change the folder.

## Ownership, quotes and contradictions
- \`_kb/ownership.md\` says where each kind of information lives (its front matter is the table).
  Writing a kind outside its home is reported (warn mode) or refused (block mode).
- If you must copy text from another node, record it: \`quotes: [{from: <id>}]\`. The engine fills in
  the source's hash and reports the copy when the source changes.
- State values as \`claims: {<property>: <value>}\` on a node that is \`about\` something. Two nodes
  claiming different values for the same property of the same subject are reported as a
  contradiction; a person decides, and the losing node gets \`supersedes\` from the winner.
- Every write through the engine records provenance (who, when, AI or human, unverified).

## Tools
- \`zhinu kb check <dir>\`: broken links, paths to update, ambiguous names, mentions in prose that
  could be links, missing or stale READMEs.
- \`zhinu kb show <dir> <id | path | subject | name>\`: a node, what it links to, what points at it.
- \`zhinu kb about <dir> <subject>\`: everything about a part, net, unit or instrument, by kind.
- \`zhinu kb write <dir> <path> --node '<json>' [--body <markdown>]\`: add or update one node, checked
  first. Markdown files hold one node; JSON collection files and JSONL logs hold many (log lines
  are append-only). Pass \`--agent <model id>\` when you are an AI.
- \`zhinu kb fix-links <dir> [--apply]\`: update link paths after files moved.
- The same through MCP (\`zhinu-kb-mcp\`): kb_show, kb_about, kb_search, kb_check, kb_write,
  kb_fix_links, kb_metrics.
`;
