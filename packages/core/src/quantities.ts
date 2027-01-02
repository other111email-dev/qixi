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
 * Since Q0579 the list also holds the names the 104 cells for JLCPCB's Basic parts use (read 2027-01-01), each one thing
 * under one name: an older name of ours is in `was`, so a file that has it is brought to today's name by plain code. What
 * is really different stays apart (supply current and quiescent current, turn-on time and turn-on delay). Whether a number
 * is an absolute maximum or an operating condition isn't in the name: it is the condition `rating`. Units have one spelling
 * here (UCUM's letters, Q0036), with the prefix as printed, so a number never changes: `unitFor`.
 *
 * Portable (D0019).
 */

/** Which state of this list a claim was matched with (`matched.list`): raise it when a name or unit changes its meaning or its name. */
export const QUANTITIES_VERSION = "2";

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
  /** For what is said in words: the only values, when there are few ("compliant"); anything more goes in `at` and `note`. */
  values?: string[];
  /** Names Qixi itself used for the same thing before (Q0579): brought to `name` by plain code. */
  was?: string[];
}

const q = (name: string, label: string, role: QuantityEntry["role"], unit: string, qudt: string, aliases?: string[]): QuantityEntry => ({ name, label, role, unit, same_as: { qudt, ucum: unit, iec_cdd: "", eclass: "" }, ...(aliases ? { aliases } : {}) });
/** Q0579's additions: no QUDT id (none was looked up, so none is given), and our own older names. */
const n = (name: string, label: string, role: QuantityEntry["role"], unit: string, was?: string[], aliases?: string[]): QuantityEntry => ({ ...q(name, label, role, unit, "", aliases), ...(was ? { was } : {}) });
/** Said in words, one of a few. */
const words = (name: string, label: string, values: string[]): QuantityEntry => ({ ...n(name, label, "quantity", ""), values });
/** A shipped entry with our older names for it. */
const was = (e: QuantityEntry, names: string[]): QuantityEntry => ({ ...e, was: names });

