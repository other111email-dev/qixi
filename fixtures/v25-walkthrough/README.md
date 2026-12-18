# A v25 cell with a walkthrough (batch 28 S review, D0493)

KiCad's `rc_filter` fixture saved as a v25 schematic view (`schematic.jsonl` header `schemaVersion: 25`) with one
walkthrough made before step cards (no `flavour`, no `bullets`, no `marks`) in `knowledge/knowledge.jsonl`. Written
once with the save code and frozen: v26 only adds optional walkthrough fields, so these are the bytes v25 wrote.
`packages/server/src/v26-walkthrough.test.ts` loads it under v26.
