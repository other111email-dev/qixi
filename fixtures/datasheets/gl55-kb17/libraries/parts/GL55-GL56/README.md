---
id: parts-gl55-gl56
kind: cell
schemaVersion: 3
title: GL55-GL56
library: parts
name: GL55-GL56
partKind: resistor
role: family
implements:
  - library: generic
    cell: R
source:
  kind: datasheet
  ref: "Senba (Senba Sensing Technology), Datasheet reading: GL5528, (C125627.pdf)"
keywords:
  - LDR
  - photoresistor
  - CdS
  - light dependent resistor
  - GL5528
  - GL5516
  - GL5537
  - GL5539
  - GL5549
  - GL5606
  - GL5616
  - GL5626
  - GL5637
  - GL5639
  - GL5649
  - Senba
  - LCSC C125627
datasheet: libraries/parts/GL55-GL56/views/datasheet/C125627.pdf
datasheetFile:
  path: libraries/parts/GL55-GL56/views/datasheet/C125627.pdf
  sha256: 260a5d94295119f764d8e730c849ae66351a1261e1b142f6787b167e2c09fbf4
  url: http://www.nysenba.com
  name: C125627.pdf
  reading: GL5528
sourcing:
  manufacturer: Senba Sensing Technology
  alternates: []
  distributors: {}
proposal:
  status: proposed
  by: claude-code 2.1.325, model not reported via claude-code 2.1.325 (model not reported) (claude-code-3b9add6d)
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
  why: "g13 pilot: Senba GL55 / GL56 CdS light-dependent resistors, one family cell with the 13 parts of the p3 table as rows (read by sight from the Chinese datasheet, claude-opus-5-5)"
revision: 2
revisions:
  - revision: 1
    at: 2026-12-11T21:37:01.540Z
    by: claude-code 2.1.325, model not reported via claude-code 2.1.325 (model not reported) (claude-code-3b9add6d)
    note: "g13 pilot: Senba GL55 / GL56 CdS light-dependent resistors, one family cell with the 13 parts of the p3 table as rows (read by sight from the Chinese datasheet, claude-opus-5-5)"
  - revision: 2
    at: 2026-12-14T12:18:40.968Z
    by: claude-code 2.1.325, model not reported
    note: "Batch 36 pilot p1: save the library cell's 3D into the cell (Niulang 0234, f1), pre-approved by Ben"
provenance:
  origin: ai
  createdBy:
    kind: agent
    id: claude-code-3b9add6d
    model: claude-code 2.1.325, model not reported
    provider: claude-code 2.1.325 (model not reported)
    onBehalfOf: Ben
    role: engineer
  createdAt: 2026-12-11T21:37:01.540Z
  modifiedBy:
    kind: agent
    id: claude-code 2.1.325, model not reported
    model: claude-code 2.1.325, model not reported
    provider: claude-code 2.1.325 (model not reported)
    onBehalfOf: Ben
  modifiedAt: 2026-12-14T12:18:40.968Z
  why: "Batch 36 pilot p1: save the library cell's 3D into the cell (Niulang 0234, f1), pre-approved by Ben"
  verification:
    level: unverified
    stale: false
    history: []
---

# GL55-GL56

Senba GL55 / GL56 series 5 mm CdS light-dependent resistors (13 parts), 150 V, 90-100 mW

Values read from Senba's GL55 series datasheet (LCSC C125627).
