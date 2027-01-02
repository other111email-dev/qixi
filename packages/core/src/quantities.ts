/**
 * The shared list of quantity and condition names for datasheet claims (Qixi Q0036, batch 37 X1; X0's recommendation,
 * docs/batch-36-reports/X0.md): our own short names as the keys, each with an optional `same_as` block of ids in other
 * vocabularies, the way an Asset Administration Shell property carries semantic ids. Ben, 2026-12-14: "list can grow
 * with flag" (a knowledge base may use a word not here: allowed, and flagged by `zhinu kb check` and `datasheet issues`,
 * as the knowledge engine does with kinds); "yes take recommendations" (X0's ids).
 *
 * Credits and licences (checked 2026-12-14, batch-37.md X1):
 * - Quantity kinds from QUDT (qudt.org), CC BY 4.0: `qudt` is the local name under http://qudt.org/vocab/quantitykind/.
 *   The names were written from QUDT's naming scheme; the entry pages weren't opened tonight (X0's note), so check them
 *   before relying on one in an export.
 * - Units as UCUM codes (ucum.org, Regenstrief Institute; free, royalty-free; meanings unchanged).
 * - IEC CDD (cdd.iec.ch, IEC 61360-4 / IEC 62720), IEC as the source: IRDIs, names and units are "free attributes"
 *   (licence §5). `iec_cdd` is filled only where an IRDI was read from the CDD itself; none was tonight, so every slot is
 *   empty, never guessed (no invented numbers, Ben 2026-12-14). No definitions are copied, and never the whole dictionary.
 * - ECLASS: describing products with ECLASS needs a fee-based licence, so `eclass` is always empty in what Zhinü ships; a
 *   person may keep ids that came with a supplier's data.
 *
 * Portable (D0019).
 */

export interface QuantityEntry {
  name: string;
  /** For people: what it is, in a few words (ours, not a dictionary's definition). */
  label: string;
  /** "quantity" (what a claim states) or "condition" (what it holds at); some are both. */
  role: "quantity" | "condition" | "both";
  /** The UCUM unit a value is given in by default ("Ohm", "V", "lx", "Cel"); a claim may give its own. */
  unit: string;
  same_as: {
    /** QUDT quantity kind (local name under http://qudt.org/vocab/quantitykind/). */
    qudt: string;
    ucum: string;
    /** IEC CDD IRDI, only when read from the CDD; empty otherwise. */
    iec_cdd?: string;
    /** Always empty in what Zhinü ships (licence). */
    eclass?: string;
  };
  /** Other spellings datasheets print ("R10", "Light resistance"), matched case-insensitively. */
  aliases?: string[];
}

const q = (name: string, label: string, role: QuantityEntry["role"], unit: string, qudt: string, aliases?: string[]): QuantityEntry => ({ name, label, role, unit, same_as: { qudt, ucum: unit, iec_cdd: "", eclass: "" }, ...(aliases ? { aliases } : {}) });