/** The words Zhinü ships (a knowledge base adds its own; new words are flagged, not refused). */
export const QUANTITIES: readonly QuantityEntry[] = [
  // conditions
  q("illuminance", "Illuminance on the part", "condition", "lx", "Illuminance", ["lux", "light"]),
  q("irradiance", "Irradiance", "condition", "W/m2", "Irradiance"),
  q("temperature", "Temperature, where the datasheet doesn't say of what", "both", "Cel", "Temperature", ["ta", "tc", "ambient temperature"]),
  q("frequency", "Frequency", "both", "Hz", "Frequency", ["f"]),
  q("wavelength", "Wavelength of light", "both", "nm", "Wavelength", ["lambda"]),
  q("supply_voltage", "Supply voltage", "both", "V", "Voltage", ["vcc", "vdd", "vin", "vs"]),
  q("load_resistance", "Load resistance", "condition", "Ohm", "Resistance", ["rl"]),
  q("load_capacitance", "Load capacitance", "both", "F", "Capacitance", ["cl"]),
  q("time", "Time (a curve's x axis)", "condition", "s", "Time"),
  // quantities
  q("resistance", "Resistance", "quantity", "Ohm", "Resistance", ["r"]),
  q("light_resistance", "Resistance when lit (at the condition's illuminance)", "quantity", "Ohm", "Resistance", ["r10", "light resistance"]),
  q("dark_resistance", "Resistance in the dark", "quantity", "Ohm", "Resistance", ["rdark", "dark resistance"]),
  q("gamma", "Slope of log R against log illuminance", "quantity", "1", "Dimensionless", ["γ"]),
  q("spectral_peak", "Wavelength of peak response", "quantity", "nm", "Wavelength", ["peak", "spectral peak"]),
  n("output_voltage_change", "Output voltage against its value at a reference the page names", "quantity", "%"),
  n("short_circuit_duration", "How long a shorted output is stood", "quantity", "s"),
  n("thermal_characterization_junction_top", "Junction to top of the case, for reckoning only (psi-JT)", "quantity", "K/W"),
  n("thermal_characterization_junction_board", "Junction to board, for reckoning only (psi-JB)", "quantity", "K/W"),
  n("settling_time", "Time until the output stays within a band", "quantity", "s"),
  n("input_noise_voltage_rms", "Input noise voltage over a band", "quantity", "V"),
  n("overload_recovery_time", "Time to come back from an overdriven output", "quantity", "s"),
  n("emi_rejection", "Rejection of radio frequencies at the input (EMIRR)", "quantity", "dB"),
  n("phase_shift", "Phase shift", "quantity", "deg"),
  n("normalized_phase_shift", "Phase shift against its value at 25 °C", "quantity", "1"),
  n("normalized_unity_gain_bandwidth", "Unity-gain bandwidth against its value at 25 °C", "quantity", "1"),
  n("normalized_slew_rate", "Slew rate against its value at 25 °C", "quantity", "1"),
  n("gain", "Gain the circuit is set to", "condition", "1"),
  n("normalized_thermal_impedance", "Transient thermal resistance against the steady one", "quantity", "1"),
  n("small_signal_current_gain", "Small-signal current gain", "quantity", "1"),
  n("phase_angle", "Phase angle", "quantity", "deg"),
  n("input_impedance", "Small-signal input impedance", "quantity", "Ohm"),
  n("voltage_feedback_ratio", "Small-signal voltage feedback ratio", "quantity", "1"),
  n("resistance_change", "Change of the resistance after a test", "quantity", "%"),
  n("relative_intensity", "Light intensity against its value at a reference the page names", "quantity", "1"),
  n("relative_power", "Power allowed, against the rated power", "quantity", "%"),
  n("angle", "Angle from the middle axis", "both", "deg"),
  n("relative_humidity", "Relative humidity", "condition", "%"),
  n("solder_temperature", "Temperature of the solder", "condition", "Cel"),
  n("cycles", "How many times", "condition", "1"),
  n("relative_resistance", "Resistance relative to a reference the page names", "quantity", "%"),
  q("relative_response", "Response relative to the peak", "quantity", "%", "DimensionlessRatio"),
  q("rise_time", "Rise time", "quantity", "s", "Time", ["tr", "rise"]),
  q("fall_time", "Fall time", "quantity", "s", "Time", ["tf", "fall"]),
  q("max_voltage", "Maximum voltage", "quantity", "V", "Voltage", ["vmax"]),
  q("max_power", "Maximum power dissipation", "quantity", "W", "Power", ["pmax", "pd"]),
  q("power", "Power", "quantity", "W", "Power"),
  q("operating_temperature", "Operating temperature range", "quantity", "Cel", "Temperature", ["temp", "operating temperature"]),
  q("forward_voltage", "Forward voltage", "quantity", "V", "Voltage", ["vf"]),
  q("forward_current", "Forward current", "both", "A", "ElectricCurrent", ["if"]),
  q("reverse_voltage", "Reverse voltage", "both", "V", "Voltage", ["vr"]),
  q("reverse_current", "Reverse (leakage) current", "both", "A", "ElectricCurrent", ["ir"]),
  q("output_voltage", "Output voltage", "both", "V", "Voltage", ["vout", "vo"]),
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
  was(q("output_current", "Output current", "both", "A", "ElectricCurrent", ["io", "iout", "il", "load current"]), ["load_current", "IOUT"]),
  // ---- Q0579 (2027-01-01) ----
  // what a number is, and how it was measured
  n("rating", "Which kind of limit: absolute maximum, or recommended operating condition", "condition", ""),
  n("which", "Which one of several, in words, where the quantity doesn't say it", "condition", ""),
  n("mode", "Mode the part is in, in words", "condition", ""),
  n("state", "State the part is in, in words", "condition", ""),
  n("pins", "For which pins: their names, separated by commas", "condition", ""),
  n("against", "Which pin it is measured against, when that isn't ground", "condition", ""),
  n("channels", "Per channel, or for how many together", "condition", ""),
  n("from_signal", "Measured from this signal's edge", "condition", "", ["from"]),
  n("to_signal", "Measured to this signal's edge", "condition", "", ["to"]),
  n("waveform", "Waveform, in words", "condition", ""),
  n("signal", "Size of the test signal", "condition", "V"),
  n("duration", "How long, or continuous", "condition", "s"),
  n("pulse", "Test pulse: its width and duty", "condition", "s"),
  n("duty", "Duty cycle", "condition", "%"),
  n("mounting", "How the part is mounted or cooled, in words", "condition", ""),
  n("package", "In which package", "condition", ""),
  n("lead_length", "Length of the leads", "condition", "mm"),
  n("load", "Load, in words, when it is more than a resistance", "condition", ""),
  n("output_capacitor", "Capacitor at the output", "condition", "F"),
  n("source_resistance", "Resistance of the source driving it", "condition", "Ohm"),
  n("gate_source_resistance", "Resistor from gate to source", "condition", "Ohm"),
  n("headroom", "Input minus output voltage", "condition", "V"),
  n("gain_forced", "Collector current over base current, as driven", "condition", "1"),
  n("distance", "How far from the body or the chip", "condition", "mm"),
  n("exemption", "A RoHS exemption, as numbered", "condition", ""),
  n("order_code", "Which order codes", "condition", ""),
  n("drive_voltage", "Voltage of the driving generator", "condition", "V"),
  n("base_emitter_off_voltage", "Base-emitter voltage that turns it off", "condition", "V", ["base_emitter_off"]),
  n("base_current", "Base current", "condition", "A"),
  n("base_current_on", "Base current that turns it on", "condition", "A"),
  n("base_current_off", "Base current that turns it off", "condition", "A"),
  n("emitter_current", "Emitter current", "condition", "A"),
  n("source_current", "Source current (through the body diode)", "condition", "A", ["IS"]),
  n("current_slope", "How fast the current changes (di/dt)", "condition", "A/us"),
  n("measured_at", "The point a time is measured at", "condition", ""),
  n("derating", "How it falls with temperature", "both", "W/K"),
  n("input_transition_rate", "How slowly an input may change", "quantity", "ns/V"),
  n("standard", "The standard it is measured or stated after", "condition", ""),
  n("colour_temperature", "Colour temperature of light", "both", "K"),
  n("preconditioning", "What was done to the part before", "condition", ""),
  n("time_after_light_off", "Time after the light is switched off", "condition", "s"),
  n("supply", "Supply, in words", "condition", ""),
  // temperatures
  n("ambient_temperature", "Temperature of the air around it", "both", "Cel"),
  n("case_temperature", "Temperature of the case", "both", "Cel"),
  n("lead_temperature", "Temperature of a lead", "both", "Cel"),
  n("junction_temperature", "Temperature of the junction", "both", "Cel", undefined, ["tj"]),
  n("storage_temperature", "Storage temperature", "quantity", "Cel", undefined, ["tstg"]),
  n("soldering_temperature", "Soldering: temperature and time", "quantity", "Cel"),
  n("thermal_shutdown", "Junction temperature it switches itself off at", "quantity", "Cel"),
  n("turnover_temperature", "Temperature at the top of a crystal's parabola", "quantity", "Cel"),
  n("thermal_resistance_junction_ambient", "Thermal resistance, junction to ambient", "quantity", "K/W", ["thermal_resistance_junction_to_ambient"], ["rthja", "rth(j-a)", "rθja", "θja"]),
  n("thermal_resistance_junction_case", "Thermal resistance, junction to case", "quantity", "K/W", ["thermal_resistance_junction_to_case"], ["rthjc", "rθjc", "θjc"]),
  n("thermal_resistance_junction_lead", "Thermal resistance, junction to lead (or foot)", "quantity", "K/W", ["thermal_resistance_junction_to_lead"], ["rthjl", "rθjl", "θjl"]),
  n("thermal_resistance_junction_board", "Thermal resistance, junction to board", "quantity", "K/W", ["thermal_resistance_junction_to_board"], ["rthjb", "rθjb", "θjb"]),
  n("thermal_resistance_junction_solder_point", "Thermal resistance, junction to solder point", "quantity", "K/W", undefined, ["rth(j-sp)"]),
  // supply and power
  n("input_voltage", "Input voltage", "both", "V", ["input_voltage_range"]),
  n("negative_supply_voltage", "Negative supply voltage", "quantity", "V"),
  n("supply_current", "Supply current (as the datasheet's conditions say, switching or not)", "quantity", "A"),
  n("quiescent_current_change", "Change of the quiescent current over line, load or temperature", "quantity", "A"),
  n("standby_current", "Current in standby", "quantity", "A"),
  n("power_down_current", "Current in power-down", "quantity", "A"),
  n("shutdown_current", "Current when disabled", "quantity", "A"),
  n("ground_current", "Current through the ground pin", "quantity", "A"),
  n("supply_power", "Power taken from the supply", "quantity", "W"),
  n("max_current", "Maximum current", "quantity", "A"),
  n("rated_voltage", "Rated voltage", "quantity", "V", undefined, ["vrated"]),
  n("overload_voltage", "Highest overload voltage", "quantity", "V", undefined, ["voverload"]),
  n("overload_current", "Highest overload current", "quantity", "A"),
  n("withstand_voltage", "Voltage the insulation stands for a short time", "quantity", "V", ["dielectric_strength"], ["vwithstand"]),
  n("isolation_voltage", "Voltage between input side and output side", "quantity", "V"),
  n("surge_voltage", "Surge voltage", "quantity", "V"),
  // regulators and converters
  n("line_regulation", "Line regulation", "quantity", "V"),
  n("load_regulation", "Load regulation", "quantity", "V"),
  n("thermal_regulation", "Thermal regulation", "quantity", "%/W"),
  n("temperature_stability", "Change over the temperature range", "quantity", "%"),
  n("long_term_stability", "Change over time", "quantity", "%"),
  n("ripple_rejection", "Ripple rejection", "quantity", "dB"),
  n("output_noise_voltage", "Noise voltage at the output", "quantity", "V"),
  n("minimum_load_current", "Least load current for regulation", "quantity", "A"),
  n("input_output_voltage", "Input minus output voltage it may have", "quantity", "V"),
  n("adjustment_pin_current", "Current of the adjustment pin", "quantity", "A"),
  n("adjustment_pin_current_change", "Change of the adjustment pin's current", "quantity", "A"),
  n("current_limit", "Current it limits itself to", "quantity", "A"),
  n("short_circuit_current", "Output current into a short", "quantity", "A"),
  n("short_circuit_peak_current", "Peak output current into a short", "quantity", "A"),
  n("reference_voltage", "Reference voltage", "both", "V"),
  n("reference_voltage_deviation", "Change of the reference voltage over temperature", "quantity", "V"),
  n("reference_voltage_ratio", "Change of the reference voltage per volt at the cathode", "quantity", "mV/V"),
  n("reference_current", "Current of the reference pin", "quantity", "A"),
  n("reference_current_deviation", "Change of the reference pin's current over temperature", "quantity", "A"),
  n("cathode_voltage", "Cathode voltage", "both", "V"),
  n("cathode_current", "Cathode current", "both", "A"),
  n("minimum_cathode_current", "Least cathode current for regulation", "quantity", "A"),
  n("off_state_current", "Current when off", "quantity", "A"),
  n("dynamic_impedance", "Change of voltage per change of current", "quantity", "Ohm"),
  n("feedback_voltage", "Feedback voltage", "both", "V", ["VFB"]),
  n("switching_frequency", "Switching frequency", "quantity", "Hz"),
  n("max_duty_cycle", "Largest duty cycle", "quantity", "%"),
  n("min_on_time", "Shortest on-time", "quantity", "s"),
  n("soft_start_time", "Soft-start time", "quantity", "s"),
  n("switch_saturation_voltage", "Voltage across the output switch when on", "quantity", "V", ["saturation_voltage", "output_saturation_voltage"]),
  n("switch_voltage", "Voltage at the switch pin", "quantity", "V"),
  n("boot_voltage", "Voltage between bootstrap and switch pin", "quantity", "V"),
  n("enable_voltage", "Voltage at the enable pin", "both", "V"),
  n("enable_threshold_voltage", "Enable pin: threshold", "quantity", "V", ["enable_threshold"]),
  n("enable_hysteresis", "Enable pin: hysteresis", "quantity", "V"),
  n("enable_input_current", "Enable pin: current", "quantity", "A"),
  n("undervoltage_lockout", "Supply voltage it starts at", "quantity", "V"),
  n("undervoltage_lockout_hysteresis", "Hysteresis of the supply voltage it starts at", "quantity", "V"),
  // op-amps and comparators
  n("common_mode_voltage", "Common-mode voltage at the inputs", "both", "V", ["common_mode_voltage_range"]),
  n("common_mode_voltage_beyond_supply", "How far beyond the supplies the inputs may go", "quantity", "V"),
  n("differential_input_voltage", "Voltage between the inputs", "both", "V"),
  n("input_current", "Input current", "both", "A"),
  n("input_offset_voltage_drift", "Change of the input offset voltage with temperature", "quantity", "V/K"),
  n("input_offset_current", "Input offset current", "quantity", "A"),
  n("input_offset_current_drift", "Change of the input offset current with temperature", "quantity", "A/K"),
  n("input_noise_voltage", "Input noise voltage density", "quantity", "nV/sqrt(Hz)"),
  n("input_noise_current", "Input noise current density", "quantity", "pA/sqrt(Hz)"),
  n("input_resistance", "Input resistance", "quantity", "Ohm"),
  n("common_mode_rejection", "Common-mode rejection", "quantity", "dB"),
  n("power_supply_rejection", "Power supply rejection", "quantity", "dB"),
  n("open_loop_gain", "Open-loop voltage gain", "quantity", "V/mV"),
  n("open_loop_output_impedance", "Output impedance without feedback", "quantity", "Ohm"),
  n("phase_margin", "Phase margin", "quantity", "deg"),
  n("overshoot", "Overshoot", "quantity", "%"),
  n("total_harmonic_distortion", "Total harmonic distortion", "quantity", "%"),
  n("channel_separation", "Separation between channels", "quantity", "dB"),
  n("output_voltage_swing", "How far the output goes", "quantity", "V"),
  n("output_source_current", "Output current it can source", "quantity", "A"),
  n("output_sink_current", "Output current it can sink", "quantity", "A"),
  n("output_leakage_current", "Output current when off", "quantity", "A"),
  n("output_impedance", "Output impedance", "quantity", "Ohm"),
  n("output_resistance", "Output resistance", "quantity", "Ohm"),
  // logic, interfaces, timers, memory
  n("high_level_input_voltage", "Input voltage taken as high", "quantity", "V", ["input_high_voltage"]),
  n("low_level_input_voltage", "Input voltage taken as low", "quantity", "V", ["input_low_voltage"]),
  n("high_level_output_voltage", "Output voltage when high", "quantity", "V"),
  n("low_level_output_voltage", "Output voltage when low", "quantity", "V"),
  n("high_level_output_current", "Output current when high", "both", "A", ["IOH"]),
  n("low_level_output_current", "Output current when low", "both", "A", ["IOL"]),
  n("positive_going_threshold_voltage", "Input threshold, going up", "quantity", "V", ["positive_going_threshold", "positive_threshold_voltage", "high_input_threshold"]),
  n("negative_going_threshold_voltage", "Input threshold, going down", "quantity", "V", ["negative_going_threshold", "negative_threshold_voltage", "low_input_threshold"]),
  n("hysteresis_voltage", "Hysteresis of the input threshold", "quantity", "V", ["hysteresis"]),
  n("input_on_voltage", "Input voltage that turns it on", "quantity", "V"),
  n("input_leakage_current", "Input leakage current", "quantity", "A"),
  n("input_clamp_current", "Current of the input clamp diodes", "quantity", "A"),
  n("output_clamp_current", "Current of the output clamp diodes", "quantity", "A"),
  n("propagation_delay", "Propagation delay", "quantity", "s"),
  n("transition_time", "Time the output takes from one level to the other", "quantity", "s"),
  n("response_time", "Response time", "quantity", "s"),
  n("enable_time", "Time from enable to a driven output", "quantity", "s"),
  n("disable_time", "Time from disable to an undriven output", "quantity", "s"),
  n("setup_time", "Setup time", "quantity", "s"),
  n("hold_time", "Hold time", "quantity", "s"),
  n("recovery_time", "Time from release to the next clock", "quantity", "s"),
  n("reset_time", "Time a reset takes", "quantity", "s"),
  n("pulse_width", "Least pulse width", "quantity", "s"),
  n("skew", "Skew", "quantity", "s"),
  n("max_clock_frequency", "Highest clock frequency", "quantity", "Hz", ["clock_frequency"]),
  n("data_rate", "Data rate", "quantity", "bit/s", ["max_data_rate"]),
  n("power_dissipation_capacitance", "Capacitance that gives the switching power", "quantity", "F"),
  n("bus_voltage", "Voltage at the bus pins", "quantity", "V"),
  n("bus_input_current", "Current of the bus pins", "quantity", "A"),
  n("common_mode_output_voltage", "Common-mode output voltage", "quantity", "V"),
  n("differential_output_voltage", "Differential output voltage", "quantity", "V"),
  n("differential_output_voltage_change", "Change of the differential output voltage between states", "quantity", "V"),
  n("differential_input_threshold", "Differential input threshold", "quantity", "V"),
  n("charge_pump_voltage", "Voltage of the charge pump", "quantity", "V"),
  n("negative_charge_pump_voltage", "Negative voltage of the charge pump", "quantity", "V"),
  n("esd_hbm", "ESD, human-body model", "quantity", "V"),
  n("esd_cdm", "ESD, charged-device model", "quantity", "V"),
  n("esd_mm", "ESD, machine model", "quantity", "V"),
  n("esd_contact", "ESD, contact discharge", "quantity", "V"),
  n("esd_air", "ESD, air discharge", "quantity", "V"),
  n("control_voltage", "Voltage at the control pin", "quantity", "V"),
  n("threshold_voltage", "Voltage at the threshold pin", "quantity", "V"),
  n("threshold_current", "Current of the threshold pin", "quantity", "A"),
  n("trigger_voltage", "Voltage at the trigger pin", "quantity", "V"),
  n("trigger_current", "Current of the trigger pin", "quantity", "A"),
  n("reset_voltage", "Voltage at the reset pin", "quantity", "V"),
  n("reset_current", "Current of the reset pin", "quantity", "A"),
  n("discharge_leakage_current", "Current of the discharge pin when off", "quantity", "A"),
  n("discharge_saturation_voltage", "Voltage at the discharge pin when on", "quantity", "V"),
  n("timing_error", "Error of the timing interval", "quantity", "%"),
  n("timing_temperature_coefficient", "Change of the timing interval with temperature", "quantity", "ppm/K"),
  n("timing_supply_sensitivity", "Change of the timing interval with the supply", "quantity", "%/V"),
  n("memory_size", "Memory size", "quantity", "bit"),
  n("chip_select_high_time", "Time chip select stays high between commands", "quantity", "s"),
  n("program_time", "Time to program a page", "quantity", "s"),
  n("erase_time", "Time to erase", "quantity", "s"),
  n("write_time", "Time to write a register", "quantity", "s"),
  n("endurance", "How many times it can be written or used", "quantity", "1"),
  n("data_retention", "How long data is kept", "quantity", "year"),
  // diodes, TVS, LEDs, optocouplers
  n("average_forward_current", "Average forward current", "quantity", "A"),
  n("repetitive_peak_forward_current", "Repetitive peak forward current", "quantity", "A"),
  n("peak_surge_current", "Surge current, once", "quantity", "A"),
  n("fusing_rating", "I²t, for choosing a fuse", "quantity", "A2.s"),
  n("repetitive_peak_reverse_voltage", "Repetitive peak reverse voltage", "quantity", "V"),
  n("non_repetitive_peak_reverse_voltage", "Peak reverse voltage, once", "quantity", "V"),
  n("working_voltage", "Reverse voltage it may stand all the time", "quantity", "V"),
  n("rms_voltage", "RMS reverse voltage", "quantity", "V"),
  n("breakdown_voltage", "Breakdown voltage", "quantity", "V"),
  n("breakdown_voltage_temperature_coefficient", "Change of the breakdown voltage with temperature", "quantity", "V/K"),
  n("clamping_voltage", "Clamping voltage", "quantity", "V"),
  n("peak_pulse_current", "Peak pulse current", "both", "A"),
  n("max_pulse_power", "Peak pulse power", "quantity", "W"),
  n("voltage_rate_of_change", "Rate of change of voltage it stands (dV/dt)", "quantity", "V/us"),
  n("reverse_recovery_time", "Reverse recovery time", "quantity", "s", undefined, ["trr"]),
  n("reverse_recovery_charge", "Reverse recovery charge", "quantity", "C", undefined, ["qrr"]),
  n("peak_forward_recovery_voltage", "Forward recovery voltage, peak", "quantity", "V"),
  n("rectification_efficiency", "Rectification efficiency", "quantity", "%"),
  n("junction_capacitance", "Junction capacitance", "quantity", "F"),
  n("luminous_intensity", "Luminous intensity", "quantity", "cd"),
  n("dominant_wavelength", "Dominant wavelength", "quantity", "nm"),
  n("peak_wavelength", "Peak wavelength", "quantity", "nm"),
  n("spectral_width", "Width of the spectrum at half its height", "quantity", "nm"),
  n("viewing_angle", "Viewing angle, full angle at half intensity", "quantity", "deg"),
  n("peak_forward_current", "Peak forward current, pulsed", "quantity", "A"),
  n("current_transfer_ratio", "Current transfer ratio", "quantity", "%"),
  n("isolation_capacitance", "Capacitance between input side and output side", "quantity", "F"),
  n("isolation_resistance", "Resistance between input side and output side", "quantity", "Ohm"),
  n("cutoff_frequency", "Cut-off frequency", "quantity", "Hz"),
  // transistors
  n("collector_current", "Collector current", "both", "A"),
  n("peak_collector_current", "Collector current, peak", "quantity", "A"),
  n("emitter_terminal_current", "Current of the common emitter pin", "quantity", "A"),
  n("collector_emitter_voltage", "Collector-emitter voltage", "both", "V"),
  n("collector_base_voltage", "Collector-base voltage", "both", "V"),
  n("emitter_base_voltage", "Emitter-base voltage", "both", "V"),
  n("emitter_collector_voltage", "Emitter-collector voltage", "quantity", "V"),
  n("base_emitter_voltage", "Base-emitter voltage", "both", "V"),
  n("collector_emitter_breakdown_voltage", "Collector-emitter breakdown voltage", "quantity", "V"),
  n("collector_base_breakdown_voltage", "Collector-base breakdown voltage", "quantity", "V"),
  n("emitter_base_breakdown_voltage", "Emitter-base breakdown voltage", "quantity", "V"),
  n("emitter_collector_breakdown_voltage", "Emitter-collector breakdown voltage", "quantity", "V"),
  n("collector_emitter_saturation_voltage", "Collector-emitter saturation voltage", "quantity", "V"),
  n("base_emitter_saturation_voltage", "Base-emitter saturation voltage", "quantity", "V"),
  n("collector_cutoff_current", "Collector cut-off current", "quantity", "A"),
  n("emitter_cutoff_current", "Emitter cut-off current", "quantity", "A"),
  n("base_cutoff_current", "Base cut-off current", "quantity", "A"),
  n("dc_current_gain", "DC current gain", "quantity", "1"),
  n("output_admittance", "Small-signal output admittance", "quantity", "S"),
  n("transition_frequency", "Transition frequency", "quantity", "Hz"),
  n("noise_figure", "Noise figure", "quantity", "dB"),
  n("drain_source_voltage", "Drain-source voltage", "both", "V", ["max_drain_source_voltage", "VDS"]),
  n("drain_gate_voltage", "Drain-gate voltage", "quantity", "V"),
  n("gate_source_voltage", "Gate-source voltage", "both", "V", ["max_gate_source_voltage", "VGS"]),
  n("drain_current", "Drain current", "both", "A", ["max_drain_current", "ID"]),
  n("pulsed_drain_current", "Drain current, pulsed", "quantity", "A"),
  n("on_state_drain_current", "Drain current when on, at the gate voltage given", "quantity", "A"),
  n("drain_source_breakdown_voltage", "Drain-source breakdown voltage", "quantity", "V"),
  n("drain_leakage_current", "Drain current with no gate voltage", "quantity", "A", ["drain_cutoff_current"]),
  n("gate_leakage_current", "Gate leakage current", "quantity", "A"),
  n("gate_threshold_voltage", "Gate threshold voltage", "quantity", "V"),
  n("threshold_voltage_temperature_coefficient", "Change of the gate threshold with temperature", "quantity", "V/K"),
  n("on_resistance", "On-resistance", "quantity", "Ohm"),
  n("normalized_on_resistance", "On-resistance relative to 25 °C", "quantity", "1"),
  n("drain_source_on_voltage", "Drain-source voltage when on", "quantity", "V"),
  n("transconductance", "Transconductance", "quantity", "S", ["forward_transconductance"]),
  n("gate_resistance", "Gate resistance", "both", "Ohm"),
  n("gate_charge", "Gate charge, total", "quantity", "C", ["total_gate_charge"]),
  n("gate_source_charge", "Gate-source charge", "quantity", "C"),
  n("gate_drain_charge", "Gate-drain charge", "quantity", "C"),
  n("diode_forward_voltage", "Forward voltage of the body diode", "quantity", "V"),
  n("diode_forward_current", "Forward current of the body diode", "quantity", "A"),
  n("diode_pulsed_current", "Forward current of the body diode, pulsed", "quantity", "A"),
  n("input_capacitance", "Input capacitance", "quantity", "F"),
  n("output_capacitance", "Output capacitance", "quantity", "F"),
  n("reverse_transfer_capacitance", "Reverse transfer capacitance", "quantity", "F"),
  n("delay_time", "Delay time", "quantity", "s"),
  n("storage_time", "Storage time", "quantity", "s"),
  n("turn_on_time", "Turn-on time, delay and rise together", "quantity", "s"),
  n("turn_off_time", "Turn-off time, delay and fall together", "quantity", "s"),
  n("turn_on_delay_time", "Turn-on delay time", "quantity", "s"),
  n("turn_off_delay_time", "Turn-off delay time", "quantity", "s"),
  // passives and crystals
  n("impedance", "Impedance", "quantity", "Ohm"),
  n("dc_resistance", "DC resistance", "quantity", "Ohm", undefined, ["dcr_max"]),
  n("series_resistance", "Series resistance", "quantity", "Ohm", undefined, ["esr"]),
  n("insulation_resistance", "Insulation resistance", "quantity", "Ohm"),
  n("insulation_rc", "Insulation resistance times capacitance", "quantity", "Ohm.F"),
  n("dissipation_factor", "Dissipation factor", "quantity", "%", undefined, ["df", "df_max"]),
  n("quality_factor", "Quality factor", "quantity", "1", undefined, ["q_min"]),
  n("leakage_current", "Leakage current", "quantity", "A", undefined, ["dcl"]),
  n("ripple_current", "Ripple current, RMS", "quantity", "A"),
  n("category_voltage", "Voltage at the highest temperature", "quantity", "V"),
  n("self_resonant_frequency", "Self-resonant frequency", "quantity", "Hz", undefined, ["srf_min"]),
  n("capacitance_change", "Change of capacitance over temperature", "quantity", "%"),
  n("contact_resistance", "Contact resistance", "quantity", "Ohm"),
  n("nominal_frequency", "Nominal frequency", "quantity", "Hz", ["frequency_range"]),
  n("frequency_tolerance", "Frequency tolerance at 25 °C", "quantity", "ppm"),
  n("frequency_stability", "Frequency over temperature", "quantity", "ppm"),
  n("frequency_aging", "Frequency change with age", "quantity", "ppm/year"),
  n("parabolic_coefficient", "Parabola of frequency over temperature", "quantity", "ppm/K2"),
  n("drive_level", "Drive level of a crystal", "quantity", "W"),
  n("max_drive_level", "Highest drive level of a crystal", "quantity", "W"),
  n("shunt_capacitance", "Shunt capacitance of a crystal", "quantity", "F"),
  n("motional_capacitance", "Motional capacitance of a crystal", "quantity", "F"),
  n("motional_inductance", "Motional inductance of a crystal", "quantity", "H"),
  // mechanics
  n("operating_force", "Operating force", "quantity", "gf"),
  n("travel", "Travel", "quantity", "mm"),
  n("length", "Length", "quantity", "mm"),
  n("width", "Width", "quantity", "mm"),
  n("height", "Height", "quantity", "mm", undefined, ["height_max"]),
  n("terminal_length", "Length of a terminal", "quantity", "mm", undefined, ["terminal"]),
  n("terminal_gap", "Gap between the terminals", "quantity", "mm", undefined, ["terminal_gap_min"]),
  n("weight", "Weight", "quantity", "g"),
  // said in words on the page (value is text)
  // Whether the page states it, about this part number: never concluded ("not stated" when it isn't there; Q0583).
  words("rohs", "RoHS, as the maker states it; exemptions in at.exemption", ["compliant", "compliant with exemptions", "not compliant", "not stated"]),
  words("reach", "REACH, as the maker states it", ["compliant", "contains listed substances", "not compliant", "not stated"]),
  words("halogen_free", "Halogen-free, as the maker states it", ["yes", "no", "not stated"]),
  words("lead_free", "Free of lead (Pb), as the maker states it; not the same as RoHS", ["yes", "no", "not stated"]),
  words("moisture_sensitivity", "Moisture sensitivity level (J-STD-020)", ["1", "2", "2a", "3", "4", "5", "5a", "6", "not stated"]),
  n("qualification", "A qualification the maker names (AEC-Q101, MIL)", "quantity", ""),
  n("safety_approval", "An approval or standard it is made to (UL, VDE, IEC)", "quantity", ""),
  n("flammability", "Flammability rating, such as UL 94 V-0", "quantity", ""),
  n("product_status", "Status of the part number: active, not for new designs", "quantity", ""),
  n("packing", "How it is packed, per order code", "quantity", ""),
  n("packing_quantity", "Parts in a reel, tube or bag", "quantity", "1"),
  n("storage_conditions", "How to store it, and for how long", "quantity", ""),
  n("handling", "How to handle it: ESD, cleaning, force", "quantity", ""),
  n("soldering", "Soldering: method, profile, how often", "quantity", ""),
  n("soldering_time", "Soldering: time at or above a temperature", "quantity", "s"),
  n("temperature_ramp_rate", "How fast the temperature rises or falls", "quantity", "K/s"),
  n("material", "What a part of it is made of", "quantity", ""),
  n("figure_number", "Which figure of the datasheet shows this type's curve", "quantity", ""),
  n("feature", "What it has or can do, where no number says it", "quantity", ""),
  n("function", "How it works, in short", "quantity", ""),
  n("application", "What the maker says it is for", "quantity", ""),
  n("application_advice", "What the maker advises for using it", "quantity", ""),
  n("use_restriction", "What the maker says it isn't for", "quantity", ""),
  n("test_method", "How something was measured: circuit, waveform, pulse", "quantity", ""),
  n("equation", "An equation of the page, its letters said", "quantity", ""),
  n("marking", "What is printed on the part", "quantity", ""),
  n("colour", "Colour", "quantity", ""),
  n("application_circuit", "What the maker's circuit has around the part", "quantity", ""),
  n("reliability", "What a life or reliability test says", "quantity", ""),
  n("ordering_code", "What a place in the part number means", "quantity", ""),
  // a pin is a claim too (Ben, 2026-12-14: "Pins as claims. I've seen them be wrong before")
  q("pin", "A pin: number, name and function per package", "quantity", "1", "Dimensionless"),
];

