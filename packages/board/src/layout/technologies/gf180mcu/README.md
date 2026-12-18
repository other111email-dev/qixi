---
id: gf180mcu
kind: ic
title: GlobalFoundries GF180MCU (open PDK)
version: 2
format: zhinu-technology
schemaVersion: 3
shippedFrom: Zhinü
pin:
  name: gf180mcu_fd_pr
  version: 9f992d5
  hash: 9f992d5a9186d1f7820c58f039c484ad35b2edea
  url: https://github.com/google/globalfoundries-pdk-libs-gf180mcu_fd_pr
  note: "Apache-2.0; the DRC / LVS decks are rules/klayout/ in it. Install path per machine in _kb/local/technologies.json (Zhinü's default: ~/.cache/zhinu/pdks/gf180mcu_fd_pr)"
provenance:
  by: claude-opus-5-5
  origin: ai
  at: 2026-12-01T00:00:00Z
  why: "Batch 21 item J (D0410): moved from tech.ts into a file, rules and layers unchanged; checked against the installed PDK deck 2026-12-01, cites name the deck's rule ids"
---

# GlobalFoundries GF180MCU (open PDK)

GlobalFoundries 180 nm MCU process (the open PDK, Apache-2.0): its main drawing layers with their GDS numbers and a few width / spacing rules, enough for a small cell and the KLayout oracle. The full PDK isn't copied: it is pinned below, and each machine says where it is installed (`_kb/local/technologies.json`).

## Sources

- gf180-deck: GF180MCU open PDK, KLayout DRC deck (https://github.com/google/globalfoundries-pdk-libs-gf180mcu_fd_pr), checked 2026-12-01

`technology.json` holds it as data (Zhinü D0410, Qixi Q0010); the full gf180mcu_fd_pr isn't copied here: get it at 9f992d5 from https://github.com/google/globalfoundries-pdk-libs-gf180mcu_fd_pr and say where it is on this machine (`zhinu tech pdk gf180mcu <path>`).
