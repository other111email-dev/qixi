# OLED

An example that came with Qixi. It is a cell like any other: change it, break it, delete it.

The Uno draws on a small OLED display (DS1, 128x64 dots, an SSD1306) over two wires, I2C: SDA on A4 and SCL on A5. It shows a frame, a diagonal from the top left corner, and a square that moves to the right.

- **Schematic:** `views/schematic/`
- **Program:** `views/code/oled/`, its source and a build of it, so it plays without the Arduino tools

**Try it.** Press Play on the breadboard and watch the display. Click DS1: its card says why when it is dark. Then make the square larger in the program and build it (that needs the Arduino tools).

**What is simulated.** The display follows the SSD1306's data sheet: its commands, its memory and its address on the two wires.

A simulation in full SPICE leaves the display out: it has no SPICE model here.