const BY_NAME = new Map(QUANTITIES.map((e) => [e.name, e]));
const BY_WAS = new Map(QUANTITIES.flatMap((e) => (e.was ?? []).map((w) => [w, e] as const)));
// The name and the label in plain words match too ("Collector current"); a listed alias wins over those.
const BY_ALIAS = new Map([
  ...QUANTITIES.flatMap((e) => [[e.name.replaceAll("_", " "), e] as const, [e.label.toLowerCase(), e] as const]),
  ...QUANTITIES.flatMap((e) => [[e.name.toLowerCase(), e] as const, ...(e.aliases ?? []).map((a) => [a.toLowerCase(), e] as const)]),
]);

/** A shipped word by name; undefined: not shipped (allowed, flagged). */
export const quantityEntry = (name: string): QuantityEntry | undefined => BY_NAME.get(name);
/**
 * The same words in another order ("Junction-to-ambient thermal resistance"), without "to", "of" and "ratio". All of a name's
 * words and no others: "(top)" or "drift" makes it something else, and that is for whoever reads the page.
 */
const wordsOf = (x: string): string => [...new Set(x.toLowerCase().split(/[^a-z0-9%µμθ]+/).filter((w) => w && !["to", "of", "the", "ratio"].includes(w)))].sort().join(" ");
const BY_WORDS: ReadonlyMap<string, QuantityEntry> = (() => {
  const all = QUANTITIES.filter((e) => e.role !== "condition").map((e) => [wordsOf(e.name), e] as const);
  return new Map(all.filter(([w]) => w.includes(" ") && all.filter(([x]) => x === w).length === 1));
})();
/** A printed parameter name or symbol → a shipped word, when one matches exactly (case-insensitive); else undefined. */
export const quantityFor = (printed: string | undefined): string | undefined => {
  const e = printed ? BY_ALIAS.get(printed.trim().toLowerCase()) ?? BY_WORDS.get(wordsOf(printed.replace(/,\s*[^\s,]{1,6}$/, ""))) : undefined;
  return e && e.role !== "condition" ? e.name : undefined;
};
/** Is this word in the shipped list, or among a knowledge base's own? */
export const knownQuantity = (name: string, own: readonly string[] = []) => BY_NAME.has(name) || own.includes(name);
/** One of our own words as it is called today: an older name of ours → the name; any other word stays as it is. */
export const todaysName = (name: string): string => (BY_NAME.has(name) ? name : BY_WAS.get(name)?.name ?? name);

