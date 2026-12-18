# Libraries

One folder per library (Qixi Q0009): what is owned, updated or pinned as a whole (the knowledge base's own approved
parts in `parts/`, a vendor's download, a PDK's devices at a version and hash). Each library has a README.md (front
matter: id, kind: library, title, owner, version, pin) and a folder per cell; a library cell is an ordinary cell
(README.md, `views/symbol/`, `views/layout/` for its footprint, `views/3d/`, `views/spice/`, `knowledge/`,
`table.jsonl` for its ordering codes). Categories are search tags, not folders. Zhinü's built-in generic library and
libraries installed on the machine (KiCad's, a PDK's files) aren't here: the Library view shows them read-only.
