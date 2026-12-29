/**
 * The lab bench for agents (D0116). Three ways to reach a device, from most
 * to least efficient: Zhinü's drivers (these tools), an MCP server, or the
 * ad-hoc route (lab_device_card gives the address and notes, the agent
 * writes its own script, lab_keep_script keeps what worked). Every reading
 * and capture names the instrument (serial, asset, calibration) and the unit.
 * Changing an instrument's settings or arming it waits for the person's OK.
 *
 * D0118: serial ports, the DUT console (read freely; a line sent to the DUT
 * waits for the person unless they allowed agents on that console) and power
 * supplies (every write is checked against limits; an agent's write always
 * waits for the person; switching outputs off never waits).
 *
 * Qixi Q0116: scopes people share from their own desks have ids that start with "shared:". They are read and set
 * with the same tools by the rights of the person the agent works for: whom the sharer chose, and nobody else.
 */
import { isSharedInstrument, SUPPLY_MAY_BE_ON, supplyMayBeOn } from "@zhinu/core";
import { z } from "zod";
import type { ToolContext, ToolDef } from "./tools.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

const DmmFn = z.enum(["vdc", "vac", "idc", "iac", "res", "fres", "freq", "cont", "diode", "cap"]);
const Settings = z.object({
  timebase: z.number().optional().describe("seconds per division"),
  channels: z.record(z.string(), z.object({ enabled: z.boolean().optional(), scale: z.number().optional().describe("volts per division"), offset: z.number().optional(), coupling: z.enum(["DC", "AC", "GND"]).optional(), probe: z.number().optional().describe("the probe's factor, 1 or 10: must match the switch on the probe, which the scope can't see; a known signal ten times too high or low shows a mismatch") })).optional(),
  trigger: z.object({ source: z.number().int().optional(), level: z.number().optional(), slope: z.enum(["rise", "fall"]).optional() }).optional(),
});