// ---------------------------------------------------------------------------------------------------------------------
// Units: one spelling each (Q0579). UCUM's letters, except three UCUM has no short form for: "nV/sqrt(Hz)", "gf", "year".

const PREFIXES = ["f", "p", "n", "u", "m", "k", "M", "G", "T"];
const PREFIXED = ["V", "A", "W", "Ohm", "F", "H", "Hz", "s", "S", "C", "m", "g", "J", "N", "Pa", "cd", "lm", "lx", "T", "bit", "sqrt(Hz)"];
/** Taken as they are, and no prefix before them. */
const PLAIN = ["%", "ppm", "ppb", "dB", "dBm", "deg", "Cel", "K", "gf", "kgf", "min", "h", "year", "cm", "mil", "in", "oz", "Bd", "B"];
/** What a unit is made of, each with its prefix (the shared library's rules carry the same list). */
export const UNIT_ATOMS: ReadonlySet<string> = new Set([...PLAIN, ...PREFIXED, ...PREFIXES.flatMap((p) => PREFIXED.map((b) => p + b))]);
/** Spellings that say more than the unit; the rest of what they say stays in `printed.unit`. */
const SPELLED: Record<string, string> = {
  VDC: "V", Vdc: "V", "Vd.c.": "V", mVDC: "mV", "%VO": "%", "%VOUT": "%", "%ofVO": "%", "%ofVOUT": "%", "uV/VO": "uV/V", "uV/VOUT": "uV/V", "%VO/V": "%/V", "%VOUT/V": "%/V", "%VO/W": "%/W",
  bps: "bit/s", kbps: "kbit/s", Kbps: "kbit/s", Mbps: "Mbit/s", Gbps: "Gbit/s", "Mb/s": "Mbit/s", "kb/s": "kbit/s", mho: "S", mmho: "mS", umho: "uS", mmhos: "mS", umhos: "uS", sec: "s", msec: "ms", usec: "us", nsec: "ns", gram: "g", grams: "g", years: "year", A2s: "A2.s", "A^2s": "A2.s", "A2S": "A2.s", degree: "deg", degrees: "deg",
  "1": "1", pcs: "1", PCS: "1", Pcs: "1", pieces: "1", units: "1", "支": "1", "个": "1", "只": "1", times: "1", cycles: "1", "次": "1", seconds: "s", "秒": "s",
};
/** One factor of a unit in our spelling ("KΩ" → "kOhm", "°C" → "Cel"), or undefined. */
function factor(x: string): string | undefined {
  const m = /^(.+?)([23])?$/.exec(x);
  if (!m) return undefined;
  let a = m[1]!;
  if (!UNIT_ATOMS.has(a) && /^K./.test(a) && UNIT_ATOMS.has(`k${a.slice(1)}`)) a = `k${a.slice(1)}`;
  return UNIT_ATOMS.has(a) ? a + (m[2] ?? "") : undefined;
}

