/**
 * A small circuit in one call (Q0210). An AI used to draw one part by part, a request for each step, and a free day of
 * Gemini was over after a drawing or two. Here it says the parts and what is joined; plain code lays it out
 * (circuit-layout.ts), draws it with the same tools as before, and checks it, all in one answer. Each change is recorded
 * as any other, with the drawing's reason.
 */
import { bareCellPath, computeNetlist, contentBox, KICAD_LIBRARY, type LibSymbol, PartKind, pinLocation, type Project } from "@zhinu/core";
import { z } from "zod";
import { type CircuitNet, type CircuitPart, isRail, layCircuit, MOST, wiresOf } from "./circuit-layout.ts";
import { addToStack, symbolFor } from "./library-tools.ts";
import { asksToKeep } from "./agent-changes.ts";
import { keepOverview, keepRoles } from "./document-tools.ts";
import { nameAsValue } from "./part-value.ts";
import { drawnWhole } from "./undo-whole.ts";
import { parsePin, runTool, stackCellFor, type ToolContext, type ToolDef } from "./tools.ts";

/** What to place: a cell of a library, or a KiCad symbol. */
interface Found { ref: string; symbol: LibSymbol; place: { library: string; cell: string } | { part: string }; value?: string | undefined; pins?: number | undefined; /** Its value is the library's: nobody gave one. */ unchosen?: boolean }

async function find(ctx: ToolContext, p: { ref: string; part: string; value?: string | undefined; pins?: number | undefined }): Promise<Found> {
  const kind = PartKind.safeParse(p.part.trim().toLowerCase());
  const [, inLib, inCell] = /^([^:]+):(.+)$/.exec(p.part.trim()) ?? [];
  // A part of one of the knowledge base's own libraries, by its id: "car-parts:ESP32-CAM".
  const named = inLib && inLib !== KICAD_LIBRARY && (await ctx.call("libraries.list", {}).catch(() => undefined))?.libraries.some((l) => l.name === inLib) ? { library: inLib, cell: inCell! } : undefined;
  const own = named ?? (kind.success ? (await ctx.call("libraries.find", { kind: kind.data, ...(p.pins ? { pins: p.pins } : {}), limit: 5 })).matches.find((m) => m.allowed) : await stackCellFor(ctx, p.part));
  const rest = { ref: p.ref, value: p.value, pins: p.pins };
  if (own) {
    const { cell } = await ctx.call("libraries.cell", { library: own.library, cell: own.cell });
    const symbol = symbolFor(cell, {}, p.pins), v = cell.parameters["value"];
    if (symbol.unitCount > 1) throw new Error(`${p.ref}: ${own.library}:${own.cell} is drawn in ${symbol.unitCount} units, which draw_circuit can place only from KiCad's libraries. Give a KiCad id from search_parts, or for each op-amp in it a part of the kind opamp`);
    // "OpAmp" and "NPN" only say what it is; a resistance, a voltage or a colour is a choice somebody has to make.
    return { ...rest, symbol, place: { library: own.library, cell: own.cell }, unchosen: !!(v?.unit || v?.choices) && (!p.value || !!nameAsValue(cell, p.value)) };
  }
  if (!p.part.includes(":")) throw new Error(`${p.ref}: no part "${p.part}". Give a kind (${PartKind.options.filter((k) => !["other", "nport", "module", "power", "ic"].includes(k)).join(", ")}) or an id that search_parts lists`);
  return { ...rest, symbol: (await ctx.call("library.get", { libId: p.part })).symbol, place: { part: p.part } };
}

/** An op-amp's output has no name on its symbol: the one pin without. */
function outOf(s: LibSymbol, pin: string) {
  const bare = s.pins.filter((p) => !p.name || p.name === "~");
  return /^(out|output|o)$/i.test(pin) && new Set(bare.map((p) => p.number)).size === 1 ? bare[0] : undefined;
}

