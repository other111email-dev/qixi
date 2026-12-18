/**
 * Signal names (batch 30 e8, D0502): one naming scheme for every place a simulated signal is named, Virtuoso-like,
 * as a path from the cell being simulated (its top is "/"):
 *
 *   a net's voltage   /IN, /amp/FB      (the sheet path, then the net's name)
 *   a pin's current   /R1/1, /U1/OUT    (the part's sheet path, its reference, then the pin's name, or its number when it has none)
 *
 * Three formats, one per place (the approved mockup apps/zhinu/docs/mockups/plot-signal-names-batch-30.html):
 *   tree   the short name (IN, FB, 1); the folder says what it belongs to (Nets, amp, R1)
 *   chip   V(…) / I(…) with the shortest path that is still unambiguous: V(IN), V(amp/FB), I(R1), I(U1/OUT).
 *          Net names repeat between sheets, so a net keeps its sheet path; references are unique in a cell, so a
 *          current drops it. A two-terminal part's current is the part's (I(R1), into pin 1); any other names the pin.
 *   hover  the full path (/OUT), what it is ("net OUT, top sheet · voltage") and the simulator's own name (v(/out))
 *
 * The stored trace names ("V(/IN)", "I(R1)", "I(U1.3)", as sim.ts writes them and the simulator's results map
 * back to) stay as they are in runs; this module turns them into these names for people and agents, and reads
 * every form back (`resolveSignal`), so an agent may write V(IN), /IN, IN, I(R1), U1.3 or v(/in).
 *
 * The separator is one constant (SIGNAL_PATH_SEP): Ben, 2026-12-08, wants to test "/" with other people (some may
 * read it as a division), so changing it later is cheap. Net names as KiCad writes them ("/amp/FB") always use "/"
 * (KiCad's own), which is read with KICAD_SEP and written with SIGNAL_PATH_SEP. Portable (D0019).
 */

/** The separator between a path's parts, everywhere a person or an agent reads a signal's name. */
export const SIGNAL_PATH_SEP = "/";
/** KiCad's separator in net names (sheet paths): "/amp/FB" (KiCad `SCH_SHEET_PATH::PathHumanReadable`). */
const KICAD_SEP = "/";

export type SignalKind = "voltage" | "current";

export interface SignalName {
  kind: SignalKind;
  /** The path's parts from the simulated cell's top: ["amp", "FB"], ["R1", "1"], ["U1", "OUT"]. */
  segs: string[];
  /** The sheet's path parts (["amp"]); empty on the top sheet. */
  sheet: string[];
  /** A voltage: the net as KiCad names it ("/amp/FB", "GND", "Net-(J1-Pin_1)"). */
  net?: string;
  /** A current: the part and the pin (its number), and whether the part has two pins (its current is the part's). */
  ref?: string;
  pin?: string;
  pinName?: string;
  twoTerminal?: boolean;
  /** This current is the part's own (SPICE's I(R1)): a two-terminal part's first pin, or a part whose pins aren't known. */
  partCurrent?: boolean;
  /** A global or power net (GND, +5V): named the same on every sheet. */
  global?: boolean;
  /** A net nobody named (KiCad's Net-(…) / unconnected-(…)). */
  unnamed?: boolean;
  /** What follows in the trace name: " dB", " phase", " R5=2k". */
  suffix?: string;
  /** The trace name as the run stores it (V(/IN), I(R1)), when it came from one. */
  trace?: string;
}

/** What the trace names need from the design: each part's sheet and pins (number → name). */
export interface SignalContext {
  /** A part's sheet as KiCad writes it in net names: "/" for the top, "/amp/" for a sub-sheet. */
  sheetOf?: (ref: string) => string | undefined;
  /** A part's pins (number and name), to name a pin current and know a two-terminal part. */
  pinsOf?: (ref: string) => { number: string; name?: string }[] | undefined;
}

/** KiCad's escapes in net names ({slash}, {space}…) back to the characters, for showing (KiCad `UnescapeString`). */
export function unescapeNetName(s: string): string {
  return s
    .replace(/\{slash\}/g, "/")
    .replace(/\{space\}/g, " ")
    .replace(/\{dblquote\}/g, '"')
    .replace(/\{quote\}/g, "'")
    .replace(/\{backslash\}/g, "\\")
    .replace(/\{comma\}/g, ",")
    .replace(/\{lt\}/g, "<")
    .replace(/\{gt\}/g, ">");
}