/**
 * A unit as a datasheet prints it → Qixi's spelling, with the same size: "µA" → "uA", "°C/W" → "K/W", "KΩ" → "kOhm".
 * The prefix stays as printed, so the number beside it stays too. Undefined: not a unit we know (never guessed). Degrees
 * Celsius stay "Cel" where a temperature is meant; in "per degree" and "degrees per watt" a degree is a kelvin.
 */
export function unitFor(printed: string): string | undefined {
  let u = printed.trim().replace(/[µμ]/g, "u").replace(/[Ωω\u2126]/g, "Ohm").replace(/²/g, "2").replace(/³/g, "3").replace(/℃/g, "Cel").replace(/%\s*of\s*/g, "%of");
  if (!u) return "";
  u = u.replace(/(?:°|º|deg\.?)\s*C(?![a-z])/g, "Cel").replace(/[°º]/g, "deg").replace(/ohms?/gi, "Ohm").replace(/√\s*\(?\s*Hz\s*\)?|rt\s*\(?Hz\)?|sqrt\s*\(?Hz\)?|Hz\s*\^?\s*(?:1\/2|½|0\.5)/g, "sqrt(Hz)");
  u = u.replace(/\s*([/.·⋅*×])\s*/g, "$1").replace(/[·⋅*×]/g, ".");
  const tight = u.replace(/\s+/g, "");
  if (SPELLED[tight]) return SPELLED[tight];
  if (/\s/.test(u)) return undefined;
  const sides = u.split("/");
  if (sides.length > 2 || sides.some((s) => !s)) return undefined;
  // Under the line "C" can only be Celsius: nothing here is given per coulomb.
  const parts = sides.map((s, i) => s.split(".").map((f) => factor(i === 1 ? f.replace(/^C(?=2?$)/, "Cel") : f)));
  if (parts.some((p) => p.some((f) => f === undefined))) return undefined;
  const [top, under] = parts as [string[], string[] | undefined];
  if (!under) return top.join(".");
  const perWatt = under.some((f) => /^[fpnumkMGT]?W$/.test(f));
  return `${top.map((f) => (perWatt ? f.replace(/^C(?:el)?$/, "K") : f)).join(".")}/${under.map((f) => f.replace(/^Cel/, "K")).join(".")}`;
}
/** Is this unit in Qixi's own spelling? */
export const isStandardUnit = (u: string) => unitFor(u) === u;