/** What is laid out and placed: a part, or each unit of one that has several (an LM358: two amplifiers, and its supply pins). */
function unitsOf(f: Found): (CircuitPart & { of: string; unit?: number })[] {
  if (f.symbol.unitCount <= 1) return [{ ref: f.ref, of: f.ref, symbol: f.symbol }];
  return Array.from({ length: f.symbol.unitCount }, (_, i) => i + 1).flatMap((unit) => {
    const mine = <T extends { unit: number }>(l: T[]) => l.filter((x) => x.unit === 0 || x.unit === unit).map((x) => ({ ...x, unit: 1 }));
    // A pin all units share is wired at the first.
    const pins = mine(f.symbol.pins).filter((p) => unit === 1 || !f.symbol.pins.some((x) => x.unit === 0 && x.number === p.number));
    return f.symbol.pins.some((p) => p.unit === unit) ? [{ ref: `${f.ref}/${unit}`, of: f.ref, unit, symbol: { ...f.symbol, unitCount: 1, pins, graphics: mine(f.symbol.graphics) } }] : [];
  });
}
const waiting = (p: Project | undefined) => Object.values(p?.proposals ?? {}).flatMap((x) => x.changes).filter((c) => c.decision.status === "pending").length;

/** "D1.K" and "D1.2" are one pin: by its number. */
function pinNumber(found: Map<string, Found>, asked: string): string {
  const { ref, pin } = parsePin(asked.trim()), f = found.get(ref);
  if (!f) throw new Error(`${asked}: no part ${ref} in parts`);
  const hit = f.symbol.pins.find((p) => p.number === pin) ?? f.symbol.pins.find((p) => p.name.toLowerCase() === pin.toLowerCase()) ?? outOf(f.symbol, pin);
  if (!hit) throw new Error(`${asked}: ${ref} has the pins ${[...new Map(f.symbol.pins.map((p) => [p.number, p.name && p.name !== "~" && p.name !== p.number ? `${p.number} (${p.name})` : p.number])).values()].join(", ")}`);
  return `${ref}.${hit.number}`;
}

