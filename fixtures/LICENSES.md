# Licences of the test fixtures

`fixtures/` holds test data. Most of it is made by the project's own scripts or written by the project's agents and tests, and is made up for testing. This file says, for each folder, where its content came from and under what terms.

"Project-made" means the project wrote it (by hand, by a build script, or by running Qixi itself). It falls under Qixi's own licence, which is not decided yet.

Items that were marked **UNVERIFIED** were checked by an agent (claude-opus-5-5, 2026-12-16) against the files and their git history. These findings are not yet reviewed by a person. Items marked **NEEDS A PERSON** are still open, with the exact question.

## Third-party material in fixtures, in short

| What | Where | Licence or status |
|---|---|---|
| KiCad library symbols embedded in test schematics | `kicad/`, `hub/kicad/`, `v25-walkthrough/kicad/`, and Zhinü copies of these designs in other folders | CC-BY-SA 4.0 with KiCad's design exception |
| Footprints named after KiCad library footprints | `board/`, `footprints/` (hand-written for tests); `led/…/exports/layout/` and its Gerbers (copied from KiCad's library) | `board/`, `footprints/`: project-made. `led/`: CC-BY-SA 4.0 with KiCad's design exception (see below) |
| JLC / LCSC part rows | `hub/jlc-parts-agent-list.csv`, `led/workspace/libraries/jlc/`, `parts/jlc-small.csv` | Facts from JLC's public parts list (8 + 9 rows, 3 cells); **NEEDS A PERSON** for JLC's site terms (see below) |
| Datasheet extracts | `hub/workspace/common/datasheets/TLV733P/`, `datasheets/gl55-kb17/` | Facts and one-line quotes from makers' datasheets; low risk, attribution line added (see below) |
| Makers' datasheet PDFs | none | Not in the repository |
| KiCad demo designs | none | Read where KiCad installs them, never copied |

## Each folder

### `agent-evals/`
Questions, expected answers and recorded model replies for a developer test of how agents answer "it doesn't work" questions. Project-made. The questions are written for the test; the recorded replies are output of AI models run by the project.

### `board/`
`jlc/jlc-demo.kicad_pcb` and `tiny/tiny.kicad_pcb`: small KiCad boards written for the board import and JLC fab-package tests. Project-made. Their footprints use KiCad library names (`Resistor_SMD:R_0603_1608Metric`, `Package_SO:SOIC-8_3.9x4.9mm_P1.27mm`, …) with pads written for the test. Checked 2026-12-16: both files were written by hand in the commits that added them (`db21c08c`, 2026-11-14, board import; `03a505b2`, 2026-11-22, JLC fab package), with made-up UUIDs and no generator. Each footprint is a few pads and at most one Fab line, with no KiCad library body (no courtyard, silkscreen, `descr` or `tags`). The 0603 pads use the same size and position as KiCad's `R_0603_1608Metric` (0.8 × 0.95 mm at ±0.825 mm, round-rect 0.25). Those are dimensions from the IPC land-pattern standard, i.e. facts, not a copied body. Project-made.

### `board-text/`
`silk45.kicad_pcb`: a one-footprint board with rotated silkscreen text, for comparing text checks with `kicad-cli`. Project-made.

### `bundles/`, `faults/`, `ink/`, `layout/`, `sketch/`
TypeScript files that build test designs, ink and sketches in code. Project-made.

### `cards/`
A whole knowledge base (cards, a workstation, a server line) built through the command API by `cards/build.ts`. `kb-v6/` is an older frozen copy kept for migration tests. Made-up parts and part numbers. Project-made.

### `datasheets/`
- `ZA6202.pdf`, `ZD4150.pdf`, `ZL3301.pdf`, `ZL3301_revB.pdf`, `ZQ2404.pdf`, `ZRC_L.pdf`: made-up datasheets for parts that don't exist, written by `datasheets/build.ts` with the project's own PDF writer (`pdf.ts`). Project-made.
- `real/entries.json`: for tests on real datasheets. It holds the datasheets' web addresses, checksums and a few package dimensions read off the pages. The PDFs themselves are not included; `scripts/fetch-test-datasheets.sh` downloads them to a local cache. The dimensions are facts. Checked 2026-12-16: URLs, checksums and a handful of package dimensions are facts and references. No permission or attribution is needed. The PDFs stay out of the repository (the fetch script downloads them on the developer's machine).
- `gl55-kb17/`: a library cell for the Senba GL55 series photoresistor (GL5528 and family), kept as test data for a knowledge base migration. It holds a reading of the maker's datasheet: pin and characteristic values with short quoted phrases. The maker's PDF is not included; `C125627.pdf` is a 125-byte stand-in saying so. Checked 2026-12-16: `datasheet.json` (1.6 kB) holds no pins or characteristics, only extraction notes. `knowledge/family.json` holds a table of numeric values for each part of the family (max voltage, power, peak wavelength, light and dark resistance, gamma, rise and fall times) with page references. No figures or prose. These are facts. **ACTION** (courtesy): add "Values read from Senba's GL55 series datasheet (LCSC C125627)" to the cell's README. **Done** (batch 39 n3): the last line of `libraries/parts/GL55-GL56/README.md`.