// ---------------------------------------------------------------------------------------------------------------------
// Conditions

const NUMBER = String.raw`(?:[-+±]\s*)?\d+(?:\.\d+)?`;
const RANGE = new RegExp(String.raw`^(${NUMBER})\s*([^\d\s,;]+(?:\s?C)?)\s*(?:to|~|…)\s*(${NUMBER})\s*([^\d\s,;]+(?:\s?C)?)$`);
const VALUE = new RegExp(String.raw`^((?:≤|≥|<=|>=|<|>|±)?\s*${NUMBER}(?:\s*(?:to|~|\.\.\.|…|,|or|and|/)\s*${NUMBER})*(?:\s*±\s*${NUMBER}\s*%)?)\s*([^\d\s,;][^,;]*)$`);
/**
 * "25 °C" → "25 Cel", "-40 °C to 125 °C" → "-40 to 125 Cel": the number as it stands, the unit in our spelling, a typeset
 * minus as "-". A value that isn't a number and a unit stays as it is.
 */
export function conditionValue(v: string): string {
  const s = v.trim().replace(/[−–](?=\s*\d)/g, "-");
  const r = RANGE.exec(s);
  if (r) {
    const a = unitFor(r[2]!), b = unitFor(r[4]!);
    return a && b ? (a === b ? `${r[1]} to ${r[3]} ${b}` : `${r[1]} ${a} to ${r[3]} ${b}`) : v;
  }
  const m = VALUE.exec(s);
  const u = m ? unitFor(m[2]!) : undefined;
  return m && u ? `${m[1]!.trim()} ${u}` : v;
}
/** The unit at the end of a condition's value, when it is a number (or a range) and a unit. */
export const conditionUnit = (v: string): string | undefined => RANGE.exec(v.trim())?.[4] ?? VALUE.exec(v.trim())?.[2];

