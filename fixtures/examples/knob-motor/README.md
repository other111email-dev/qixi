# Knob motor

An example that came with Qixi. It is a cell like any other: change it, break it, delete it.

A knob sets the speed of a small DC gear motor. The knob (RV1) goes to the Uno's A0. D9 and D10 go to a DRV8833 (U1), a chip that switches a battery (BT1, 6 V) onto the motor (M1), either way round. D9 stays high. D10 switches about 490 times a second: while it is low the motor is driven, while it is high it is braked.

- **Schematic:** `views/schematic/`
- **Program:** `views/code/knob-motor/`, its source and its build

**What the live run does.** The motor turns by six numbers in its fields: voltage, speed and current turning free, current and torque held still, and the gear ratio. They are those of the maker's page for the 50:1 Micro Metal Gearmotor LP 6V (Pololu item 1098), and its field "Figures from" names it. The page gives the speed as typical, ±20 %, and the current turning free as typical, ±50 %, and calls both stall values theoretical: a real one may differ that much from this run. Another motor has other numbers: type them in. Leave blank what you don't know; Qixi then says what it can't calculate.

**What it doesn't know.** How heavy the motor's rotor is, so how fast it starts and stops is a guess that is the same for every motor. And nothing holds the shaft here: put a number in Load torque to see it slow down. The battery has no inner resistance here either, so its voltage doesn't dip; a real one's does.

**Before you build it for real.** An Uno's pin can't drive a motor: that is what the DRV8833 is for. Join the battery's minus and the Uno's ground. The chip needs its three capacitors close by; on a ready-made board they are there.
