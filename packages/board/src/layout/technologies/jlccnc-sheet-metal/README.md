---
id: jlccnc-sheet-metal
kind: sheet-metal
title: JLCCNC sheet metal (laser cut, bent)
version: 1
format: zhinu-technology
schemaVersion: 3
shippedFrom: Zhinü
provenance:
  by: claude-opus-5-5
  origin: joint
  at: 2026-12-05T00:00:00Z
  why: "Batch 27 e14, Qixi Q0010: Ben asked for a sheet metal technology from https://jlccnc.com/sheet-metal-fabrication; the values are the agent's reading of the pages, unverified"
---

# JLCCNC sheet metal (laser cut, bent)

JLCCNC's laser cut and bent sheet metal, as its pages said on 2026-12-05: materials and thicknesses, the bend radius table, tolerances, rules, processes, finishes (each value citing jlccnc.com by page and section; none checked by a person or an order yet). Niulang's base flange reads it (Niulang D0225): the thickness from the list, the bend radius from the table, the DFM check.

## Ask JLCCNC

What the pages don't say (`gaps` in technology.json, never guessed): the K-factor or bend deduction (Niulang keeps K 0.4, ANSI); minimum flange length and hole to bend distance (an image only); hole to edge distance; maximum width and minimum part size; the bend radius for 0.8 mm; the U minimum width for 0.5, 0.8, 1.2, 1.5 and 2.5 mm; the unit of the radius table (mm assumed: FITTED); silkscreen colours. Where the pages disagree: bend angle ±1.0° or +1.0° (± used); thickness as a list or a range (the list used); aluminium's finishes; welding offered but not by default.

## Sources

- A: JLCCNC sheet metal fabrication (https://jlccnc.com/sheet-metal-fabrication), checked 2026-12-05
- B: JLCCNC capabilities: sheet metal fabrication (https://jlccnc.com/capabilities/sheet-metal-fabrication), checked 2026-12-05
- C: Sheet metal fabrication guidelines (https://jlccnc.com/help/article/sheet-metal-fabrication-guidelines), checked 2026-12-05
- D: Materials supported in sheet metal fabrication (https://jlccnc.com/help/article/materials-supported-in-sheet-metal-fabrication), checked 2026-12-05
- E: Material pages (aluminum-5052, stainless-steel-201, stainless-steel-304, cold-rolled-steel, galvanized-steel-sheet) (https://jlccnc.com/help/article/aluminum-5052), checked 2026-12-05

`technology.json` holds it as data (Zhinü D0410, Qixi Q0010).
