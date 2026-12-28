# Knob servo

An example that came with Qixi. It is a cell like any other: change it, break it, delete it.

A knob turns a hobby servo's arm through an Arduino Uno, and a buzzer plays a note that goes up with the angle. The knob (RV1) goes to the Uno's A0. Its D9 sends the servo (M1) a pulse 50 times a second; the pulse's width says the angle. D8 drives the buzzer (BZ1).

- **Schematic:** `views/schematic/`
- **Program:** `views/code/knob-servo/`, its source

**It comes without a build.** The program uses Arduino's Servo library, which isn't part of Qixi. The first Play builds it with the Arduino tools on your computer; if the library isn't there, the Code window says how to get it.

**What the live run does.** It measures the pulses on D9 and turns the arm to the angle they ask for, no faster than the servo's data sheet says. The figures (pulse range, speed, currents) are those of the Parallax Standard Servo (#900-00005) guide v3.0; the servo's `Zhinu.Sim.Source` field names it. Another servo has other figures: change them in its `Zhinu.Sim.Params` field. The buzzer's pitch is the program's; how loud it is and what it sounds like aren't simulated.

**Before you build it for real.** Here the servo takes its power from the Uno's 5 V pin. That only suits a small servo with a light arm: the one above can take more than 500 mA under load, says its guide. Otherwise give the servo a supply of its own and join the grounds. The buzzer is the kind without a tone of its own ("passive").

A simulation in full SPICE leaves the servo and the buzzer out: neither has a SPICE model here.
