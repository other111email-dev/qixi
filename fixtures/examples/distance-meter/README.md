# Distance meter

An example that came with Qixi. It is a cell like any other: change it, break it, delete it.

An HC-SR04 (U1) measures how far away something is: the Uno's D9 triggers it, and its echo on D10 stays high as long as the sound takes there and back.

- **Schematic:** `views/schematic/`
- **Program:** `views/code/distance-meter/`, its source and a build of it, so it plays without the Arduino tools

**Try it.** Press Play on the breadboard, click the sensor and move its distance: the serial window follows. **From** says where the distance comes from: a slider, a fixed value, or a curve from a file with seconds and millimetres.

**What is simulated.** The sensor's figures are those of Elecfreaks' data sheet: 2 cm to 4 m, sound at 340 m/s. One flat obstacle straight ahead is simulated. Outside its range the echo stays low here; the data sheet doesn't say what a real one does.

A simulation in full SPICE leaves the sensor out: it has no SPICE model here.
