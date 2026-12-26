# Room climate

An example that came with Qixi. It is a cell like any other: change it, break it, delete it.

A DHT22 (U1) sends temperature and humidity over one wire to the Uno's D2, which R1 pulls up.

- **Schematic:** `views/schematic/`
- **Program:** `views/code/room-climate/`, its source and a build of it, so it plays without the Arduino tools

**Try it.** Press Play on the breadboard, click the sensor and move its temperature or humidity: the next reading, about two seconds later, has it. **From** says where each value comes from: a slider, a fixed value, or a curve from a file.

**What is simulated.** The timing and the bits are those of Aosong's data sheet. It is exact and follows at once here; a real one may be 0.5 °C and 2 to 5 % off and takes seconds to follow.

A simulation in full SPICE leaves the sensor out: it has no SPICE model here.