/** A net nobody named: KiCad's default names (`SCH_PIN::GetDefaultNetName`, eeschema/sch_pin.cpp, 9.0.8): "Net-(R1-Pad2)", "Net-(J1-Pin_1)", "unconnected-(U1-NC-Pad5)". */
export const isAutoNetName = (net: string) => /^(Net|unconnected)-\(/.test(net);

/** A global or power net: no sheet path and not KiCad's default name (GND, +5V, a global label). */
export const isGlobalNet = (net: string) => !net.startsWith(KICAD_SEP) && !isAutoNetName(net);

/**
 * An unnamed net in words: "Net-(J1-Pin_1)" → "unnamed net (J1 pin 1)", "Net-(R1-Pad2)" → "unnamed net (R1 pin 2)",
 * "Net-(U1-OUT-Pad6)" → "unnamed net (U1 pin OUT, 6)". KiCad builds the name from one pin on the net
 * (`SCH_PIN::GetDefaultNetName`): the reference, then the pin's shown name when it differs from its number (and
 * "-Pad<number>" when the name repeats or the pin is unconnected), else "-Pad<number>". A named net is returned as is.
 */
export function unnamedNetLabel(net: string): string {
  const m = net.match(/^(Net|unconnected)-\((.*)\)$/);
  if (!m) return net;
  const word = m[1] === "unconnected" ? "unconnected pin" : "unnamed net";
  const body = m[2]!;
  // An unannotated part: KiCad names the net after the symbol's UUID (`SCH_PIN::GetDefaultNetName`, sch_pin.cpp:1680).
  const uuid = body.match(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-Pad(.+)$/i);
  if (uuid) return `${word} (unannotated part, pin ${unescapeNetName(uuid[1]!)})`;
  // Reference: everything up to the first "-" (references have no "-"); then name and/or Pad<number>.
  const dash = body.indexOf("-");
  if (dash < 0) return `${word} (${body})`;
  const ref = body.slice(0, dash);
  const rest = body.slice(dash + 1);
  const pad = rest.match(/^(?:(.*)-)?Pad(.+)$/);
  const name = pad ? pad[1] : rest;
  const num = pad?.[2];
  const nameShown = name ? unescapeNetName(name).replace(/^Pin_(\w+)$/, "$1") : undefined;
  const pin = nameShown && num && nameShown !== num ? `${nameShown}, ${num}` : (nameShown ?? num ?? rest);
  return `${word} (${ref} pin ${pin})`;
}

/** KiCad's sheet path ("/", "/amp/", "/amp/filter/") as path parts (["amp", "filter"]). */
const sheetSegs = (sheetPath: string | undefined) => (sheetPath ?? KICAD_SEP).split(KICAD_SEP).filter(Boolean);

/** A net's voltage, from its KiCad name: "/IN" → /IN, "/amp/FB" → /amp/FB, "GND" → /GND, "Net-(J1-Pin_1)" → /Net-(J1-Pin_1). */
export function netSignal(net: string, suffix = ""): SignalName {
  if (net.startsWith(KICAD_SEP)) {
    const parts = net.split(KICAD_SEP).slice(1);
    const name = parts.pop() ?? "";
    return { kind: "voltage", segs: [...parts, name], sheet: parts, net, ...(suffix ? { suffix } : {}) };
  }
  return { kind: "voltage", segs: [net], sheet: [], net, ...(isAutoNetName(net) ? { unnamed: true } : { global: true }), ...(suffix ? { suffix } : {}) };
}

/** A part's first pin by number (SPICE's current of a two-terminal part flows into it). */
const firstPin = (pins: { number: string }[]) => [...pins].sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }))[0]?.number;

/** A pin's (or a two-terminal part's) current: /R1/1, /U1/OUT; on a sub-sheet /amp/R3/1. */
export function pinSignal(ref: string, pin: string, ctx: SignalContext = {}, suffix = ""): SignalName {
  const pins = ctx.pinsOf?.(ref);
  const p = pins?.find((x) => x.number === pin);
  const name = p?.name && p.name !== "~" && p.name !== p.number ? p.name : undefined;
  const sheet = sheetSegs(ctx.sheetOf?.(ref));
  return { kind: "current", segs: [...sheet, ref, name ?? pin], sheet, ref, pin, ...(name ? { pinName: name } : {}), ...(pins?.length === 2 ? { twoTerminal: true, ...(firstPin(pins) === pin ? { partCurrent: true } : {}) } : {}), ...(suffix ? { suffix } : {}) };
}

