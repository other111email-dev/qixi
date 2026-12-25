# Knob arm

An example that came with Qixi. It is a cell like any other: change it, break it, delete it.

A knob turns a small servo through an Arduino Uno, and the servo turns an arm with a weight on its end. The program sets the angle; the arm's weight slows or stalls the servo; the current that takes goes back into the circuit, and the servo's supply sags. All of it is one run.

- **Schematic:** `views/schematic/`
- **Program:** `views/code/knob-arm/`, its source
- **Arm:** `views/3d/` and `views/assembly/`, a stand, an arm and a weight, made in Niulang
- **What turns what:** `views/code/servo-arms.json`: M1 turns the arm, which stands level at the servo's 0°

**It comes without a build.** The program uses Arduino's Servo library, which isn't part of Qixi. Play in Zhinü's Code window builds it with the Arduino tools on your computer; if the library isn't there, the window says how to get it.

**Try it.** Open the arm in Niulang, press **Simulate…** under Motion on its card, then **Play**, and turn RV1. With the 50 g weight the servo lifts the arm at about a quarter of its strength. Press Stop, click the weight's 50 g, type 250, press Enter, and play again: near level the arm asks for more than the servo has. It sinks to where its load is just what the servo can hold, and the servo takes its stall current. In Zhinü, the Code window and the Plot show the same run.

**The figures.** The servo is a Feetech FS90; its pulse range, speed, currents and stall torque are those of its specification V1.0, named in M1's `Zhinu.Sim.Source` field. The weight, and the 1 ohm between the 6 V supply and the servo, are chosen for this example. What a servo can give is taken to fall in a straight line from its stall torque to nothing at its speed without load, and its current to rise in a straight line with its torque. The gears' own friction, the arm's bending and the servo's warming up are left out.

**Before you build it for real.** A servo mustn't be left stalled: it gets hot. The servo has a supply of its own here, with its ground joined to the Uno's.