/** The symbols makers write conditions with → our names. Only ones that mean one thing in every datasheet read so far. */
const CONDITION_SYMBOLS: Record<string, string> = {
  TA: "ambient_temperature", TAMB: "ambient_temperature", TJ: "junction_temperature", TC: "case_temperature", TCASE: "case_temperature", TL: "lead_temperature", TLEAD: "lead_temperature",
  VCC: "supply_voltage", VDD: "supply_voltage", VS: "supply_voltage", "VCC+": "supply_voltage", VIN: "input_voltage", VI: "input_voltage", VO: "output_voltage", VOUT: "output_voltage", IO: "output_current", IOUT: "output_current", ILOAD: "output_current",
  RL: "load_resistance", CL: "load_capacitance", RS: "source_resistance", F: "frequency", VCM: "common_mode_voltage", VIC: "common_mode_voltage", VICM: "common_mode_voltage", VID: "differential_input_voltage", IOH: "high_level_output_current", IOL: "low_level_output_current",
  IF: "forward_current", IR: "reverse_current", VR: "reverse_voltage", IC: "collector_current", IB: "base_current", IE: "emitter_current", VCE: "collector_emitter_voltage", VCB: "collector_base_voltage", VEB: "emitter_base_voltage", VBE: "base_emitter_voltage",
  VGS: "gate_source_voltage", VDS: "drain_source_voltage", ID: "drain_current", RG: "gate_resistance", RGEN: "gate_resistance", VKA: "cathode_voltage", IKA: "cathode_current", IK: "cathode_current",
};
/**
 * A sentence of conditions → `at`, as far as it says them plainly ("VGS = 0 V, ID = 250 µA"): a symbol we know, a sign, and
 * a number with a unit we know. `rest`: the pieces that don't (left in the sentence, never guessed at). The sentence itself
 * stays as printed. Where a symbol has two meanings in a datasheet (VS, IS), whoever reads the page gives `at` instead.
 */
