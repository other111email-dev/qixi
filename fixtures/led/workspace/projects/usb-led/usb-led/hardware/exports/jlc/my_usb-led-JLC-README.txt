JLCPCB fab package for layout.json, written by Zhinü 2026-12-01.

Upload my_usb-led-gerbers.zip on JLC's order page (Gerbers + drill, 10 files).
For assembly, upload my_usb-led-BOM-JLC.csv as the BOM and my_usb-led-CPL-JLC.csv as the CPL (pick and place).

BOM: 3 lines, 3 parts. CPL: 3 placements (0 on the bottom).

Gerbers and drill files written by Zhinü's own writers (D0275). 3 texts (reference designators and other silkscreen text) are NOT in the Gerbers: Zhinü has no stroke font yet. Write the package with kicad-cli (writer "kicad") to have them.
Silkscreen: 7 lines thinner than JLCPCB 2-layer FR-4, 1.6 mm, 1 oz's 0.15 mm minimum (Connector_USB:USB_C_Receptacle_GCT_USB4125-xx-x_6P_TopMnt_Horizontal, LED_SMD:LED_0603_1608Metric, Resistor_SMD:R_0603_1608Metric) plotted 0.15 mm wide, so they print; the board itself is unchanged.
Check: the zip reads back with 9 layers and the drill file(s).
