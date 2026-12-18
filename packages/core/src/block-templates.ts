/**
 * Block templates (PLAN §5.8 items 4–5, D0133): what a sketch block becomes when it is expanded
 * by plain code, with no model. One template per role: the parts (KiCad 9 library symbols, the
 * first one the library has), their values and footprints, and how their pins join up. Nets are
 * named symbolically and bound per block by block-expand.ts:
 *
 * - `GND`; `@in` the power coming in on a link; `@out` the power going out; `@supply` the rail
 *   that feeds this block's ICs (its incoming power, else the nearest rail upstream, else +3V3).
 * - `@<port>.<signal>`: a signal shared with a linked block, e.g. `@can.tx` on the MCU and on the
 *   CAN transceiver become one net "CAN_TX" when a link joins them.
 * - `~<name>`: a net inside the block (a regulator's SW node), drawn as wires by the router.
 *
 * Templates are starting points to review, not finished designs: always proposals. Values follow
 * the parts' datasheets' typical application circuits (AP63203 datasheet fig. "Typical
 * Application Circuit"; SN65HVD230 datasheet §9.2; STM32F103 AN2586 "Getting started with
 * STM32F10x hardware development" §2–§4; USB Type-C spec R1.3 §4.5.1.3, Rd = 5.1 kΩ for a sink).
 * Placement is computed (block-expand.ts), not stored here.
 */

import type { LibSymbol, Rotation } from "./model.ts";

export interface TemplatePart {
  /** Short key used in pin references ("U", "CIN"). */
  key: string;
  /** Library ids, first available wins. */
  lib: string[];
  value?: string;
  footprint?: string;
  /** Sit next to this pin ("U.IN") when placed. */
  near?: string;
  /** More fields for the placed symbol (e.g. the Reference read from a paper drawing, D0144). */
  fields?: Record<string, string>;
  /** A symbol made for this part (a box with printed terminals, item 23), used instead of `lib`. */
  symbol?: { symbol: LibSymbol; kicad?: string };
  /** Where it goes, as a fraction of the block's box (0..1 each way; a paper drawing's position, item 23). */
  at?: { x: number; y: number };
  rotation?: Rotation;
  /** Placed as this library cell (D0207): a `libraries.place` with its binding (the n-port fallback, D0212). */
  binding?: { library: string; cell: string; parameters: Record<string, string>; why?: string };
}

export interface BlockTemplate {
  role: string;
  /** What it builds, in words (shown in the proposal). */
  summary: string;
  parts: TemplatePart[];
  /** Net name → pins ("U.IN", "CIN.1"); pins by name, or by number for two-pin parts. */
  nets: Record<string, string[]>;
  /** Pins left unconnected on purpose (a no-connect flag). */
  nc?: string[];
  /** Signal ports this block offers to a linked block: port → signals (e.g. can: [tx, rx]). */
  ports?: Record<string, string[]>;
  /** What it puts out when no link names it (a regulator's rail). */
  defaultOut?: string;
  /** Power symbols to flag as driven (PWR_FLAG), for nets that come only from a connector. */
  flags?: string[];
}

const R0603 = "Resistor_SMD:R_0603_1608Metric";
const C0603 = "Capacitor_SMD:C_0603_1608Metric";
const C0805 = "Capacitor_SMD:C_0805_2012Metric";

