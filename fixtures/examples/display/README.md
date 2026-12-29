# Display

An example that came with Qixi. It is a cell like any other: change it, break it, delete it.

The Uno writes to a 16x2 character display (DS1) over six wires: a greeting on the first line, and the seconds it has run on the second. The knob RV1 sets the display's contrast.

- **Schematic:** `views/schematic/`
- **Program:** `views/code/display/`, its source and a build of it, so it plays without the Arduino tools

**Try it.** Press Play on the breadboard and read the display. Click RV1 and turn it: the text fades, and at one end it can't be seen. Click DS1: its card has the text too, and says why when the glass is blank. Then change the greeting in the program and build it (that needs the Arduino tools).

**What is simulated.** The display follows Hitachi's HD44780U data sheet: its commands, its memory and how long each takes. How dark the text looks at a contrast voltage is chosen, not from a sheet. The display and its light take no current here.

A simulation in full SPICE leaves the display out: it has no SPICE model here.
