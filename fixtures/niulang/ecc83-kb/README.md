# ECC83 in an enclosure: Niulang's Phase 0 demo knowledge base

Written by `fixtures/niulang/build.ts` (Niulang D0010); don't edit by hand, change the builder.

- `projects/ecc83-pp/ecc83-pp/`: the board, read in place from KiCad's demo (/usr/share/kicad/demos/ecc83/ecc83-pp.kicad_pcb; GPL, so never copied here)
- `projects/ecc83-pp/ecc83-enclosure/`, `projects/ecc83-pp/ecc83-enclosure-bad/`: two enclosures written by Niulang's STEP writer
- `projects/ecc83-pp/ecc83-in-enclosure/`, `projects/ecc83-pp/ecc83-in-bad-enclosure/`: the board in each, with the mounting interfaces

Ask: does the board fit, and what's on the other side of P5? `pnpm niulang fit <this folder> ecc83-in-bad-enclosure`, `pnpm niulang across <this folder> ecc83-in-enclosure P5`.
