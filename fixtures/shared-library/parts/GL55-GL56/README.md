---
id: shared-gl55-gl56
kind: cell
schemaVersion: 3
title: GL55-GL56
library: shared
name: GL55-GL56
partKind: resistor
role: family
implements:
  - library: generic
    cell: R
keywords:
  - LDR
  - photoresistor
  - CdS
  - light dependent resistor
  - GL5537
  - GL5637
  - Senba
  - LCSC C125627
sourcing:
  manufacturer: Senba Sensing Technology
  alternates: []
  distributors: {}
proposal:
  status: proposed
  by: claude-code 2.1.325, model not reported via claude-code 2.1.325 (model not reported)
  at: 2026-12-11T21:37:01.540Z
  via: datasheet.family.propose
  checks:
    - ok: true
      message: MPN GL5528 from GL5528
    - ok: true
      message: "part GL5528: a point"
    - ok: true
      message: "part GL5649: a point"
    - ok: true
      message: "5mm: stored OptoDevice:R_LDR_D6.4mm_P3.4mm_Vertical (no dimensions given to generate one)"
  why: "Senba GL55 / GL56 CdS light-dependent resistors, one family cell with the 13 parts of the p3 table as rows (read by sight from the Chinese datasheet, claude-opus-5-5)"
revision: 4
revisions:
  - revision: 1
    at: 2026-12-11T21:37:01.540Z
    by: claude-code 2.1.325, model not reported via claude-code 2.1.325 (model not reported)
    note: "Senba GL55 / GL56 CdS light-dependent resistors, one family cell with the 13 parts of the p3 table as rows (read by sight from the Chinese datasheet, claude-opus-5-5)"
  - revision: 2
    at: 2026-12-14T12:18:40.968Z
    by: claude-code 2.1.325, model not reported
    note: "The cell's 3D shape saved as a STEP file in the cell"
  - revision: 3
    at: 2026-12-23T04:49:43.000Z
    by: claude-opus-5-6
    note: "Cleaned copy for the shared library: work notes and session ids removed, maker's PDF left out (its address and checksum stay)"
  - revision: 4
    at: 2026-12-23T05:52:06.000Z
    by: claude-opus-5-6
    note: "Library named shared (ids shared-…), symbol redrawn as a light-dependent resistor (the zigzag before had the same lines as KiCad's R_US), known gaps corrected"
provenance:
  origin: ai
  createdBy:
    kind: agent
    id: claude-code
    model: claude-code 2.1.325, model not reported
    provider: claude-code 2.1.325 (model not reported)
    onBehalfOf: Ben
    role: engineer
  createdAt: 2026-12-11T21:37:01.540Z
  modifiedBy:
    kind: agent
    id: claude-opus-5-6
    model: claude-opus-5-6
    provider: anthropic
    onBehalfOf: Ben
  modifiedAt: 2026-12-23T05:52:06.000Z
  why: "The cell's 3D shape saved as a STEP file in the cell"
  verification:
    level: unverified
    stale: false
    history: []
---

# GL55-GL56

Senba GL55 / GL56 series 5 mm CdS light-dependent resistors (13 parts), 150 V, 90-100 mW

## Known gaps

- Nobody has checked this part or measured one. An AI read the numbers from the maker's Chinese datasheet.
- 4 of the model's 45 checks fail. Three compare GL5537-2 with the datasheet's Fig. 4, which reads 24 to 33 % below the model; the model follows the table's row instead. The fourth, GL5616's dark resistance, misses its limit only by rounding in the simulator.
- The address given for the datasheet is the maker's home page: the direct address of the file that was read isn't recorded, only its name and checksum.
- The model is static: no response time, temperature or unit-to-unit spread. Outside 1 to 100 lux it extrapolates.
- The datasheet doesn't number the pins. 1 and 2 are our choice; the part has no polarity.
- The footprint is a name in KiCad's own library (`OptoDevice:R_LDR_D6.4mm_P3.4mm_Vertical`), not a file here.
