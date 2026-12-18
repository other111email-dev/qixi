<!-- zhinu: start (written by Zhinü; edit outside these lines) -->
# Projects

One folder per project (Qixi Q0005, Q0007): where cells are developed together. Folder names are slugs (lowercase,
dashes); the title is in the project's `README.md`. Each project holds:

- `README.md`: front matter (`id`, `kind: project`, `title`, `main`: the top cell, what the project makes) and a
  description;
- optional `AGENTS.md`: rules for agents in this project (read after the knowledge base's, before your own);
- optional `production/`: what its cells share (a line fixture, a build plan);
- one folder per cell, flat (Q0008): `README.md`, `views/<view>/`, `knowledge/`, `production/units/<serial>/`.
  Which cell holds which comes from the cells' inside views, never from nesting folders.
<!-- zhinu: end -->