### `debug/`
A divider design with a hand-built debug tree, written by `debug/build.ts` in Zhinü's own format. Project-made.

### `footprints/`
`Zhinu_Test.pretty/`: five footprints (`C_0402_Test`, `R_0603_Test`, `SOT-23-5_Test`, `SOT-23_Test`, `USB_C_Power_Test`) written for the footprint tests. Project-made. Checked 2026-12-16: added in commit `e909421e` (2026-11-22). Each file says `(generator "zhinu-fixture")` and "Made-up … test fixture" in its `descr`, and has its own names (`*_Test`), 11–19 lines, and simple `fp_rect` outlines. Not copied from KiCad's library.

### `hub/`
A dry-run USB hub design, kept as a whole knowledge base, made by an agent driving Qixi.
- `kicad/usb-hub-dry-run.kicad_sch` embeds symbols from KiCad's libraries (`Device:R`, `Device:C`, `Connector:USB_A`, `Power_Protection:USBLC6-2SC6`, `power:*` and others): CC-BY-SA 4.0 with KiCad's design exception. The rest of the design is project-made.
- `workspace/common/datasheets/TLV733P/TLV733P.datasheet.json`: a reading of Texas Instruments' TLV733P LDO datasheet (literature number SBVS235, revision C): the pin table, electrical characteristics and short quoted sentences such as pin descriptions. The PDF is not included. Checked 2026-12-16: 6 pin rows, 36 characteristic rows (values with parameter and condition labels), one package outline (dimensions) and 0 figures. The only prose is three one-line pin descriptions. Facts, with a very small functional quote; low risk. **ACTION** (courtesy): add "Values read from TI TLV733P datasheet SBVS235C (July 2019), © Texas Instruments". **Done** (batch 39 n3): the reading's `attribution` field. **NEEDS A PERSON**: before the public release, keep the three pin descriptions verbatim or reword them.
- `ZQ2404` (datasheet, symbol, footprint, PDF): a made-up part from `datasheets/build.ts`. Project-made.
- `jlc-parts-agent-list.csv`: 8 rows from JLC's public parts list (LCSC number, maker's part number, package, maker, a one-line description, basic or extended). Facts: each row names a real part and its catalogue number; the descriptions are short and functional. Individual facts are not protected. EU database right protects only a substantial part of a database, and 8 rows out of JLC's hundreds of thousands are not one. **NEEDS A PERSON**: whether JLC's / LCSC's website terms of use (a contract, not copyright) forbid reusing rows. They were not checked: a person should read https://jlcpcb.com's terms before the public release. Low risk; the fix if needed is to replace the descriptions with the project's own words.

### `ic-design/`
Scripts that generate a large IC-like design on demand. Nothing generated is committed. Project-made.

### `kicad/`
Small KiCad test designs (`rc_filter`, `buses`, `opamp_units`, `sim_tube`, …) with the nets each is meant to have (`expected.json`). Written by `kicad/build.ts`. The designs are project-made, but each schematic embeds copies of the symbols it uses, taken from the KiCad symbol libraries installed on the machine that ran the build (`Device:R`, `Device:C`, `Valve:ECC81`, `power:GND`, …). Those symbols are under CC-BY-SA 4.0 with KiCad's design exception, which allows them to be used in designs under any licence.