/**
 * A stored trace name as a signal: "V(/IN)", "V(/OUT) dB", "I(R1)" (a part's current, into pin 1), "I(U1.3)" (a pin's),
 * "V(GND)". Anything else (a CSV column, a scope channel, a sub-circuit's inside "V(XU1.7)") is undefined: shown as it is.
 */
export function fromTraceName(trace: string, ctx: SignalContext = {}, unit?: string): SignalName | undefined {
  const m = trace.match(/^([VI])\((.+?)\)((?: .*)?)$/);
  // A path, as an exported CSV's header writes it ("/IN", "/amp/FB", "/R1/1"), read back with its unit: V a net, A a pin.
  if (!m) return trace.startsWith(SIGNAL_PATH_SEP) && (unit === "V" || unit === "A") ? fromPath(trace, unit, ctx) : undefined;
  const [, letter, inner, suffix = ""] = m;
  if (letter === "V") {
    // A sub-circuit's inside (XU1.7) isn't a net of the cell.
    if (!inner!.startsWith(KICAD_SEP) && /^X[^.]*\./i.test(inner!)) return undefined;
    return { ...netSignal(inner!, suffix), trace };
  }
  const dot = inner!.match(/^([^.]+)\.(.+)$/);
  if (dot) return { ...pinSignal(dot[1]!, dot[2]!, ctx, suffix), trace };
  // A part's own current (SPICE's): into its first pin. A two-terminal part's pin 1; a source's or anything else's, the part.
  const pins = ctx.pinsOf?.(inner!);
  if (pins && pins.length === 2) return { ...pinSignal(inner!, firstPin(pins)!, ctx, suffix), trace };
  const sheet = sheetSegs(ctx.sheetOf?.(inner!));
  return { kind: "current", segs: [...sheet, inner!], sheet, ref: inner!, partCurrent: true, ...(suffix ? { suffix } : {}), trace };
}