/** The words Zhinü ships (a knowledge base adds its own; new words are flagged, not refused). */
export const QUANTITIES: readonly QuantityEntry[] = [
  // conditions
  q("illuminance", "Illuminance on the part", "condition", "lx", "Illuminance", ["lux", "light"]),
  q("irradiance", "Irradiance", "condition", "W/m2", "Irradiance"),
  q("temperature", "Ambient or case temperature", "both", "Cel", "Temperature", ["ta", "tc", "ambient temperature"]),
  q("frequency", "Frequency", "both", "Hz", "Frequency", ["f"]),
  q("wavelength", "Wavelength of light", "both", "nm", "Wavelength", ["lambda"]),
  q("supply_voltage", "Supply voltage", "both", "V", "Voltage", ["vcc", "vdd", "vin", "vs"]),
  q("load_current", "Load or output current", "both", "A", "ElectricCurrent", ["iout", "il"]),
  q("load_resistance", "Load resistance", "condition", "Ohm", "Resistance", ["rl"]),
  q("load_capacitance", "Load capacitance", "condition", "F", "Capacitance", ["cl"]),
  q("time", "Time (a curve's x axis)", "condition", "s", "Time"),
  // quantities
  q("resistance", "Resistance", "quantity", "Ohm", "Resistance", ["r"]),
  q("light_resistance", "Resistance when lit (at the condition's illuminance)", "quantity", "Ohm", "Resistance", ["r10", "light resistance"]),
  q("dark_resistance", "Resistance in the dark", "quantity", "Ohm", "Resistance", ["rdark", "dark resistance"]),
  q("gamma", "Slope of log R against log illuminance", "quantity", "1", "Dimensionless", ["γ"]),
  q("spectral_peak", "Wavelength of peak response", "quantity", "nm", "Wavelength", ["peak", "spectral peak"]),
  q("relative_response", "Response relative to the peak", "quantity", "%", "DimensionlessRatio"),
  q("rise_time", "Rise time", "quantity", "s", "Time", ["tr", "rise"]),
  q("fall_time", "Fall time", "quantity", "s", "Time", ["tf", "fall"]),
  q("max_voltage", "Maximum voltage", "quantity", "V", "Voltage", ["vmax"]),
  q("max_power", "Maximum power dissipation", "quantity", "W", "Power", ["pmax", "pd"]),
  q("power", "Power", "quantity", "W", "Power"),
  q("operating_temperature", "Operating temperature range", "quantity", "Cel", "Temperature", ["temp", "operating temperature"]),
  q("forward_voltage", "Forward voltage", "quantity", "V", "Voltage", ["vf"]),
  q("forward_current", "Forward current", "quantity", "A", "ElectricCurrent", ["if"]),
  q("reverse_voltage", "Reverse voltage", "quantity", "V", "Voltage", ["vr"]),
  q("reverse_current", "Reverse (leakage) current", "quantity", "A", "ElectricCurrent", ["ir"]),
  q("output_voltage", "Output voltage", "quantity", "V", "Voltage", ["vout", "vo"]),
  q("dropout_voltage", "Dropout voltage", "quantity", "V", "Voltage", ["vdo", "dropout"]),
  q("quiescent_current", "Quiescent current", "quantity", "A", "ElectricCurrent", ["iq"]),
  q("input_offset_voltage", "Input offset voltage", "quantity", "V", "Voltage", ["vos", "vio"]),
  q("input_bias_current", "Input bias current", "quantity", "A", "ElectricCurrent", ["ib"]),
  q("gain_bandwidth", "Gain-bandwidth product", "quantity", "Hz", "Frequency", ["gbw", "gbp"]),
  q("slew_rate", "Slew rate", "quantity", "V/s", "Speed", ["sr"]),
  q("capacitance", "Capacitance", "quantity", "F", "Capacitance", ["c"]),
  q("inductance", "Inductance", "quantity", "H", "Inductance", ["l"]),
  q("tolerance", "Tolerance of the nominal value", "quantity", "%", "DimensionlessRatio"),
  q("temperature_coefficient", "Temperature coefficient", "quantity", "ppm/K", "TemperatureCoefficient", ["tcr", "tc"]),
  q("thermal_resistance", "Thermal resistance", "quantity", "K/W", "ThermalResistance", ["rth", "θja", "theta ja"]),
  q("efficiency", "Efficiency", "quantity", "%", "DimensionlessRatio"),
  q("output_power", "Output power", "quantity", "W", "Power", ["pout"]),
  q("output_current", "Output current", "quantity", "A", "ElectricCurrent", ["io"]),
  // a pin is a claim too (Ben, 2026-12-14: "Pins as claims. I've seen them be wrong before")
  q("pin", "A pin: number, name and function per package", "quantity", "1", "Dimensionless"),
];

const BY_NAME = new Map(QUANTITIES.map((e) => [e.name, e]));
const BY_ALIAS = new Map(QUANTITIES.flatMap((e) => [[e.name.toLowerCase(), e] as const, ...(e.aliases ?? []).map((a) => [a.toLowerCase(), e] as const)]));

/** A shipped word by name; undefined: not shipped (allowed, flagged). */
export const quantityEntry = (name: string): QuantityEntry | undefined => BY_NAME.get(name);
/** A printed parameter name or symbol → a shipped word, when one matches exactly (case-insensitive); else undefined. */
export const quantityFor = (printed: string | undefined): string | undefined => (printed ? BY_ALIAS.get(printed.trim().toLowerCase())?.name : undefined);
/** Is this word in the shipped list, or among a knowledge base's own? */
export const knownQuantity = (name: string, own: readonly string[] = []) => BY_NAME.has(name) || own.includes(name);