### `led/`
A second dry run: a USB-powered LED, as the workspace was left (design, routed board, exports, JLC fab package, Gerbers) plus a transcript of the agent's tool calls. Made by an agent driving Qixi. Project-made, except:
- `workspace/libraries/jlc/cells/`: three part cells built from JLC / LCSC parts-list rows (a USB-C receptacle, a 1 kΩ resistor, a red LED). Facts. JLC's terms: **NEEDS A PERSON**, as for `hub/`.
- `…/exports/layout/usb-led.kicad_pcb` and the Gerbers in the fab package: the board as Zhinü exported it. Its footprints carry KiCad library names (`Connector_USB:USB_C_Receptacle_GCT_USB4125-xx-x_6P_TopMnt_Horizontal`, `LED_SMD:LED_0603_1608Metric`, `Resistor_SMD:R_0603_1608Metric`). Checked 2026-12-16: **the geometry came from KiCad's footprint library.** Zhinü reads footprints from the person's KiCad install by default (`packages/server/src/footprints.ts`). Every pad of the USB-C footprint matches `Connector_USB.pretty/USB_C_Receptacle_GCT_USB4125-xx-x_6P_TopMnt_Horizontal.kicad_mod` in KiCad 9 exactly, and it carries KiCad's "PCB Edge" text. So these footprints, and the Gerbers made from them, are CC-BY-SA 4.0 with KiCad's design exception. The exception waives article 3 (attribution and share-alike) for designs and "any generated files which use data provided as part of the Licensed Material" (https://www.kicad.org/libraries/license/). A test design like this one may be redistributed under any licence. Nothing to change. Optional: a line naming KiCad's libraries as the source.

### `libraries/`
`zhinu-test/`: a test part library with one made-up 0603 resistor (made-up maker, part number and LCSC number). Written by `libraries/build.ts`. Project-made.

### `niulang/`
- `ecc83-kb/`: Niulang's demo knowledge base, written by `niulang/build.ts`. The enclosures are written by Niulang's own STEP writer. The board is KiCad's `ecc83` demo, which is GPL, so it is **read where KiCad installs it and not included**; the cell only points at it.
- `cube-pyramid-line/`: a solid made by OpenCascade from a project sketch, with a line on it, for a Niulang test. Project-made.
- `floss-pick/`: a small part's sketches and features. Project-made.

### `paper-schematic/`
A made-up wiring drawing in the style of an old vehicle manual, drawn by `paper-schematic/build.ts`, with the reading an image model would give of it. Invented for the test, not copied from any manual. Project-made.

### `parts/`
`jlc-small.csv`: a short parts list in the column layout of JLC's parts spreadsheet. The LCSC numbers, part numbers and descriptions follow real parts; prices and stock are made up. Facts plus made-up values. JLC's terms: **NEEDS A PERSON**, as for `hub/`.

### `porting/`
A "hand-drawn" schematic picture drawn by `porting/build.ts` (wobbly strokes made by code, not traced from anything) and its true netlist. Project-made.

### `sim-models/`
Behavioural Verilog-A models of a 1N4148 diode, a 16 MHz crystal and an AMS1117-3.3 regulator, written by an AI agent from the parts' published characteristics as examples. The part numbers name real parts; the model code is project-made. Not makers' models.

### `unit/`
Made-up unit records, traveler barcodes and test logs. Nothing here is a real product or serial. Project-made.

### `v25-walkthrough/`
The `kicad/rc_filter` design saved in an older Zhinü format, with one walkthrough, kept frozen for a migration test. Project-made, except the KiCad library symbols carried in `kicad/rc_filter.kicad` (CC-BY-SA 4.0 with the design exception).

### `workbench/`
A made-up two-page datasheet PDF for a part that doesn't exist (written by `make-pdf.ts`), a step-response CSV and a small parts CSV. Project-made.

## Other test data outside `fixtures/`

- `apps/niulang/test/fixture-kb/`: a stand-in "ECC83 board" for Niulang's tests. Its board shape and STEP are made by the project's own builder, not taken from KiCad's demo. Project-made.
- Test designs for the Altium and OrCAD importers are open-source designs downloaded by `scripts/fetch-test-designs.sh` into a local cache. They are not in the repository.