/** A reference designator: R1, U1A, #PWR01. */
const REF = /^[A-Za-z#]+\d+[A-Za-z]?$/;
/** A trace's variant at the end of its name (sim.ts, plot sweeps): " dB", " phase", " (2)", " R5=2k". */
const VARIANT = / (?:dB|phase|\(\d+\)|[^\s=]+=\S+)$/;
/** "/Power Supply/VIN dB" → ["/Power Supply/VIN", " dB"]: only known variants are split off. */
function splitVariants(text: string): [string, string] {
  let path = text;
  let suffix = "";
  for (let m = path.match(VARIANT); m; m = path.match(VARIANT)) {
    suffix = m[0] + suffix;
    path = path.slice(0, m.index);
  }
  return [path, suffix];
}

/** A path written out ("/IN", "/R1/1", "/OUT dB"): a net's voltage (unit V) or a pin's current (unit A). */
function fromPath(text: string, unit: "V" | "A", ctx: SignalContext): SignalName | undefined {
  // Only a trace's known variants are a suffix (" dB", " phase", " (2)", " R5=2k"): a sheet or net may have spaces.
  const [path, suffix] = splitVariants(text);
  const segs = path.split(SIGNAL_PATH_SEP).filter(Boolean);
  if (!segs.length) return undefined;
  if (unit === "V") return { ...netSignal(KICAD_SEP + segs.join(KICAD_SEP), suffix), trace: text };
  // A part's own current with no pin ("/R1", "/amp/R3": exported without the design's pins): the last part is a reference.
  const last = segs[segs.length - 1]!;
  // A pin written with a dot (D0505): "/amp/U1.OUT", "/U1.3": the part's reference, then the pin's name or number.
  const dotted = last.match(/^([A-Za-z#]+\d+[A-Za-z]?)\.(.+)$/);
  if (dotted) {
    const [, ref, pinText] = dotted as unknown as [string, string, string];
    const pin = ctx.pinsOf?.(ref)?.find((p) => p.name === pinText)?.number ?? pinText;
    const sig = pinSignal(ref, pin, ctx, suffix);
    // The sheet as written, when the design doesn't say (an exported CSV read back without it).
    return { ...sig, ...(ctx.sheetOf?.(ref) === undefined && segs.length > 1 ? { sheet: segs.slice(0, -1), segs: [...segs.slice(0, -1), ...sig.segs.slice(-2)] } : {}), trace: text };
  }
  if (segs.length === 1 || ctx.pinsOf?.(last) || (REF.test(last) && !REF.test(segs[segs.length - 2]!))) {
    const pins = ctx.pinsOf?.(last);
    if (pins?.length === 2) return { ...pinSignal(last, firstPin(pins)!, ctx, suffix), trace: text };
    return { kind: "current", segs, sheet: segs.slice(0, -1), ref: last, partCurrent: true, ...(suffix ? { suffix } : {}), trace: text };
  }
  const ref = segs[segs.length - 2]!;
  const pinText = segs[segs.length - 1]!;
  const pin = ctx.pinsOf?.(ref)?.find((p) => p.name === pinText)?.number ?? pinText;
  return { ...pinSignal(ref, pin, ctx, suffix), trace: text };
}

/** A current is the part's own (one row, D0505): a two-terminal part's, or a part's whose pin isn't named. */
const isPartCurrent = (s: SignalName) => s.kind === "current" && (!!s.partCurrent || !s.pin);
/** A current's last part (D0505): the part (R1) for its own current, else the part and its pin with a dot (U1.OUT). */
const currentTail = (s: SignalName) => (isPartCurrent(s) ? s.ref! : `${s.ref}.${s.pinName ?? s.pin}`);

/**
 * The flat name (D0505, batch 31 f2): the full path from the simulated cell's top, always starting with "/", "/" only
 * between sheets and "." only between a part and its pin: /IN, /amp/FB, /GND, /R1, /amp/U1.OUT. No V(…) / I(…): the
 * V or I badge beside it says which. Chips, legends, Measure and the hover use it.
 */
export function flatName(s: SignalName): string {
  const sfx = s.suffix ?? "";
  if (s.kind === "voltage") return SIGNAL_PATH_SEP + (s.global ? [unescapeNetName(s.net!)] : s.segs.map(unescapeNetName)).join(SIGNAL_PATH_SEP) + sfx;
  return SIGNAL_PATH_SEP + [...s.sheet.map(unescapeNetName), currentTail(s)].join(SIGNAL_PATH_SEP) + sfx;
}

/** The full path from the simulated cell (D0505): /IN, /amp/FB, /R1, /amp/U1.OUT (the flat name without its variant). */
export const signalPath = (s: SignalName) => flatName({ ...s, suffix: "" });

/**
 * The tree's local name (D0505): a net's own name (FB, the folder is its sheet), a two-terminal part's current as the
 * part (R1, one row), another pin's as the part and pin (U1.OUT); an unnamed net in words.
 */
export function treeLabel(s: SignalName): string {
  if (s.unnamed && s.net) return unnamedNetLabel(s.net);
  if (s.kind === "current") return currentTail(s);
  return unescapeNetName(s.segs[s.segs.length - 1] ?? "");
}

/** The badge letter of a signal (D0505): V for a voltage, I for a current. */
export const badgeOf = (s: SignalName): "V" | "I" => (s.kind === "voltage" ? "V" : "I");

/** The unit letter of a trace: V for a voltage, A for a current. */
export const unitLetter = (s: SignalName) => (s.kind === "voltage" ? "V" : "A");

/**
 * The name agents read in tool answers (D0502, its pin written with a dot since D0505): V(IN), V(amp/FB), V(GND),
 * I(R1), I(U1.OUT), with the trace's suffix (" dB"). People see the flat name with a badge (flatName).
 */
export function chipName(s: SignalName): string {
  const sfx = s.suffix ?? "";
  if (s.kind === "voltage") return `V(${s.segs.map(unescapeNetName).join(SIGNAL_PATH_SEP)})${sfx}`;
  return `I(${currentTail(s)})${sfx}`;
}

/** The simulator's own name, as ngspice writes it in its results: v(/out), i(v1), @r1[i], i(xu1:3). */
export function simulatorName(s: SignalName, opts: { element?: string } = {}): string {
  if (s.kind === "voltage") return `v(${spiceNode(s.net ?? s.segs.join(KICAD_SEP))})`;
  const el = (opts.element ?? s.ref ?? "").toLowerCase();
  if (s.pin && !s.partCurrent) return `i(${el}:${s.pin.toLowerCase()})`;
  // ngspice keeps a branch current for sources and inductors (i(v1)); other devices as @name[i].
  return /^[vlbefh]/.test(el) ? `i(${el})` : `@${el}[i]`;
}

/** The net as ngspice's node (lower case, as ngspice writes it); KiCad `ConvertToSpiceMarkup` (sim/spice_generator.cpp) as spice.ts. */
function spiceNode(net: string): string {
  let s = unescapeNetName(net);
  s = s.replace(/~\{([^}]*)\}/g, "~$1").replace(/[_^]\{([^}]*)\}/g, "$1");
  s = s.replace(/[%(),[\]<>~ ]/g, "_");
  return s.toLowerCase();
}

/** What it is, in words: "net OUT, top sheet · voltage", "net FB, sheet amp · voltage", "pin OUT (3) of U1 · current". */
export function signalWhat(s: SignalName): string {
  if (s.kind === "voltage") {
    const name = s.unnamed && s.net ? unnamedNetLabel(s.net) : `net ${unescapeNetName(s.segs[s.segs.length - 1] ?? "")}`;
    const where = s.global ? "global" : s.sheet.length ? `sheet ${s.sheet.join(SIGNAL_PATH_SEP)}` : "top sheet";
    return `${name}, ${where} · voltage${s.suffix ? ` (${s.suffix.trim()})` : ""}`;
  }
  const part = `${s.ref}${s.sheet.length ? `, sheet ${s.sheet.join(SIGNAL_PATH_SEP)}` : ""}`;
  const what = s.pin && !s.partCurrent ? `pin ${s.pinName ? `${s.pinName} (${s.pin})` : s.pin} of ${part}` : s.pin ? `${part}, into pin ${s.pin}` : part;
  return `${what} · current${s.suffix ? ` (${s.suffix.trim()})` : ""}`;
}

/**
 * A current's direction in words (D0505, batch 31 f2: "hovering a current says its direction"): "Current into V1's
 * pin 1 (+), through V1, out of pin 2." for a two-terminal part, "Current into U1's pin OUT (6)." for another pin,
 * "Current through V1 (SPICE's branch current)." when the pins aren't known. Undefined for a voltage.
 */
export function currentDirection(s: SignalName, ctx: SignalContext = {}): string | undefined {
  if (s.kind !== "current" || !s.ref) return undefined;
  const pins = ctx.pinsOf?.(s.ref);
  const named = (num: string) => {
    const n = pins?.find((p) => p.number === num)?.name;
    return n && n !== "~" && n !== num ? `${num} (${n})` : num;
  };
  const sfx = s.suffix ? ` (${s.suffix.trim()})` : "";
  if (!s.pin) return `Current through ${s.ref} (SPICE's own current of the part)${sfx}.`;
  if (s.twoTerminal && pins) {
    const other = pins.find((p) => p.number !== s.pin)?.number;
    return `Current into ${s.ref}'s pin ${named(s.pin)}, through ${s.ref}${other ? `, out of pin ${named(other)}` : ""}${sfx}.`;
  }
  return `Current into ${s.ref}'s pin ${named(s.pin)}${sfx}.`;
}

/** SPICE's sign, said once in every current's hover (D0505). */
export const CURRENT_SIGN_NOTE = "SPICE's sign: a supply delivering power reads negative.";

/** The hover's three lines: the full path, what it is, the simulator's own name. */
export function signalHover(s: SignalName, opts: { simulator?: string; element?: string } = {}): { path: string; what: string; sim: string } {
  return { path: signalPath(s) + (s.suffix ?? ""), what: signalWhat(s), sim: `${opts.simulator ?? "ngspice"}: ${simulatorName(s, opts)}` };
}

/** The hover as one tooltip text (title attribute); a current also says its direction and SPICE's sign (D0505). */
export const signalHoverText = (s: SignalName, opts: { simulator?: string; element?: string; ctx?: SignalContext } = {}) => {
  const h = signalHover(s, opts);
  const dir = currentDirection(s, opts.ctx);
  return dir ? `${h.path}\n${dir}\n${CURRENT_SIGN_NOTE}\n${h.sim}` : `${h.path}\n${h.what}\n${h.sim}`;
};

/** The chip name of a stored trace name, or the name itself when it isn't a design signal (a CSV column). */
export const chipOfTrace = (trace: string, ctx: SignalContext = {}, unit?: string) => {
  const s = fromTraceName(trace, ctx, unit);
  return s ? chipName(s) : trace;
};

/** The path of a stored trace name (for a CSV header: "/IN"), or the name itself when it isn't a design signal. */
export const pathOfTrace = (trace: string, ctx: SignalContext = {}, unit?: string) => {
  const s = fromTraceName(trace, ctx, unit);
  if (!s) return trace;
  // A global net keeps KiCad's whole name (V(GND), so it never reads back as a top-sheet /GND); KiCad's escapes stay
  // ("/A{slash}B", "/A{comma}B"), so a header neither splits at a comma nor grows a sheet.
  if (s.global) return `V(${s.net})${s.suffix ?? ""}`;
  // A current as on its chip (D0505): /R1, /amp/U1.OUT.
  if (s.kind === "current") return SIGNAL_PATH_SEP + [...s.sheet, currentTail(s)].join(SIGNAL_PATH_SEP) + (s.suffix ?? "");
  return SIGNAL_PATH_SEP + s.segs.join(SIGNAL_PATH_SEP) + (s.suffix ?? "");
};

/** The flat name of a stored trace name (D0505: "/IN", "/amp/U1.OUT"), or the name itself when it isn't a design signal. */
export const flatOfTrace = (trace: string, ctx: SignalContext = {}, unit?: string) => {
  const s = fromTraceName(trace, ctx, unit);
  return s ? flatName(s) : trace;
};

// ---------- Reading what an agent or a person writes ----------

/** What a written signal asks for: a kind (when it says), path parts, and a suffix. */
interface Query {
  /** The name as written inside V(…) / I(…), for an exact match on KiCad's net name (GND vs /GND). */
  raw: string;
  kind?: SignalKind;
  segs: string[];
  /** Absolute (/IN): matched from the top; else from the end (IN matches /amp/IN when only one does). */
  absolute: boolean;
  suffix: string;
}

function parseQuery(text: string): Query {
  let t = text.trim();
  let kind: SignalKind | undefined;
  let suffix = "";
  // V(…) / I(…) and ngspice's v(…), i(…), @r1[i]; a suffix after the parenthesis (" dB").
  const fn = t.match(/^([VvIi])\((.+)\)((?: .*)?)$/);
  const at = t.match(/^@([^[]+)\[i\]$/i);
  const branch = t.match(/^(.+)#branch$/i);
  if (fn) {
    kind = /v/i.test(fn[1]!) ? "voltage" : "current";
    t = fn[2]!;
    suffix = fn[3] ?? "";
  } else if (at) {
    kind = "current";
    t = at[1]!;
  } else if (branch) {
    kind = "current";
    t = branch[1]!;
  }
  const absolute = t.startsWith(SIGNAL_PATH_SEP) || t.startsWith(KICAD_SEP);
  const segs = t.split(SIGNAL_PATH_SEP === KICAD_SEP ? KICAD_SEP : new RegExp(`[${SIGNAL_PATH_SEP}${KICAD_SEP}]`)).filter(Boolean);
  return { raw: t, ...(kind ? { kind } : {}), segs, absolute, suffix };
}

/** ngspice's pin current i(xu1:3), and Zhinü's pin "U1.3", as a current query; undefined when it doesn't look like one. */
function pinQuery(q: Query): Query | undefined {
  if (q.kind === "voltage" || !/^[A-Za-z#]+\d+[A-Za-z]?[.:][\w+~-]+$/.test(q.raw)) return undefined;
  const [ref, pin] = q.raw.split(/[.:]/) as [string, string];
  return { raw: q.raw, kind: "current", segs: [ref, pin], absolute: false, suffix: q.suffix };
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase() || unescapeNetName(a).toLowerCase() === b.toLowerCase();

/** How well a signal answers a query: 0 = not at all; higher = closer (exact path beats a suffix match). */
function score(s: SignalName, q: Query): number {
  if (q.kind && q.kind !== s.kind) return 0;
  if ((s.suffix ?? "").trim().toLowerCase() !== q.suffix.trim().toLowerCase()) return 0;
  // KiCad's own name, exactly: GND is the global net, /GND the top sheet's.
  if (s.kind === "voltage" && s.net && q.raw === s.net) return 5;
  if (s.kind === "voltage" && s.net && same(s.net, q.raw)) return 4;
  // Every name the signal goes by: its path parts; a current also by the part alone (I(R1)) and by the pin's number or name.
  const forms: string[][] = [s.segs];
  if (s.kind === "current" && s.ref) {
    if (s.pin) forms.push([...s.sheet, s.ref, s.pin]);
    if (s.partCurrent || !s.pin) forms.push([...s.sheet, s.ref]);
  }
  if (s.unnamed && s.net) forms.push([s.net]);
  let best = 0;
  for (const f of forms) {
    if (q.segs.length > f.length) continue;
    const tail = f.slice(f.length - q.segs.length);
    if (!tail.every((x, i) => same(x, q.segs[i]!))) continue;
    // From the top: the whole path; a current's sheet may be left out (references are unique).
    const whole = q.segs.length === f.length;
    const partOnly = s.kind === "current" && tail[0] === s.ref;
    if (q.absolute && !whole && !partOnly) continue;
    best = Math.max(best, whole ? 3 : partOnly ? 2 : 1);
  }
  return best;
}

/**
 * Find the signal a written name means, among the ones there are: V(IN), V(/IN), /IN, IN, v(/in), amp/FB, FB (when
 * only one sheet has an FB), I(R1), R1, I(U1/OUT), U1/OUT, U1.3, i(xu1:3), @r1[i], "V(OUT) dB". Case doesn't matter.
 * Undefined when nothing matches; `ambiguous` lists the ties.
 */
export function resolveSignal<T extends SignalName>(text: string, signals: T[]): { found?: T; ambiguous?: T[] } {
  const q0 = parseQuery(text);
  if (!q0.segs.length) return {};
  // Net names first ("P3.3V", "V3.3", "VCC3.3" are nets), then a pin ("U1.3").
  // A path ending in a dotted pin (D0505): /amp/U1.OUT, amp/U1.3 — a net of that name first, else the pin.
  const last = q0.segs[q0.segs.length - 1]!;
  const dotted = (q0.segs.length > 1 || q0.absolute) && q0.kind !== "voltage" ? last.match(/^([A-Za-z#]+\d+[A-Za-z]?)[.:](.+)$/) : null;
  if (dotted) {
    const asNet = !q0.kind ? resolveWith({ ...q0, kind: "voltage" }, signals) : {};
    if (asNet.found || asNet.ambiguous) return asNet;
    return resolveWith({ ...q0, kind: "current", segs: [...q0.segs.slice(0, -1), dotted[1]!, dotted[2]!] }, signals);
  }
  const pq = pinQuery(q0);
  if (pq) {
    const asNet = pq && !q0.kind ? resolveWith({ ...q0, kind: "voltage" }, signals) : {};
    return asNet.found || asNet.ambiguous ? asNet : resolveWith(pq, signals);
  }
  return resolveWith(q0, signals);
}

function resolveWith<T extends SignalName>(q: Query, signals: T[]): { found?: T; ambiguous?: T[] } {
  const scored = signals.map((s) => [s, score(s, q)] as const).filter(([, n]) => n > 0);
  if (!scored.length) return {};
  const top = Math.max(...scored.map(([, n]) => n));
  const best = scored.filter(([, n]) => n === top).map(([s]) => s);
  // A net's voltage over a pin's current when the query didn't say (IN is the net, not a pin called IN).
  const pick = best.length > 1 && !q.kind ? best.filter((s) => s.kind === "voltage") : best;
  if (pick.length === 1) return { found: pick[0]! };
  return { ambiguous: pick.length ? pick : best };
}

/** A design's parts' pins (number and name) from its nets, as a context for the names (I(U1/OUT)). Sheets aren't known here. */
export function contextFromNets(nets: { nodes: (string | { ref: string; pin: string; pinName?: string })[] }[]): SignalContext {
  const pinsByRef = new Map<string, { number: string; name?: string }[]>();
  for (const n of nets) for (const x0 of n.nodes) {
    const x = typeof x0 === "string" ? { ref: x0.slice(0, x0.lastIndexOf(".")), pin: x0.slice(x0.lastIndexOf(".") + 1) } : x0;
    const l = pinsByRef.get(x.ref) ?? [];
    if (!l.some((p) => p.number === x.pin)) l.push({ number: x.pin, ...("pinName" in x && x.pinName ? { name: x.pinName } : {}) });
    pinsByRef.set(x.ref, l);
  }
  return { pinsOf: (r) => pinsByRef.get(r) };
}

/** A design's nets as signals (voltages) and its parts' pins (currents), for `resolveSignal`. */
export function designSignals(nets: { name: string; nodes: { ref: string; pin: string; pinName?: string }[] }[], ctx: SignalContext = {}): SignalName[] {
  const out: SignalName[] = nets.map((n) => netSignal(n.name));
  const pinsByRef = new Map<string, { number: string; name?: string }[]>();
  for (const n of nets) for (const x of n.nodes) {
    const l = pinsByRef.get(x.ref) ?? [];
    if (!l.some((p) => p.number === x.pin)) l.push({ number: x.pin, ...(x.pinName ? { name: x.pinName } : {}) });
    pinsByRef.set(x.ref, l);
  }
  const c: SignalContext = { ...ctx, pinsOf: ctx.pinsOf ?? ((r) => pinsByRef.get(r)) };
  for (const [ref, pins] of pinsByRef) for (const p of pins) out.push(pinSignal(ref, p.number, c));
  return out;
}

// ---------- Unnamed nets that carry a signal (check_cell's info, D0502) ----------

/**
 * Nets with KiCad's default name that join pins of two or more parts: a signal or a supply nobody named. A net on
 * one part only (a pin to itself, an unconnected pin) and no-connects (unconnected-(…)) are left out.
 */
export function unnamedSignalNets<N extends { name: string; nodes: (string | { ref: string })[]; power?: boolean }>(nets: N[]): N[] {
  /** A node's reference: { ref } from the netlist, or "R1.2" as the session sends it. */
  const refOf = (x: string | { ref: string }) => (typeof x === "string" ? (x.includes(".") ? x.slice(0, x.lastIndexOf(".")) : x) : x.ref);
  return nets.filter((n) => !n.power && /^Net-\(/.test(n.name) && new Set(n.nodes.map(refOf).filter((r) => !r.startsWith("#"))).size >= 2);
}

/**
 * A net's card title (the schematic's net card, D0502 §4): the short name ("IN", not KiCad's "/IN", which read as if
 * the agent had written the slash), an unnamed net in words ("unnamed net (J1 pin 1)"), and the hover: the path from
 * the cell's top, where it is, and KiCad's own name.
 */
export function netCardTitle(net: string): { title: string; tip: string } {
  const s = netSignal(net);
  const where = s.global ? "global net (the same on every sheet)" : s.unnamed ? "nobody named it: KiCad names it after one of its pins" : s.sheet.length ? `sheet ${s.sheet.join(SIGNAL_PATH_SEP)}` : "top sheet";
  return { title: treeLabel(s), tip: `${signalPath(s)}\n${where}\nKiCad: ${net}` };
}

// ---------- Renamed nets keep their traces (D0502 §3) ----------

/** "V(/IN) dB" → ["V(/IN)", " dB"]: the trace of the net, and its variant. */
const splitTrace = (t: string): [string, string] => {
  const m = t.match(/^([VI]\(.+?\))((?: .*)?)$/);
  return m ? [m[1]!, m[2] ?? ""] : [t, ""];
};

/**
 * Stable anchors (pin-anchored nets, Q0012) for the voltage traces a plot view keeps: "V(/IN)" → "net:<part id>.<pin>"
 * (`netAnchor`). A part's current is keyed by its reference, which a net rename doesn't touch.
 */
export function traceAnchors(traces: string[], anchorOf: (net: string) => string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const t of traces) {
    const [base] = splitTrace(t);
    const m = base.match(/^V\((.+)\)$/);
    if (!m || out[base]) continue;
    const a = anchorOf(m[1]!);
    if (a) out[base] = a;
  }
  return out;
}

/**
 * The stored traces a run doesn't have because their net was renamed: old trace → the run's trace of the same net
 * now ("V(/IN)" → "V(/VIN)", "V(/IN) dB" → "V(/VIN) dB"), found through the anchor (`netNow`: the net its pin is on
 * now, `netNameOf`). Traces the run has, or whose net isn't found, are left out.
 */
export function followRenamedNets(stored: string[], have: Iterable<string>, anchors: Record<string, string>, netNow: (anchor: string) => string | undefined): Record<string, string> {
  const run = new Set(have);
  const out: Record<string, string> = {};
  for (const t of stored) {
    if (run.has(t)) continue;
    const [base, suffix] = splitTrace(t);
    const a = anchors[base];
    const net = a ? netNow(a) : undefined;
    const now = net ? `V(${net})${suffix}` : undefined;
    if (now && now !== t && run.has(now)) out[t] = now;
  }
  return out;
}
