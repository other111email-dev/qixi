# Units: one record per tracked thing

Every board, assembly, cable or tracked part that exists physically has a folder here, named by its
serial number (Zhinü D0115):

- `record.md`: what it is (serial, type, the design and revision it was built from) and free notes.
- `log.jsonl`: what happened to it, append-only: built, rework and bodges, repairs, damage, status,
  where it is, readings (with the instrument that took them), links to captures and test logs.
  Putting a board into an assembly (or a tracked part into a board) is logged once, on the parent,
  and shows on both.
- `captures/`: measured data (CSV, with a sidecar saying which instrument took it).

Write through Zhinü (the chat's `/unit` commands, the unit_* agent tools or `zhinu unit`), so every entry is
checked and carries who wrote it.