export function conditionsAt(text: string): { at: Record<string, string>; rest: string[] } {
  const at: Record<string, string> = {}, rest: string[] = [];
  // "10 mA ≤ IOUT ≤ 1500 mA" says a range: "IOUT = 10 mA to 1500 mA".
  const plain = text.replace(/[−–](?=\s*\d)/g, "-").replace(new RegExp(String.raw`(${NUMBER}\s*[^\d\s,;≤≥<>]+)\s*(?:≤|<=)\s*([A-Za-z]+)\s*(?:≤|<=)\s*(${NUMBER}\s*[^\d\s,;≤≥<>]+)`, "g"), "$2 = $1 to $3");
  for (const piece of plain.split(/[,;]\s+|[,;]$|\s+and\s+(?=[A-Za-z]+\s*[=≤≥<>])/).map((x) => x.trim()).filter(Boolean)) {
    const m = /^([A-Za-z]+(?:\([A-Za-z]+\))?\+?)\s*(=|≤|≥|<=|>=|<|>)\s*(.+)$/.exec(piece);
    const name = m ? CONDITION_SYMBOLS[m[1]!.toUpperCase()] : undefined;
    const value = m ? conditionValue(m[3]!) : "";
    const unit = conditionUnit(value);
    if (!m || !name || name in at || !unit || !isStandardUnit(unit)) rest.push(piece);
    else at[name] = m[2] === "=" ? value : `${m[2]!.replace("<=", "≤").replace(">=", "≥")} ${value}`;
  }
  return { at, rest };
}