export const LAB_TOOLS: ToolDef[] = [
  tool(
    "lab_instruments",
    "The lab's instruments (scopes, meters, …), and scopes people share from their own desks (ids that start with shared:): id, model, serial, asset number, status (broken, suspect, out for calibration), calibration due, how to reach each, and which have a Zhinü driver.",
    {},
    async (_a, ctx) => {
      const shares = await ctx.call("lab.shared.list", {}).catch(() => []);
      const shared = shares.map((s) => `${s.id}: ${s.model}, ${s.mine ? "the person's own" : `shared by ${s.by}`}, on the desk of whoever shares it (scope; read it with lab_scope_settings and lab_capture; ${s.mayChange ? "its settings may be changed" : "its settings are not yours to change"})`).join("\n");
      // The bench is the owner's: for anybody else what is shared is all there is.
      const r = await ctx.call("lab.instruments", {}).catch((e: Error) => {
        if (/owner|server admin/i.test(e.message)) return undefined;
        throw e;
      });
      if (!r) return `${shared || "Nobody shares a scope now. A person connects their own in the Lab window: Connect a scope."}\nThis Qixi's own instruments are its owner's.`;
      if (shared && !r.instruments.length) return shared;
      if (!r.instruments.length) return `No instruments yet. Simulated ones can be started with lab_simulate (${r.simulatable.join(", ")}).`;
      return r.instruments.map((i) => `${i.id}: ${i.name} (${i.kind}${i.model ? `, ${i.model}` : ""}${i.serial ? ` SN ${i.serial}` : ""}${i.asset ? `, asset ${i.asset}` : ""}) ${i.status}${i.access === "read-only" ? ", read only" : ""}, ${i.link?.state === "connected" ? "connected" : i.link?.state === "connecting" ? "still connecting" : supplyMayBeOn(i) ? SUPPLY_MAY_BE_ON : "not connected"}${i.calibrationDue ? `, cal due ${i.calibrationDue}` : ""}${i.simulated ? `, simulated${i.running ? "" : " (stopped)"}` : ""}`).join("\n") + (shared ? `\n${shared}` : "") + `\nDrivers: ${r.drivers.map((d) => `${d.id} (${d.label})`).join(", ")}`;
    },
  ),
  tool(
    "lab_device_card",
    "Everything saved about one device: address and port, protocol hints, notes, and scripts that worked before. For the ad-hoc route (a device without a Zhinü driver): read this, connect with your own script (Python, shell, vendor tools), and keep the script that worked with lab_keep_script. Ask the person before sending anything that changes the device.",
    { id: z.string() },
    async ({ id }, ctx) => (await ctx.call("lab.card", { id })).text,
  ),
  tool(
    "lab_read",
    "Read a meter through Zhinü's driver. With target (a net, pin or part of the unit's cell, e.g. VIN or U3.7) the reading is recorded on the unit's log (serial) with the instrument's serial, asset and calibration.",
    { id: z.string(), function: DmmFn, target: z.string().optional(), serial: z.string().optional().describe("the unit under test") },
    async (a, ctx) => (await ctx.call("lab.read", { id: a.id, function: a.function, ...(a.target ? { target: a.target } : {}), ...(a.serial ? { serial: a.serial } : {}) })).text,
  ),
  tool(
    "lab_record_reading",
    "Record a reading taken by hand or by your own script (manual/ad-hoc route), with the instrument it came from, on the unit's log.",
    { target: z.string(), value: z.number(), unit: z.string(), quantity: z.string().optional(), id: z.string().optional().describe("instrument id"), serial: z.string().optional(), text: z.string().optional() },
    async (a, ctx) => (await ctx.call("lab.recordReading", Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined)) as never)).message,
  ),
  tool(
    "lab_scope_settings",
    "A scope's current settings (timebase, channels with their probe factor, trigger).",
    { id: z.string() },
    async ({ id }, ctx) => JSON.stringify(await ctx.call(isSharedInstrument(id) ? "lab.shared.settings" : "lab.settings", { id })),
  ),
  tool(
    "lab_scope_setup",
    "Change a scope's settings (timebase, volts/div, offset, coupling, probe factor, trigger). The answer says what the scope made of it (it rounds, and V/div can move the trigger level). The person approves it in the Lab panel first; the call waits for them. A scope with a shared: id is somebody's own: it is set at once, only if the person you work for may, and its owner sees who did it: change it only when asked to.",
    { id: z.string(), settings: Settings },
    async ({ id, settings }, ctx) => isSharedInstrument(id) ? JSON.stringify((await ctx.call("lab.shared.setup", { id, settings: settings as never })).settings) : (await ctx.call("lab.setup", { id, settings: settings as never })).message,
  ),
  tool(
    "lab_capture",
    "Read a scope's waveforms into a CSV recorded on the unit (serial), with the probed net per channel, and show them in the waveform browser. The answer gives each channel's low, high and frequency, worked out from the points, or says that the trace was cut off at the scope's range: then don't read values off it; ask for more V/div and capture again. single: arm one acquisition first (needs the person's OK). overlay_sim: overlay the open cell's simulated waveform of each probed net, lined up on the trigger.",
    { id: z.string(), channels: z.array(z.object({ channel: z.number().int(), net: z.string().optional(), label: z.string().optional() })).optional().describe("which channels to read, and what each probes; not needed for a scope with a shared: id, which gives every channel that is on"), serial: z.string().optional(), single: z.boolean().optional(), overlay_sim: z.boolean().optional() },
    async (a, ctx) => {
      if (isSharedInstrument(a.id)) {
        const r = await ctx.call("lab.shared.capture", { id: a.id });
        await ctx.call("view.openTab", { tab: "plot", title: r.path.split("/").pop()!, kbFile: r.path } as never).catch(() => undefined);
        return r.text;
      }
      if (!a.channels?.length) throw new Error("Say which channels to read, e.g. channels: [{ channel: 1 }].");
      const r = await ctx.call("lab.capture", { id: a.id, channels: a.channels, ...(a.serial ? { serial: a.serial } : {}), ...(a.single ? { single: true } : {}), ...(a.overlay_sim ? { overlaySim: true } : {}) });
      await ctx.call("view.openTab", { tab: "plot", title: r.path.split("/").pop()!, data: r.plot }).catch(() => undefined);
      return `${r.text} Traces: ${r.plot.traces.map((t) => t.name).join(", ")}.`;
    },
  ),
  tool(
    "lab_simulate",
    "Start a simulated instrument (no hardware) to try the lab bench: DPO2014B or DSO2C10 scope, 34465A meter, SUPPLY (3-channel bench supply with a resistive load per channel, CC when the load wants more than the limit). from_sim feeds scope channels from the open cell's latest transient simulation of a net (channel → net), so a 'measurement' can be compared with the simulation.",
    { model: z.enum(["DPO2014B", "DSO2C10", "34465A", "SUPPLY"]), id: z.string().optional(), from_sim: z.record(z.string(), z.string()).optional(), transport: z.enum(["tcp", "serial"]).optional().describe("SUPPLY only"), protocol: z.enum(["scpi", "line"]).optional().describe("SUPPLY only; line needs transport serial"), loads: z.record(z.string(), z.object({ ohms: z.number(), amps: z.number().optional() })).optional().describe("SUPPLY only: the simulated DUT's load per channel") },
    async (a, ctx) => (await ctx.call("lab.simulate", { model: a.model, ...(a.id ? { id: a.id } : {}), ...(a.from_sim ? { fromSim: a.from_sim } : {}), ...(a.transport ? { transport: a.transport } : {}), ...(a.protocol ? { protocol: a.protocol } : {}), ...(a.loads ? { loads: a.loads } : {}) })).message,
  ),
  tool(
    "lab_keep_script",
    "Keep a script that worked with a device (ad-hoc route) with its card, so the next time starts from it. Later the person may ask to turn it into a driver.",
    { id: z.string(), name: z.string().describe("file name, e.g. read_supply.py"), text: z.string() },
    async (a, ctx) => `Kept as ${(await ctx.call("lab.keepScript", a)).path}.`,
  ),
  tool(
    "lab_instrument_status",
    "Record what happened to an instrument (dropped, broken, suspect, sent for calibration or repair, back in service), so its measurements can be audited.",
    { id: z.string(), status: z.enum(["in-service", "broken", "suspect", "out-for-calibration", "out-for-repair", "retired"]), note: z.string().optional() },
    async (a, ctx) => (await ctx.call("lab.instrument.status", { id: a.id, status: a.status, ...(a.note ? { note: a.note } : {}) })).message,
  ),

  // Serial ports, the DUT console, supplies (D0118).
  tool(
    "lab_serial_ports",
    "Serial ports on the bench computer (USB-serial adapters with vendor/product/serial, built-in UARTs, simulated DUT consoles), and which a console has open.",
    {},
    async (_a, ctx) => {
      const ports = await ctx.call("lab.serial.ports", {});
      return ports.length ? ports.map((p) => `${p.path}${p.path !== p.device ? ` (${p.device})` : ""}: ${[p.manufacturer, p.product].filter(Boolean).join(" ") || p.kind}${p.vid ? ` [${p.vid}:${p.pid}]` : ""}${p.usbSerial ? ` SN ${p.usbSerial}` : ""}${p.inUse ? `, open as console ${p.inUse}` : ""}`).join("\n") : "No serial ports found.";
    },
  ),
  tool(
    "lab_console_open",
    "Open a serial console to the device under test. With serial (the unit), the log is kept with the unit when it closes and the port/baud are remembered, so next time only serial is needed. Reading is free; sending a line waits for the person unless they allowed agents on this console.",
    { path: z.string().optional().describe("e.g. /dev/ttyUSB0; omit to use the unit's saved port"), baud: z.number().int().optional(), serial: z.string().optional().describe("the unit under test"), eol: z.enum(["\n", "\r\n", "\r"]).optional().describe("line ending sent (default \\r)") },
    async (a, ctx) => {
      const c = await ctx.call("lab.console.open", { ...(a.path ? { path: a.path } : {}), ...(a.baud ? { baud: a.baud } : {}), ...(a.serial ? { serial: a.serial } : {}), ...(a.eol ? { line: { eol: a.eol } } : {}) });
      return `Console ${c.id} open on ${c.path} at ${c.line}${c.serial ? ` for ${c.serial}` : ""}. Agents may send without asking: ${c.agentsMaySend ? "yes" : "no (each line waits for the person)"}.`;
    },
  ),
  tool(
    "lab_console_read",
    "Read a DUT console's scrollback (timestamped; < from the DUT, > sent). since: the last line number you saw, to get only new lines.",
    { id: z.string(), since: z.number().int().optional(), limit: z.number().int().optional() },
    async (a, ctx) => {
      const r = await ctx.call("lab.console.read", { id: a.id, ...(a.since !== undefined ? { since: a.since } : {}), ...(a.limit ? { limit: a.limit } : {}) });
      const arrow = { rx: "<", tx: ">", info: "#" } as const;
      return (r.lines.map((l) => `${l.n} ${l.at.slice(11, 23)} ${arrow[l.dir]} ${l.text}`).join("\n") || "(nothing new)") + (r.open ? "" : "\n(console closed)");
    },
  ),
  tool(
    "lab_console_send",
    "Send one line to the DUT. Waits for the person's OK unless they allowed agents on this console. Returns a mark: pass it to lab_console_expect to wait for the answer to this line.",
    { id: z.string(), text: z.string() },
    async (a, ctx) => {
      const r = await ctx.call("lab.console.send", { id: a.id, text: a.text });
      return `Sent (line ${r.n}). mark=${r.mark}`;
    },
  ),
  tool(
    "lab_console_expect",
    "Wait until the DUT prints something matching a regular expression (after mark, from lab_console_send; default: from now). Returns the match and its groups, or fails after timeout_ms with what it did print.",
    { id: z.string(), pattern: z.string(), flags: z.string().optional().describe("i, m, s"), timeout_ms: z.number().int().optional(), mark: z.number().int().optional() },
    async (a, ctx) => {
      const r = await ctx.call("lab.console.expect", { id: a.id, pattern: a.pattern, ...(a.flags ? { flags: a.flags } : {}), ...(a.timeout_ms ? { timeoutMs: a.timeout_ms } : {}), ...(a.mark !== undefined ? { mark: a.mark } : {}) });
      return `Matched ${JSON.stringify(r.match)}${r.groups.length ? `, groups ${JSON.stringify(r.groups)}` : ""}. mark=${r.mark}`;
    },
  ),
  tool(
    "lab_console_close",
    "Close a DUT console. With a unit, its log is kept under production/units/<serial>/console/ and linked from the unit's log.",
    { id: z.string() },
    async (a, ctx) => (await ctx.call("lab.console.close", { id: a.id })).message,
  ),
  tool(
    "lab_supply_status",
    "A bench supply's channels: set volts and current limit, output on/off, measured V and I, CV/CC, and the card's limits and the rail each channel powers.",
    { id: z.string() },
    async (a, ctx) => (await ctx.call("lab.supply.status", { id: a.id })).text,
  ),
  tool(
    "lab_supply_set",
    "Set a supply channel: volts, current_limit (A), optionally ovp (V) / ocp (A), and output on/off. Checked against the supply's range, the card's limits and the rail's limits from the cell's knowledge (serial: the unit, for its cell); over a limit it is refused and nothing is sent. The person approves every write first and sees channel, volts, limit and output; the call waits for them. Set the current limit to what the rail needs, not the supply's maximum.",
    { id: z.string(), channel: z.number().int(), volts: z.number().optional(), current_limit: z.number().optional(), output: z.boolean().optional(), ovp: z.number().optional(), ocp: z.number().optional(), serial: z.string().optional() },
    async (a, ctx) => (await ctx.call("lab.supply.set", { id: a.id, channel: a.channel, ...(a.volts !== undefined ? { volts: a.volts } : {}), ...(a.current_limit !== undefined ? { currentLimit: a.current_limit } : {}), ...(a.output !== undefined ? { output: a.output } : {}), ...(a.ovp !== undefined ? { ovp: a.ovp } : {}), ...(a.ocp !== undefined ? { ocp: a.ocp } : {}), ...(a.serial ? { serial: a.serial } : {}) })).text,
  ),
  tool(
    "lab_supply_output",
    "Switch one supply channel's output on (waits for the person; checked against the limits at the present setting) or off (never waits).",
    { id: z.string(), channel: z.number().int(), on: z.boolean(), serial: z.string().optional() },
    async (a, ctx) => (await ctx.call("lab.supply.output", { id: a.id, channel: a.channel, on: a.on, ...(a.serial ? { serial: a.serial } : {}) })).text,
  ),
  tool(
    "lab_supply_measure",
    "Measure a supply channel's output voltage and current, and whether it is in CV or CC (CC = the load wants more than the limit: a short, or the limit is too low).",
    { id: z.string(), channel: z.number().int() },
    async (a, ctx) => (await ctx.call("lab.supply.measure", { id: a.id, channel: a.channel })).text,
  ),
  tool(
    "lab_supply_all_off",
    "Switch every output off, on one supply (id) or on every supply on the bench. Never waits for approval. Use it at once if something looks wrong (unexpected CC, smoke, a hot part).",
    { id: z.string().optional() },
    async (a, ctx) => (await ctx.call("lab.supply.allOff", a.id ? { id: a.id } : {})).message,
  ),
  tool(
    "lab_simulate_dut",
    "Start a simulated DUT console (a virtual serial port; boot log, prompt, a few commands), optionally powered from a simulated supply's channel so it boots when that output goes on. For trying the console and bring-up without hardware.",
    { name: z.string().optional(), powered_by: z.object({ id: z.string(), channel: z.number().int() }).optional() },
    async (a, ctx) => (await ctx.call("lab.simulate.dut", { ...(a.name ? { name: a.name } : {}), ...(a.powered_by ? { poweredBy: a.powered_by } : {}) })).message,
  ),
  // The Lab console (D0463): the bar of connected devices and one terminal of everything sent and received.
  tool(
    "lab_connect",
    "Put a device on the Lab console's bar: Zhinü asks it who it is (*IDN?). Its pill goes green when it answers, grey with why when it doesn't. Lines can be sent to it (lab_terminal_send) only while it is connected.",
    { id: z.string(), off: z.boolean().optional().describe("take it off the bar instead") },
    async ({ id, off }, ctx) => {
      if (off) return (await ctx.call("lab.disconnect", { id }), `${id} is off the bar.`);
      const l = await ctx.call("lab.connect", { id });
      return l.state === "connected" ? `${id} connected: ${l.note ?? ""}` : `${id} is not connected: ${l.note ?? l.state}`;
    },
  ),
  tool(
    "lab_terminal_read",
    "The Lab console's terminal: everything sent to and received from the devices, in time order, by whom (the person, you, other agents, Zhinü's drivers), with the traffic a bench action wrapped (▸ details). Give `since` (a line number from before) to read only newer lines, `device` for one device.",
    { since: z.number().int().optional(), device: z.string().optional(), limit: z.number().int().optional() },
    async (a, ctx) => {
      const { lines } = await ctx.call("lab.terminal.read", { ...(a.since !== undefined ? { since: a.since } : {}), ...(a.device ? { device: a.device } : {}), limit: a.limit ?? 200 });
      if (!lines.length) return "No lines.";
      return lines.map((l) => `#${l.n} ${l.at.slice(11, 23)} ${l.device} ${l.dir.toUpperCase()} (${l.by}) ${l.text}${l.details?.length ? `\n${l.details.map((d) => `    ${d.dir.toUpperCase()} ${d.text}`).join("\n")}` : ""}`).join("\n");
    },
  ),
  tool(
    "lab_terminal_send",
    "Send one line to a connected device (SCPI or its own protocol) and, for a query (it has a ?), read the answer. It shows in the Lab console's terminal as yours. A line that isn't a query may change the device, so it waits for the person's OK; read-only devices take queries only. Prefer the named tools (lab_read, lab_capture, lab_supply_set) when they fit: they check limits.",
    { id: z.string(), text: z.string() },
    async ({ id, text }, ctx) => {
      const { lines } = await ctx.call("lab.terminal.send", { id, text });
      return lines.map((l) => `${l.dir.toUpperCase()} ${l.text}`).join("\n");
    },
  ),
];
