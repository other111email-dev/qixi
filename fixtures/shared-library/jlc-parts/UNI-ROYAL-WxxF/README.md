---
id: shared-uni-royal-wxxf
kind: cell
schemaVersion: 3
title: "UNI-ROYAL 1 % thick film chip resistors"
library: jlc-parts
name: UNI-ROYAL-WxxF
partKind: resistor
role: family
implements:
  - library: generic
    cell: R
keywords:
  - resistor
  - thick film
  - "1%"
  - SMD
  - UNI-ROYAL
  - Uniroyal
  - RoyalOhm
  - "0402WGF"
  - "0603WAF"
  - "0805W8F"
  - "1206W4F"
  - JLCPCB Basic
  - JLCPCB Preferred
datasheet: https://datasheet.lcsc.com/datasheet/pdf/f42da6c80a0747bae77c2f98f4e46d1d.pdf?productCode=C21189
sourcing:
  manufacturer: UNI-ROYAL (Uniroyal Electronics Global)
  alternates: []
  distributors: {}
revision: 5
revisions:
  - revision: 1
    at: 2027-01-01T03:12:33.573Z
    by: claude-opus-5-6
    note: "Made from the datasheet (V.9, 2025-06-21) and a list of JLCPCB's Basic parts fetched on 2026-12-31"
  - revision: 2
    at: 2027-01-01T03:49:07.915Z
    by: claude-opus-5-6
    note: "After a second AI's reading: the temperature coefficient says between which temperatures it holds, and all six parts for which JLCPCB's list differs are named"
  - revision: 3
    at: 2027-01-01T04:21:38.295Z
    by: claude-opus-5-6
    note: "KiCad's footprints compared with the maker's pads"
  - revision: 4
    at: 2027-01-01T05:25:40.477Z
    by: claude-opus-5-6
    note: "The maker's own pads, for Qixi to draw"
  - revision: 5
    at: 2027-01-01T05:29:34.546Z
    by: claude-opus-5-6
    note: "JLCPCB's Preferred parts added: 107 types"
provenance:
  origin: ai
  createdBy:
    kind: agent
    id: claude-opus-5-6
    model: claude-opus-5-6
    provider: anthropic
    onBehalfOf: Ben
  createdAt: 2027-01-01T03:12:33.573Z
  why: "Ben asked for JLCPCB's Basic parts in the shared library, made from datasheets; the part, numbers and drawings are the agent's"
  verification:
    level: unverified
    stale: false
    history: []
---

# UNI-ROYAL-WxxF

UNI-ROYAL 1 % thick film chip resistors, 0402 to 1206, 289 part numbers: 0 Ω, 0.1 Ω and 1 Ω to 10 MΩ

One part for 289 part numbers: pick the package and the value, and the maker's part number follows. Values are the ones JLCPCB has as Basic and Preferred parts; the maker makes more. Not every value comes in every package, and a pair that isn't in the table is refused.

Rated power at 70 °C: 1/16 W (0402), 1/10 W (0603), 1/8 W (0805), 1/4 W (1206). Datasheet: V.9, 2025-06-21. The two ends are the same; 1 and 2 are our numbers.

## Footprint against the maker's pads

In mm; KiCad's numbers outside the maker's range are bold. The maker's are from p8 of the datasheet.

| Size | | gap | pad length | pad width | over both |
|---|---|---|---|---|---|
| 0402 | the maker | 0.45 to 0.55 | 0.40 to 0.50 | 0.45 to 0.55 | 1.35 to 1.45 |
| | KiCad | 0.48 | **0.54** | **0.64** | **1.56** |
| 0603 | the maker | 0.85 to 0.95 | 0.60 to 0.70 | 0.75 to 0.85 | 2.05 to 2.15 |
| | KiCad | 0.85 | **0.8** | **0.95** | **2.45** |
| 0805 | the maker | 0.90 to 1.10 | 0.90 to 1.10 | 1.20 to 1.40 | 2.90 to 3.10 |
| | KiCad | **0.8** | 1.025 | 1.4 | **2.85** |
| 1206 | the maker | 1.90 to 2.10 | 1.00 to 1.20 | 1.50 to 1.70 | 4.10 to 4.30 |
| | KiCad | **1.8** | 1.125 | **1.75** | **4.05** |

Qixi draws the maker's own pads, by the middle of a range, where its version can; an older Qixi places KiCad's footprint. Not for 0603: there the maker's gap and two pads add up to 2.2 mm, but it prints 2.05 to 2.15 over both, so that size stays KiCad's.

## Known gaps

- Nobody has checked this part or measured one. An AI read the numbers from the datasheet.
- The values and LCSC numbers come from a list of JLCPCB's Basic and Preferred parts read between September and November 2026, not from the datasheet. Six of the 289 parts' pages at LCSC were opened.
- LCSC still links the older V.3 of the datasheet to five of those six. The ratings used here are the same in both.
- JLCPCB's list gives a wider temperature coefficient than the datasheet for nine parts: 0603 1, 2.2, 4.7 and 10 Ω and 1206 10 Ω (±400 ppm/K against ±200), and 0805 33 and 68 Ω and 0603 27 and 56 Ω (±200 against ±100). The datasheet's are used.
- The temperature coefficient holds from -55 to 125 °C. The parts work up to 155 °C, and the datasheet says nothing about it above 125 °C.
- C22818 (0603, 16 kΩ) stands in JLCPCB's list with "SMT业务专用" (for the assembly service only) after its part number, and without a maker.
- No simulation model of its own: nothing here describes noise, inductance or the temperature coefficient to a simulator.
- Each type's LCSC number is in the table `views/datasheet/data/ordering.csv`. Qixi as it was when this was made didn't carry it over to a placed part.
- No 3D shape: the format has room for one per part, and this one has four sizes.
- The footprints are names in KiCad's own library (`Resistor_SMD:R_…`), not files here.
- Some types are Basic parts at JLCPCB and some Preferred; the library says it only once per cell, so it says neither here. That can change; look at JLCPCB's page before you order.
