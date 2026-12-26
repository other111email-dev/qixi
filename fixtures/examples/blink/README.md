# Blink

An example that came with Qixi, and a good first one. It is a cell like any other: change it, break it, delete it.

An Arduino Uno (A1) switches an LED (D1) on and off, half a second each. The LED is on the Uno's pin D9, through a 220 ohm resistor (R1) that keeps the current small enough for both.

- **Schematic:** `views/schematic/`
- **Program:** `views/code/blink/`, the source and what was built from it
- **Firmware for simulations:** `views/simulation/firmware/`, set on A1

**Do it step by step:** right-click the empty schematic, Play walkthrough, First project: Blink. Or type `/play` in the chat.

It comes built, so it runs with no Arduino tools on the computer. Changing the program needs them.

The LED's diode numbers are made up for the example (about 1.8 V at 14 mA, like a red LED), not a real part's.
