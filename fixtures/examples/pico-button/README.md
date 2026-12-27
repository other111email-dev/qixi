# Pico button

An example that came with Qixi. It is a cell like any other: change it, break it, delete it.

A Raspberry Pi Pico (A1) lights an LED (D1) while a button (SW1) is held down. The button joins GP2 to ground, and the Pico's own pull-up keeps GP2 high when nobody presses. The LED is on GP16, through a 330 ohm resistor (R1).

- **Schematic:** `views/schematic/`
- **Program:** `views/code/pico-button/`, its source and a build of it, so it plays without the Arduino tools

**Try it.** Press Play on the breadboard and hold SW1 down with the mouse: the LED is on until you let go. Serial output counts the presses. Then swap the two states in the program, so that the LED goes off while you hold the button, and build it (that needs Arduino's board package for the Pico, "Arduino Mbed OS RP2040 Boards").

