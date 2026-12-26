# Thermometer

An example that came with Qixi. It is a cell like any other: change it, break it, delete it.

A TMP36 temperature sensor (U1) gives the Uno's A0 a voltage: 0.5 V at 0 °C and 10 mV more for each degree. The program turns it back into degrees and sends them over serial.

- **Schematic:** `views/schematic/`
- **Program:** `views/code/thermometer/`, its source and a build of it, so it plays without the Arduino tools

**Try it.** Press Play on the breadboard, click the sensor and move its temperature: the serial window follows. **From** says where the temperature comes from: a slider, a fixed value, or a curve from a file with seconds and degrees.

**What is simulated.** The sensor's figures are those of Analog Devices' data sheet (Rev. C). It is exact and follows at once here; a real one may be 1 to 3 °C off and takes time to warm up.

A simulation in full SPICE leaves the sensor out: it has no SPICE model here.
