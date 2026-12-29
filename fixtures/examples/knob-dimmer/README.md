# Knob dimmer

An example that came with Qixi. It is a cell like any other: change it, break it, delete it.

A knob dims an LED through an Arduino Uno. The knob (RV1) goes to the Uno's A0. Its D9 switches the LED (D1, through R2) quickly on and off, on for longer the further the knob is turned. D9 also feeds a small filter (R1, C1), whose output, the net FILT, is close to a steady voltage.

- **Schematic:** `views/schematic/`
- **Program:** `views/code/knob-dimmer/`, the source and what was built from it
- **Firmware for simulations:** `views/simulation/firmware/`, set on A1

The program also sets D7 as an output for a buzzer that isn't wired. That is on purpose: comparing the program's pins with the schematic should point it out.

The LED's diode numbers are made up for the example (about 1.8 V at 14 mA, like a red LED), not a real part's.
