/** What the library calls each kind of part, in the editor and on qixi.app's parts page. */
import type { PartKind } from "@zhinu/core";

export const KIND_NAME: Record<PartKind, string> = {
  resistor: "Resistors", potentiometer: "Potentiometers", capacitor: "Capacitors", inductor: "Inductors", diode: "Diodes", led: "LEDs", zener: "Zener diodes",
  "bjt-npn": "NPN transistors", "bjt-pnp": "PNP transistors", "mosfet-n": "N-MOSFETs", "mosfet-p": "P-MOSFETs",
  opamp: "Op amps", comparator: "Comparators", crystal: "Crystals", switch: "Switches", fuse: "Fuses", connector: "Connectors", source: "Sources", battery: "Batteries",
  power: "Power symbols", nport: "N-port blocks", ic: "ICs", module: "Modules", other: "Other",
};