export const CIRCUIT_TOOLS: ToolDef[] = [
  {
    name: "draw_circuit",
    description:
      `Draws a small circuit whole, in one call: up to ${MOST} parts and what is joined to what. The first choice for a new circuit, or to add one to the open cell. ` +
      "It makes the cell (new_cell), places the parts tidily by the drafting rules, wires them, puts supply and ground symbols, names the nets, then checks it and tells you what it drew, every net as it is on the sheet, the electrical check and how it reads. " +
      "Nothing else has to be called before or after: no search, guide, layout_info, get_net or check. All is looked up before anything is drawn, so an error means nothing was made: mend the call.",
    input: z.object({
      new_cell: z.string().optional().describe("Make a cell of this name for it, as the person called it; without it the circuit goes in the open cell"),
      project: z.string().optional().describe("With new_cell: its project, as create_cell takes it"),
      parts: z.array(z.object({
        ref: z.string().regex(/^[A-Za-z]+\d+$/).describe("R1, D1, U1"),
        part: z.string().describe('A kind: resistor, capacitor, inductor, led, diode, zener, bjt-npn, bjt-pnp, mosfet-n, mosfet-p, opamp, switch, battery, connector, potentiometer, crystal, fuse; or an id from search_parts ("Timer:NE555P", or "my-parts:ESP32-CAM" from a library of the knowledge base)'),
        value: z.string().optional().describe('"330", "100n"; an LED: its colour (red, green, blue, yellow, orange, white)'),
        pins: z.number().int().min(1).max(40).optional().describe("A connector: how many"),
        role: z.string().optional().describe('What it does here, and why this value: "limits the LED\'s current". Always give it, unless the person wants no documentation: kept in the cell\'s knowledge. No numbers you can\'t source'),
      })).min(1).max(MOST),
      nets: z.array(z.object({
        name: z.string().min(1).max(60).describe('What it does: "+5V", "GND" (supplies, drawn with their symbols), "led_a", "vout"'),
        pins: z.array(z.string()).min(1).describe('"R1.1", "D1.A": pins by number or name. LED and diode: K, A. Transistor: B, C, E or G, D, S. Op-amp: +, -, OUT, V+, V-'),
        role: z.string().optional().describe("What it carries, if its name doesn't say it all; not for ground"),
      })).min(1).describe("Every connection, each pin in one net only"),
      from_outside: z.array(z.string()).optional().describe("Supplies in nets that nothing here makes (usually all of them, GND too): marked as powered from outside"),
      why: z.string().optional().describe("One sentence: what the circuit is for, kept with every change, and as a new cell's purpose"),
    }) as unknown as ToolDef["input"],
    run: (async (a: { new_cell?: string; project?: string; parts: { ref: string; part: string; value?: string; pins?: number; role?: string }[]; nets: (CircuitNet & { role?: string })[]; from_outside?: string[]; why?: string }, ctx: ToolContext) => {
      // All of it is looked up first.
      const found = new Map<string, Found>();
      for (const p of a.parts) {
        if (found.has(p.ref)) throw new Error(`${p.ref} is there twice`);
        found.set(p.ref, await find(ctx, p));
      }
      const nets: CircuitNet[] = [], taken = new Map<string, string>();
      for (const n of a.nets) {
        const name = n.name.trim(), pins = [...new Set(n.pins.map((p) => pinNumber(found, p)))];
        for (const p of pins) {
          if (taken.has(p) && taken.get(p) !== name) throw new Error(`${p} is in two nets, ${taken.get(p)} and ${name}: one net if they are joined, else one of them is wrong`);
          taken.set(p, name);
        }
        const same = nets.find((x) => x.name === name);
        if (same) same.pins.push(...pins.filter((p) => !same.pins.includes(p)));
        else nets.push({ name, pins });
      }
      for (const n of a.from_outside ?? []) if (!nets.some((x) => x.name === n)) throw new Error(`from_outside: no net ${n} in nets`);
      const before = a.new_cell ? undefined : await ctx.project();
      if (!a.new_cell && !before) throw new Error("No cell is open: give new_cell");
      const refs = new Set(Object.values(before?.sheets ?? {}).flatMap((d) => d.symbols.flatMap((s) => s.annotations.map((x) => x.reference))));
      for (const r of found.keys()) if (refs.has(r)) throw new Error(`${r} is in the open cell already: use other designators`);

      // An agent places parts only from the cell's own stack of libraries (D0206): a new cell gets the ones it is drawn from.
      const libraries = [...new Set([...found.values()].flatMap((f) => ("library" in f.place ? [f.place.library] : [])))];
      if (!a.new_cell) {
        const { stack } = await ctx.call("libraries.stack", {}), not = libraries.filter((l) => !stack.some((e) => e.library === l));
        if (not.length) throw new Error(`The open cell's library stack doesn't have ${not.join(", ")}, and agents place parts only from its libraries. Draw it in a new cell (new_cell), or ask the person to add ${not.length > 1 ? "them" : "it"} to the stack in the session map`);
      }

      const why = a.why ?? `drew ${a.new_cell ?? "a circuit"}`, said: string[] = [], problems: string[] = [];
      const run = async (name: string, args: Record<string, unknown>) => {
        const r = await runTool(name, args, ctx);
        if (r.isError) throw new Error(r.text.replace(/^Error: /, ""));
        return r.text;
      };
      const tried = async (what: string, f: () => Promise<unknown>): Promise<boolean> => {
        try {
          await f();
          return true;
        } catch (e) {
          problems.push(`${what}: ${(e as Error).message}`);
          return false;
        }
      };
      if (a.new_cell) said.push((await run("create_cell", { name: a.new_cell, ...(a.project ? { project: a.project } : {}) })).replace(" It's empty: place parts with place_part / place_array.", ""));
      if (a.new_cell) for (const l of libraries) await addToStack(ctx, l, why);
      const file = (await ctx.project())!.rootFile, had = before && contentBox(before.sheets[file]!);
      const units = [...found.values()].flatMap(unitsOf), start = await ctx.call("state.get", {});
      const unitPin = (p: string) => {
        const { ref, pin } = parsePin(p), u = units.find((x) => x.of === ref && x.symbol.pins.some((q) => q.number === pin));
        return `${u?.ref ?? ref}.${pin}`;
      };
      const spots = layCircuit(units, nets.map((n) => ({ name: n.name, pins: n.pins.map(unitPin) })), had ? { x: had.max.x + 25.4, y: had.min.y } : { x: 76.2, y: 63.5 });
      for (const s of spots) {
        const u = units.find((x) => x.ref === s.ref)!, f = found.get(u.of)!, args = { at: s.at, rotation: s.rotation, reference: u.of, ...(u.unit ? { unit: u.unit } : {}), ...(f.value ? { value: f.value } : {}), why };
        await tried(s.ref, () => run("part" in f.place ? "place_part" : "place_library_part", { ...f.place, ...args, ...(f.pins ? { pins: f.pins } : {}) }));
      }
      for (const n of nets) {
        if (isRail(n.name)) {
          // A supply no symbol is known for gets its name as a label on each pin.
          for (const pin of n.pins) await tried(`${n.name} on ${pin}`, () => run("add_power", { pin, symbol: n.name, why }).catch(() => run("add_label", { pin, name: n.name, why })));
          continue;
        }
        const project = (await ctx.project())!;
        const at = n.pins.flatMap((pin) => {
          const { ref, pin: no } = parsePin(pin), l = pinLocation(project, ref, no);
          return l ? [{ pin, at: l.at }] : [];
        });
        // A wire that would touch something else becomes a label at both ends.
        const labelled = new Set<string>();
        const label = async (pin: string) => {
          if (labelled.has(pin)) return;
          labelled.add(pin);
          await tried(`${n.name} on ${pin}`, () => run("add_label", { pin, name: n.name, why }));
        };
        for (const [from, to] of wiresOf(at)) if ((await runTool("connect", { from, to, why }, ctx)).isError) await label(from), await label(to);
        if (!labelled.size && at[0]) await label(at[0].pin);
      }
      for (const net of a.from_outside ?? []) await tried(net, () => run("mark_powered", { net, why }));

      // What is on the sheet now, not what was asked for.
      await ctx.reload?.();
      const now = (await ctx.project())!, drawn = computeNetlist(now).nets.filter((n) => n.nodes.some((x) => found.has(x.ref)));
      const alone = (n: (typeof drawn)[number]) => n.name.startsWith("unconnected-"), open = drawn.filter(alone).flatMap((n) => n.nodes.map((x) => `${x.ref}.${x.pin}`));
      const lines = drawn.filter((n) => !alone(n)).map((n) => `${n.name.replace(/^\//, "")}: ${n.nodes.map((x) => `${x.ref}.${x.pin}`).join(" ")}`);
      for (const n of nets) {
        const on = new Set(n.pins.map((p) => drawn.find((d) => d.nodes.some((x) => `${x.ref}.${x.pin}` === p))));
        if (on.size > 1 || on.has(undefined)) problems.push(`${n.name} isn't joined as asked (${n.pins.join(", ")})`);
      }
      // Joined with something it shouldn't be: worse than a wire that is missing.
      const spotOf = (ref: string, pin: string) => {
        const l = pinLocation(now, ref, pin);
        return l && `${ref} ${l.path} ${l.at.x},${l.at.y}`;
      };
      // Pins of one part drawn on one spot (the grounds of an ESP32) are one pin to whoever wires it.
      const askedAt = new Set(nets.flatMap((n) => n.pins).flatMap((p) => { const { ref, pin } = parsePin(p); return spotOf(ref, pin) ?? []; }));
      const askedOf = new Map(nets.flatMap((n) => n.pins.map((p) => [p, n.name] as const)));
      for (const d of drawn) {
        const names = [...new Set(d.nodes.flatMap((x) => (found.has(x.ref) && (askedOf.has(`${x.ref}.${x.pin}`) || !askedAt.has(spotOf(x.ref, x.pin) ?? "")) ? [askedOf.get(`${x.ref}.${x.pin}`) ?? `${x.ref}.${x.pin} (in no net)`] : [])))];
        if (names.length > 1) problems.push(`${names.join(" and ")} are joined on the sheet and must not be`);
      }
      // One pin on the whole sheet: a net that the cell had already goes on there.
      const ends = nets.filter((n) => n.pins.length === 1 && !isRail(n.name) && (drawn.find((d) => d.nodes.some((x) => `${x.ref}.${x.pin}` === n.pins[0]))?.nodes.length ?? 1) === 1).map((n) => n.name);
      const valueOf = (ref: string) => Object.values(now.sheets).flatMap((d) => d.symbols).find((s) => s.annotations.some((x) => x.reference === ref))?.fields["Value"];
      const unchosen = [...found.values()].filter((f) => f.unchosen).map((f) => `${f.ref} ${valueOf(f.ref) ?? "(no value)"}`);
      // Why it is so, while it is known (Qixi Q0592).
      const roles = [...a.parts.map((p) => ({ of: p.ref, is: p.role })), ...a.nets.map((n) => ({ of: n.name.trim(), is: n.role }))].flatMap((r) => (r.is?.trim() ? [{ of: r.of, is: r.is }] : []));
      const unkept = await keepRoles(ctx, roles, why);
      if (a.new_cell && a.why) await keepOverview(ctx, { purpose: a.why }, why).catch(() => undefined);
      const end = await ctx.call("state.get", {});
      if (start && end?.opening && end.designId === start.designId && end.opening === start.opening) drawnWhole(ctx, { cell: start.designId, opening: end.opening, first: start.seq + 1, last: end.seq, refs: [...found.keys()] });
      const check = await run("check_cell", { show: false }).catch((e: Error) => `The check didn't run: ${e.message}`);
      const reads = Number(/Readability (\d+) \/ 100/.exec(check)?.[1] ?? 100);
      return [
        ...said,
        `Drew ${[...found.values()].map((f) => `${f.ref}${f.value && !f.unchosen ? ` ${f.value}` : ""}${f.symbol.unitCount > 1 ? ` (all ${f.symbol.unitCount} units)` : ""}`).join(", ")}.`,
        ...(unchosen.length ? [`The library's default, nobody chose it: ${unchosen.join(", ")}. Say so to the person, and ask what it should be if it matters.`] : []),
        ...(waiting(now) > waiting(before) ? ["The person looks through an AI's changes by hand: what is drawn waits as proposals until they keep or drop it. Tell them."] : []),
        `Nets on the sheet: ${lines.join("; ")}.${open.length ? ` Joined to nothing: ${open.join(" ")}.` : ""}`,
        ...(problems.length ? [`NOT DONE: ${problems.join("; ")}.`] : []),
        ...(unkept ? [unkept.trim()] : []),
        check,
        ...(reads < 80 ? [await run("check_readability", {}).catch(() => "")] : []),
        ...(ends.length ? [`${ends.join(", ")}: one pin each, so the check calls ${ends.length === 1 ? "its label" : "their labels"} unconnected; that is right for an input or output that nothing is wired to yet.`] : []),
        "Checked by code: what is joined, KiCad's electrical rules, how the drawing reads. NOT checked: whether the values are right, whether the parts stand their current, voltage and heat, whether the circuit does what it is for (nothing was simulated). No person has looked at it.",
        problems.length ? "Mend what is not done, and don't call the circuit finished before." : "Tell the person in a sentence or two what it is, any error the check found, and what wasn't checked; nothing more has to be called, unless it says so below.",
      ].filter(Boolean).join("\n");
    }) as unknown as ToolDef["run"],
  },
  {
    name: "make_box",
    description:
      "Makes a solid block, cube or plate in 3D, in millimetres, in one call: optional round holes straight through it. In a new cell of its own, or with `cell` in one that is there (any cell can have a 3D view, one with a schematic too). It opens in the person's 3D window by itself; nothing has to be looked up or checked before or after. " +
      "For any other shape, a hollow box or a change to a part, find_tools niulang.",
    input: z.object({
      name: z.string().min(1).max(80).describe("What the person would call it"),
      width: z.number().positive().describe("mm, along x"),
      depth: z.number().positive().describe("mm, along y"),
      height: z.number().positive().describe("mm, up"),
      holes: z.array(z.object({ x: z.number(), y: z.number(), diameter: z.number().positive() })).max(200).optional().describe("Centres in mm from the middle of the block"),
      project: z.string().optional().describe("The project's folder it goes in; without it a project of its own"),
      cell: z.string().optional().describe("A cell that is there, by its id: the block goes into its 3D view as a body of its own. Without it a new cell is made"),
      why: z.string().optional(),
    }) as unknown as ToolDef["input"],
    run: (async (a: { cell?: string; name: string; width: number; depth: number; height: number; holes?: { x: number; y: number; diameter: number }[]; project?: string; why?: string }, ctx: ToolContext) => {
      for (const h of a.holes ?? []) {
        const r = h.diameter / 2;
        if (Math.abs(h.x) + r >= a.width / 2 || Math.abs(h.y) + r >= a.depth / 2) throw new Error(`The hole of ${h.diameter} mm at (${h.x}, ${h.y}) isn't wholly inside the block, which goes from ${-a.width / 2} to ${a.width / 2} and from ${-a.depth / 2} to ${a.depth / 2} mm: nothing was made. x and y are from the middle of the block. Mend it, or ask the person`);
      }
      const known = (await ctx.call("cells.list", {})).map((c) => c.id), projects = await ctx.call("projects.list", {}).catch(() => []);
      const there = new Set([...known, ...projects.flatMap((p) => p.items)].flatMap((x) => x.split("/")));
      // The knowledge base's cells by their whole id, or by their one folder: a project's name, or an example's, is no cell to put it in.
      // (A folder that is no cell is in `items` and not in `cells`: which id is whose isn't known there, so only the id will do.)
      const ids = new Set([...known.filter((id) => !id.includes("/")), ...projects.flatMap((p) => p.cells ?? p.items)]);
      const asked = a.cell?.trim(), byFolder = projects.filter((p) => p.cells?.length === p.items.length).flatMap((p) => p.items.flatMap((f, i) => {
        const at = bareCellPath(p.dirs?.[i] ?? `projects/${p.folder}/${f}`);
        return asked?.includes("/") && [at, at.replace(/^projects\//, "")].includes(bareCellPath(asked)) ? [p.cells![i]!] : [];
      }));
      const into = asked && (ids.has(asked) ? asked : byFolder.length === 1 ? byFolder[0] : undefined);
      if (asked && !into) throw new Error(`There is no cell "${a.cell}": nothing was made. Leave cell out to make a new one, or take an id from list_cells`);
      const base = a.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "part";
      // Two cells of one name in a project are nobody's friend (cell-there.ts), and asking again costs a request: the next free name, said.
      let cell = base, title = a.name;
      for (let n = 2; !into && there.has(cell); n++) (cell = `${base}-${n}`), (title = `${a.name} ${n}`);
      const args = {
        ...(into ? { cell: into, newBody: true, title: a.name } : { cell, cellTitle: title }), length: a.height, ...(a.project && !into ? { project: a.project } : {}), ...(a.why ? { reason: a.why } : {}),
        // Its middle at the origin.
        rectangle: { width: a.width, height: a.depth, at: [-a.width / 2, -a.depth / 2] as [number, number], ...(a.holes?.length ? { holes: a.holes.map((h) => ({ center: [h.x, h.y] as [number, number], diameter: h.diameter })) } : {}) },
      };
      const r = await ctx.call("addons.tool.run", { name: "niulang_pad", args });
      if (r.isError && /no tool named/.test(r.text)) throw new Error("3D parts are turned off in this Qixi (list_features shows it): tell the person");
      if (r.isError) throw new Error(r.text.replace(/^Error: /, ""));
      const waits = (await asksToKeep(ctx)) ? "\nThe person looks through an AI's changes by hand: the part waits as a proposal until they keep or drop it. Tell them." : "";
      return `${title === a.name ? "" : `There was a "${a.name}" already, untouched; this one is called "${title}": tell the person.\n`}${r.text}${waits}\nIts size and volume come from the solid itself. NOT checked: whether it fits, holds or can be made as wanted. Tell the person in a sentence; nothing more has to be called.`;
    }) as unknown as ToolDef["run"],
  },
];
