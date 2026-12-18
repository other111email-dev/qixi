# Unit-context examples (D0070)

Fake data for trying and testing the traveler-scan context. Nothing here is a real product or serial.

- `units.json`: adapter (1), local file, JSON. Two units; scanning `TRV-1001`, `U-1001` or a board serial (`B-1001-1`) finds the first.
- `units.csv`: the same as CSV, one row per board.
- `test-logs/`: adapter (2), a test-log folder in the generic CSV and JSON formats. `U-1001` failed the 3V3 rail at ICT.
- `unit-context.json`: a config using all of the above with the repo's test designs (`fixture/rc_filter` as board `RCF-100` rev B, `fixture/opamp_units` as `OPA-200` rev A). Paths are relative to the repo root; replace them with absolute paths when copying it to `~/.config/zhinu/unit-context.json`. The MES adapter is present but off.
- Barcodes to try (type them fast, or paste into the unit panel's scan field):
  - `TRV-1001` (an ID only)
  - `SN=U-2002;PN=AMP-2;REV=A;STEP=FCT;board1.sn=B-2002-1;board1.design=OPA-200;board1.rev=A;board1.fw=2.0.1` (data on the label)
