---
id: shared-lm358dr2g
kind: cell
schemaVersion: 3
title: "LM358DR2G"
library: jlc-parts
name: LM358DR2G
partKind: ic
role: family
keywords:
  - op amp
  - dual
  - single supply
  - LM358
  - onsemi
  - JLCPCB Basic
datasheet: https://datasheet.lcsc.com/datasheet/pdf/6e027cbb78e54e6f93d2bb9049a549fd.pdf?productCode=C7950
sourcing:
  manufacturer: "onsemi"
  mpn: "LM358DR2G"
  alternates: []
  distributors: {}
  lcsc: C7950
  jlc: basic
revision: 2
revisions:
  - revision: 1
    at: 2027-01-01T05:09:48.786Z
    by: claude-opus-5-6
    note: "Made from the datasheet (Rev. 27, 2013-10); Basic by a list of JLCPCB's parts fetched on 2026-12-31"
  - revision: 2
    at: 2027-01-01T06:41:50.000Z
    by: claude-opus-5-6
    note: "read again against the page pictures: every number agrees; partKind is now one of Qixi's words; the old one wasn't, and Qixi would have refused the library"
provenance:
  origin: ai
  createdBy:
    kind: agent
    id: claude-opus-5-6
    model: claude-opus-5-6
    provider: anthropic
    onBehalfOf: Ben
  createdAt: 2027-01-01T05:09:48.786Z
  why: "Ben asked for JLCPCB's Basic and Preferred parts in the shared library, made from datasheets; the part, numbers and symbol are the agent's"
  verification:
    level: unverified
    stale: false
    history: []
---

# LM358DR2G

Dual op amp, 3 to 32 V, single supply, SOIC-8 (onsemi LM358DR2G)

LCSC / JLCPCB number C7950, a **Basic** part in a list of JLCPCB's parts read between September and November 2026. That can change, so check JLCPCB's page before you order.

Datasheet: Rev. 27, 2013-10. 

## Footprint against the maker's pads

In mm; the maker's are from p13 of the datasheet. KiCad's numbers that differ are bold.

| Size | | gap | pad length | pad width | over both | pitch |
|---|---|---|---|---|---|---|
| SOIC-8 | the maker | 4 | 1.52 | 0.6 | 7 | 1.27 |
| | KiCad | **3** | **1.95** | 0.6 | **6.9** | 1.27 |

The maker's own pads are in `views/layout/footprint.json`, as the generator's settings: a Qixi that knows them draws them; an older one places KiCad's footprint. The maker's numbers are rounded from inches: gap and two pads make 7.04, it prints 7.0.

## Known gaps

- Nobody has checked this part or measured one. An AI read the numbers from the datasheet.
- No bandwidth and no slew rate in the datasheet's table.
- No simulation model.
- Where the maker's pads aren't used, the footprint is a name in KiCad's own library (`Package_SO:SOIC-8_3.9x4.9mm_P1.27mm`), not a file here.
- No 3D model.