export const BLOCK_TEMPLATES: BlockTemplate[] = [
  {
    role: "usb-c",
    summary: "USB-C receptacle as a power sink: 5.1 kΩ Rd on CC1 and CC2, VBUS out",
    parts: [
      { key: "J", lib: ["Connector:USB_C_Receptacle_USB2.0_16P"], footprint: "Connector_USB:USB_C_Receptacle_GCT_USB4105-xx-A_16P_TopMnt_Horizontal" },
      { key: "RCC1", lib: ["Device:R"], value: "5.1k", footprint: R0603, near: "J.CC1" },
      { key: "RCC2", lib: ["Device:R"], value: "5.1k", footprint: R0603, near: "J.CC2" },
    ],
    nets: { "@out": ["J.VBUS"], GND: ["J.GND", "J.SHIELD", "RCC1.2", "RCC2.2"], "~CC1": ["J.CC1", "RCC1.1"], "~CC2": ["J.CC2", "RCC2.1"], "@usb.dp": ["J.D+"], "@usb.dm": ["J.D-"] },
    nc: ["J.SBU1", "J.SBU2"],
    ports: { usb: ["dp", "dm"] },
    defaultOut: "VBUS",
    flags: ["@out", "GND"],
  },
  {
    role: "buck",
    summary: "AP63203 synchronous buck, 3.3 V fixed out: input and output capacitors, bootstrap capacitor, inductor",
    parts: [
      { key: "U", lib: ["Regulator_Switching:AP63203WU"] },
      { key: "CIN", lib: ["Device:C"], value: "10u", footprint: C0805, near: "U.IN" },
      { key: "CBST", lib: ["Device:C"], value: "100n", footprint: C0603, near: "U.BST" },
      { key: "L", lib: ["Device:L"], value: "3.9u", footprint: "Inductor_SMD:L_Taiyo-Yuden_NR-40xx", near: "U.SW" },
      { key: "COUT", lib: ["Device:C"], value: "22u", footprint: C0805, near: "U.FB" },
    ],
    nets: { "@in": ["U.IN", "U.EN", "CIN.1"], GND: ["U.GND", "CIN.2", "COUT.2"], "~SW": ["U.SW", "L.1", "CBST.2"], "~BST": ["U.BST", "CBST.1"], "@out": ["L.2", "U.FB", "COUT.1"] },
    defaultOut: "+3V3",
  },
  {
    role: "ldo",
    summary: "AMS1117-3.3 linear regulator with 10 µF in and out",
    parts: [
      { key: "U", lib: ["Regulator_Linear:AMS1117-3.3"] },
      { key: "CIN", lib: ["Device:C"], value: "10u", footprint: C0805, near: "U.VI" },
      { key: "COUT", lib: ["Device:C"], value: "10u", footprint: C0805, near: "U.VO" },
    ],
    nets: { "@in": ["U.VI", "CIN.1"], GND: ["U.GND", "CIN.2", "COUT.2"], "@out": ["U.VO", "COUT.1"] },
    defaultOut: "+3V3",
  },
  {
    role: "mcu",
    summary: "STM32F103C8 with 100 nF per VDD, 1 µF on VDDA, BOOT0 pulled down, NRST capacitor, SWD header; CAN on PA11/PA12",
    parts: [
      { key: "U", lib: ["MCU_ST_STM32F1:STM32F103C8Tx"] },
      { key: "C1", lib: ["Device:C"], value: "100n", footprint: C0603, near: "U.VBAT" },
      { key: "C2", lib: ["Device:C"], value: "100n", footprint: C0603, near: "U.VDD" },
      { key: "C3", lib: ["Device:C"], value: "100n", footprint: C0603, near: "U.VDD" },
      { key: "C4", lib: ["Device:C"], value: "1u", footprint: C0603, near: "U.VDDA" },
      { key: "RB", lib: ["Device:R"], value: "10k", footprint: R0603, near: "U.BOOT0" },
      { key: "CR", lib: ["Device:C"], value: "100n", footprint: C0603, near: "U.NRST" },
      { key: "JSWD", lib: ["Connector_Generic:Conn_01x04"], value: "SWD", footprint: "Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical", near: "U.PA13" },
    ],
    nets: {
      "@supply": ["U.VDD", "U.VBAT", "U.VDDA", "C1.1", "C2.1", "C3.1", "C4.1", "JSWD.Pin_1"],
      GND: ["U.VSS", "U.VSSA", "C1.2", "C2.2", "C3.2", "C4.2", "RB.2", "CR.2", "JSWD.Pin_4"],
      "~BOOT0": ["U.BOOT0", "RB.1"],
      "~NRST": ["U.NRST", "CR.1"],
      "~SWDIO": ["U.PA13", "JSWD.Pin_2"],
      "~SWCLK": ["U.PA14", "JSWD.Pin_3"],
      "@can.tx": ["U.PA12"],
      "@can.rx": ["U.PA11"],
      "@uart.tx": ["U.PA9"],
      "@uart.rx": ["U.PA10"],
      "@usb.dp": ["U.PA12"],
      "@usb.dm": ["U.PA11"],
    },
    ports: { can: ["tx", "rx"], uart: ["tx", "rx"], usb: ["dp", "dm"] },
  },
  {
    role: "can-transceiver",
    summary: "SN65HVD230 3.3 V CAN transceiver: 100 nF, Rs to GND (high speed), 120 Ω termination, CANH/CANL/GND connector",
    parts: [
      { key: "U", lib: ["Interface_CAN_LIN:SN65HVD230"] },
      { key: "C", lib: ["Device:C"], value: "100n", footprint: C0603, near: "U.VCC" },
      { key: "RT", lib: ["Device:R"], value: "120", footprint: R0603, near: "U.CANH" },
      { key: "J", lib: ["Connector_Generic:Conn_01x03"], value: "CAN", footprint: "Connector_PinHeader_2.54mm:PinHeader_1x03_P2.54mm_Vertical", near: "U.CANL" },
    ],
    nets: { "@supply": ["U.VCC", "C.1"], GND: ["U.GND", "U.Rs", "C.2", "J.Pin_3"], "@can.tx": ["U.D"], "@can.rx": ["U.R"], "~CANH": ["U.CANH", "RT.1", "J.Pin_1"], "~CANL": ["U.CANL", "RT.2", "J.Pin_2"] },
    nc: ["U.Vref"],
    ports: { can: ["tx", "rx"] },
  },
  {
    role: "led",
    summary: "LED with a 1 kΩ series resistor from the supply",
    parts: [
      { key: "D", lib: ["Device:LED"], value: "LED", footprint: "LED_SMD:LED_0603_1608Metric" },
      { key: "R", lib: ["Device:R"], value: "1k", footprint: R0603, near: "D.A" },
    ],
    nets: { "@supply": ["R.1"], "~A": ["R.2", "D.A"], GND: ["D.K"] },
  },
];

/** Templates by role; any other role gets the generic fallback: an n-port block with the block's links as pins (block-expand.ts, D0212). */
export const templateFor = (role: string | undefined): BlockTemplate | undefined => BLOCK_TEMPLATES.find((t) => t.role === role);

/** A rail's power-symbol name from what a link is called: "3V3", "3.3 V" → "+3V3"; "5V" → "+5V"; "VBUS" stays. Undefined: not a rail. */
export function railName(label: string | undefined): string | undefined {
  if (!label) return undefined;
  const t = label.trim().replace(/\s+/g, "").toUpperCase();
  if (/^(VBUS|VIN|VCC|VDD|VSYS|VBAT)$/.test(t)) return t;
  const m = t.match(/^\+?(\d+)(?:[V.](\d+))?V?$/);
  if (m) return `+${m[1]}V${m[2] ?? ""}`;
  return undefined;
}

/** Roles that put power out. */
export const POWER_SOURCES = new Set(["usb-c", "usb", "buck", "boost", "ldo", "barrel-jack", "battery"]);
