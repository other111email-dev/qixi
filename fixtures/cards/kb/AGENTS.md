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
- Knowledge (Q0012): `knowledge/knowledge.jsonl` holds one node per line (id, kind, about, text, prov, status,
  basis, links); big decisions are `knowledge/decisions/NNNN-slug.md`; the known words are in
  `_kb/vocabulary.jsonl` (a new word is fine: say what it means there). Nothing is deleted: supersede or retire a
  node with why. A doubt is added, never edited into what it doubts.
- One statement, one node (Q0013): what a person says at one time about one thing is one node: `about` lists every
  subject, `text` the whole statement, `parts` (`[{subject, value}]`) what differs per subject, their `words`
  and `prov` once ("top cube red, then green, then blue, bottom white" is one node with four parts, not four
  nodes). Split only for a reason: different sources, different times, or things checked separately (a measurement
  on each unit, an observation by each technician). To change one part later, add a node that `amends` the old one
  (`links: [{rel: "amends", to}]`) and names the changed part; the old one stays. No stored copies: leave out a
  `title` that only repeats the aliases and the text, keep `at` in `prov` only.
- Before proposing a change, look for `attempt` nodes and superseded decisions about the same parts, nets and
  groups (`kb_about`): it may have been tried already, and why it didn't work is written there. When a change is
  reverted or a branch dropped, ask "why are we dropping this?" and record an attempt (on main).
- How ids, `about`, links and the index work: `zhinu kb guide`. Write nodes with `zhinu kb write` (or the
  kb_write MCP tool); after changing files directly, run `zhinu kb check .` and fix what it reports.
<!-- zhinu: end -->
