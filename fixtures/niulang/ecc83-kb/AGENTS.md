<!-- zhinu: start (written by Zhinü; edit outside these lines) -->
# Agents: how to work in this knowledge base

Read in this order (Qixi Q0005):

1. `AGENTS.md` (this file): shared, the rules for everyone working in this knowledge base.
2. `projects/<project>/AGENTS.md`, when there is one: that one project's rules.
3. `AGENTS.local.md`, when there is one: this person's own preferences (git-ignored).

Where a later file contradicts an earlier shared one, the shared one wins; say so when you notice.

- Read `_kb/README.md` (the map) and the README of each folder on your way down; where each kind of information
  lives is in `_kb/ownership.md`.
- A cell's folder (Q0008): `README.md` (identity in the front matter), `views/<view>/` (schematic, layout, 3d,
  assembly, …), `knowledge/` at the lowest level that holds everything it is about, `production/units/<serial>/`.
  Anything in a `derived/` folder is rebuilt by a tool: never edit it.
- `chat/` and `_kb/local/` are personal / this machine's: never shared, never cited as the source of a fact.
- How ids, `about`, links and the index work: `zhinu kb guide`. Write nodes with `zhinu kb write` (or the
  kb_write MCP tool); after changing files directly, run `zhinu kb check .` and fix what it reports.
<!-- zhinu: end -->
