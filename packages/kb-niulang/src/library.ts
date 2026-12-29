/**
 * Placing a library cell into an assembly (Niulang D0131, Zhinü D0377): a standard hardware cell's inputs →
 * the `qixi.fasteners` recipe (portable, @zhinu/core) → a part built by Niulang's OCCT engine as an ordinary
 * feature tree (pads and pockets of circles and hexagons), its references named as the recipe says
 * ("head underside", "shank axis", "tip"), and an instance of it in the assembly, beside the others.
 *
 * The same cell and inputs give the same part: its item id is the recipe's (`iso4762-m3x10`), built once in the
 * project and reused, like a generator's cache (D0369). The part pins where it came from in
 * `views/3d/library.json` (library, cell, revision, inputs, generator, version, inputs' hash), as Zhinü's
 * bindings pin a cell (D0368). Mates then work as on any part: `ref:<id>` of its axis and planes.
 */
import type { AssemblyAnswer, BodyAnswer, FeatureDraft, LibraryPin, LibraryPlaceAnswer, LibraryPlaceParams, Methods } from "@niulang/core";
import { z } from "zod";
import type { NiulangTool } from "./tools.ts";
import { alsoText, type BuiltinGenerator, cellPoint, fileThereWords, hardwareModel, MACHINE_PART_GENERATOR_ID, matesText, MemoryGeneratorCache, type Profile, runGenerator, type SolidRecipe, STANDARD_HARDWARE_LIBRARY, standardHardwareLibrary } from "@zhinu/core";

export interface LibraryContext {
  hasItem(id: string): Promise<boolean>;
  /** The named refs of an item, name → id. */
  refsOf(item: string): Promise<Record<string, string>>;
  featureAdd(p: Methods["feature.add"]["params"]): Promise<BodyAnswer>;
  refRename(p: Methods["ref.rename"]["params"]): Promise<unknown>;
  assemblyAdd(p: Methods["assembly.add"]["params"]): Promise<AssemblyAnswer>;
  assemblyCreate(p: Methods["assembly.create"]["params"]): Promise<AssemblyAnswer>;
  writePin(item: string, pin: LibraryPin, by: string): Promise<void>;
  /** Name an axis no face of the part has (Niulang 0244). */
  nameAxis(item: string, name: string, origin: [number, number, number], dir: [number, number, number], by: string): Promise<void>;
}

/**
 * A profile as sketch elements, centred on the origin or on its `at`: a circle, a hexagon (flats parallel to x),
 * or a rectangle (four lines `<id>1` … `<id>4`, Niulang D0230); an outline's pieces are `<id>-<piece>` (Niulang 0244).
 */
export function elements(p: Profile): Record<string, unknown>[] {
  const [cx, cy] = p.at ?? [0, 0];
  const r6 = (v: number) => +v.toFixed(6);
  if ("circle" in p) return [{ id: p.id, type: "circle", center: [cx, cy], radius: p.circle / 2 }];
  if ("path" in p) {
    const pt = ([x, y]: readonly [number, number]) => [r6(x), r6(y)];
    let from = p.path.from;
    return p.path.segs.map((s) => {
      const e = { id: `${p.id}-${s.id}`, from: pt(from), to: pt(s.to) };
      from = s.to;
      return "poles" in s ? { ...e, type: "spline", poles: s.poles.map(pt) } : "center" in s ? { ...e, type: "arc", center: pt(s.center), ccw: s.ccw } : { ...e, type: "line" };
    });
  }
  let pts: [number, number][];
  if ("rect" in p) {
    const [w, h] = p.rect;
    pts = [[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2]];
  } else {
    const R = p.hex / Math.sqrt(3);
    pts = Array.from({ length: 6 }, (_, i) => [cx + R * Math.cos((Math.PI / 3) * i), cy + R * Math.sin((Math.PI / 3) * i)] as [number, number]);
  }
  pts = pts.map(([x, y]) => [r6(x), r6(y)]);
  return pts.map((a, i) => ({ id: `${p.id}${i + 1}`, type: "line", from: a, to: pts[(i + 1) % pts.length] }));
}

/** One recipe step as a Niulang feature: the sketch on the plane z = at (normal +z), extruded along ±z; or a circle swept along a helix. */
export function stepFeature(s: SolidRecipe["steps"][number]): FeatureDraft {
  if (s.op === "sweep") {
    // The wire's section stands in the plane through the z axis and the helix's start: x outward, y up.
    const h = s.helix!, a = (h.start * Math.PI) / 180, r9 = (v: number) => +v.toFixed(9);
    const out: [number, number, number] = [r9(Math.cos(a)), r9(Math.sin(a)), 0];
    const profile = { title: `${s.title} sketch`, plane: { origin: [0, 0, s.at], normal: [out[1], -out[0], 0], xDir: out }, elements: s.profiles.flatMap((p) => elements({ ...p, at: [h.radius, 0] })) } as never;
    return { feature: "sweep", title: s.title, profile, helix: { pitch: h.pitch, height: s.length, radius: h.radius, leftHanded: h.leftHanded, axis: { origin: [0, 0, s.at], dir: [0, 0, 1] }, xDir: out } };
  }
  const sketch = { title: `${s.title} sketch`, plane: { origin: [0, 0, s.at], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: s.profiles.flatMap(elements) } as never;
  // A pad goes along the normal unless reversed; a pocket cuts against it (FreeCAD's Pocket::getProfileNormal).
  return s.op === "pad"
    ? { feature: "pad", title: s.title, sketch, length: s.length, ...(s.dir === -1 ? { reversed: true } : {}) }
    : { feature: "pocket", title: s.title, sketch, length: s.length, ...(s.dir === 1 ? { reversed: true } : {}) };
}


export async function libraryPlace(ctx: LibraryContext, p: LibraryPlaceParams): Promise<LibraryPlaceAnswer> {
  const library = p.library ?? STANDARD_HARDWARE_LIBRARY;
  if (library !== STANDARD_HARDWARE_LIBRARY) throw new Error(`Only the standard hardware library can be placed in Niulang so far (not ${library})`);
  const lib = standardHardwareLibrary();
  const cell = lib.cells[p.cell] ?? Object.values(lib.cells).find((c) => c.name.toLowerCase() === p.cell.toLowerCase() || c.description.toLowerCase().includes(p.cell.toLowerCase()));
  if (!cell) throw new Error(`No cell ${p.cell} in ${lib.title} (it has ${Object.keys(lib.cells).join(", ")})`);
  const point = cellPoint(cell, p.inputs ?? {});
  if (!point.check.ok) throw new Error(`${cell.name} can't be made with these inputs: ${point.check.problems.join("; ")}`);
  const hw = hardwareModel(cell, point.inputs);
  if (!hw) throw new Error(`${cell.name} has no built-in 3D generator`);
  const G = hw.generator as BuiltinGenerator<unknown, SolidRecipe>;
  const gen = runGenerator(G, hw.inputs, G.id === MACHINE_PART_GENERATOR_ID ? { cache: new MemoryGeneratorCache(1) } : {}); // a gear is made in a few ms and is tens of kB: not kept
  const recipe = gen.output;
  // v2 (Niulang D0135): the grade (material, class, finish) is in the part's name and pinned with it.
  const pin: LibraryPin = { library, cell: cell.name, revision: cell.revision, inputs: point.inputs, generator: gen.provenance.generator, version: gen.provenance.version, inputsHash: gen.provenance.inputs, ...(recipe.grade ? { grade: recipe.grade } : {}), ...(recipe.wheel ? { wheel: recipe.wheel } : {}) };

  let built = false;
  if (!(await ctx.hasItem(recipe.id))) {
    for (const [i, s] of recipe.steps.entries())
      await ctx.featureAdd({ item: recipe.id, ...(i === 0 ? { itemTitle: recipe.title, named: true } : {}), ...(p.project ? { project: p.project } : {}), feature: stepFeature(s), reason: `${recipe.title} from ${lib.title} (${G.id} v${G.version})`, by: p.by });
    // The recipe's names on the refs the features made ("Head start face" → "head underside"; Niulang D0032 names them
    // "<feature> start face", "<feature> end face", "<feature> side <element>").
    const auto = await ctx.refsOf(recipe.id);
    for (const r of recipe.refs) {
      if (r.face === "z-axis") {
        await ctx.nameAxis(recipe.id, r.name, [0, 0, recipe.zMax], [0, 0, 1], p.by); // its end is the top, as a cylinder's
        continue;
      }
      const t = recipe.steps[r.step]!.title;
      const id = auto[r.face === "start" ? `${t} start face` : r.face === "end" ? `${t} end face` : `${t} side ${r.face.side}`];
      if (id) await ctx.refRename({ ref: id, name: r.name, by: p.by });
    }
    await ctx.writePin(recipe.id, pin, p.by);
    built = true;
  }
  const refs = await ctx.refsOf(recipe.id);
  let assembly: AssemblyAnswer | undefined;
  if (p.assembly) assembly = await ctx.assemblyAdd({ assembly: p.assembly, item: recipe.id, by: p.by });
  else if (p.assemblyTitle) assembly = await ctx.assemblyCreate({ title: p.assemblyTitle, parts: [{ item: recipe.id }], ...(p.project ? { project: p.project } : {}), by: p.by });
  const instance = assembly?.assembly.instances.filter((x) => x.item === recipe.id).at(-1)?.id;
  const names = recipe.refs.map((r) => r.name).filter((n) => refs[n]);
  const text = `${recipe.title}: ${built ? "built" : "already in the project, reused"} (${recipe.id})${assembly ? `, placed in ${assembly.assembly.id} as ${instance}` : ""}. Refs: ${names.map((n) => `${n} = ref:${refs[n]}`).join(", ")}. ${recipe.connector ? `${matesText(recipe.connector)} Mate a housing on its header: coincident mating face on mating floor, concentric pin 1 axis and last pin axis (flipped: the housing's axes run down, the header's up).` : recipe.about ? `${recipe.about}${recipe.wheel ? ` Mate its ${recipe.wheel.kind === "rack" ? "back face" : "axis"} where it goes, then ${recipe.wheel.kind === "pulley" ? "belt it to another pulley's axis" : recipe.wheel.kind === "rack" ? "a gear's axis to its back face (rack)" : "gear it to another gear's axis, or rack it to a rack's back face"}: the numbers and how the teeth meet come from the teeth.` : ""}` : `Threads cosmetic (${recipe.threads.map((t) => `M${t.d} × ${t.length} mm`).join(", ") || "none"}).`}`;
  return { item: recipe.id, title: recipe.title, built, refs, ...(assembly ? { assembly } : {}), ...(instance ? { instance } : {}), pin, text };
}

// ── The agent's tools (Niulang D0131): "put an M3 × 10 screw through the plates' corner holes" ──

const ASM_IN = z.string().describe("The assembly: its cell id or title. niulang_cells lists them.");

/** The standard hardware's families with their inputs, in words (matching cells first when `text` is given). */
export function libraryFindText(text?: string): string {
  const lib = standardHardwareLibrary();
  const words = (text ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const cells = Object.values(lib.cells).filter((c) => words.every((w) => `${c.name} ${c.description} ${c.keywords.join(" ")}`.toLowerCase().includes(w)));
  if (!cells.length) return `Nothing in ${lib.title} matches "${text}". It has: ${Object.values(lib.cells).map((c) => `${c.name} (${c.description})`).join("; ")}.`;
  return [`${lib.title} (library ${lib.name}):`, ...cells.map((c) => {
    const col = (k: string) => [...new Set((c.table?.rows ?? []).map((r) => r.values[k]).filter((x): x is string => !!x))];
    // A connector cell (Niulang D0230): pins per row for each row count, and what it mates with.
    if (c.parameters["pins"]) {
      const per = col("rows").map((r) => { const ps = (c.table?.rows ?? []).filter((x) => x.values["rows"] === r).map((x) => Number(x.values["pins"])); return `${r} row${r === "1" ? "" : "s"}: ${Math.min(...ps)}–${Math.max(...ps)} pins per row`; });
      return `- ${c.name}: ${c.description}. Inputs: pins, rows (${per.join("; ")}).`;
    }
    // A machine part (Niulang 0244): every input is a number or a choice of its own.
    if (c.views.model3d?.generator?.id === MACHINE_PART_GENERATOR_ID) {
      const one = ([k, d]: [string, (typeof c.parameters)[string]]) => `${k} ${d.choices ? d.choices.join(" / ") : `${d.min ?? ""}${d.max ? `–${d.max}` : d.min ? " or more" : ""}`} (${d.description}; default ${d.default})`;
      return `- ${c.name}: ${c.description}. Inputs: ${Object.entries(c.parameters).map(one).join("; ")}.${c.constraints.length ? ` Rules: ${c.constraints.map((x) => x.message ?? x.expr).join("; ")}.` : ""}`;
    }
    const sizes = col("size");
    const lengths = (s: string) => (c.table?.rows ?? []).filter((r) => r.values["size"] === s && r.values["length"]).map((r) => r.values["length"]);
    const lens = c.parameters["length"] ? `; length (mm) per size: ${sizes.map((s) => `${s} ${lengths(s).join("/")}`).join(", ")}` : "";
    // Material, strength class and finish (Niulang D0135): their choices and the rules between them.
    const grade = ["material", "class", "finish"].filter((k) => c.parameters[k]).map((k) => `${c.parameters[k]!.description ?? k} ${c.parameters[k]!.choices!.join(" / ")} (default ${c.parameters[k]!.default})`).join("; ");
    return `- ${c.name}: ${c.description}. Inputs: size ${sizes.join(", ")}${lens}${grade ? `; ${grade}; ${c.constraints.map((x) => x.message ?? x.expr).join("; ")}` : ""}.`;
  })].join("\n");
}

export const LIBRARY_TOOLS: NiulangTool[] = [
  {
    name: "niulang_library_find",
    method: "library.find",
    description: "The libraries' 3D parts: the standard hardware (ISO screws, nuts, washers, hex standoffs; connector housings and headers: JST PH / XH, 2.54 mm Dupont and pin headers, Molex KK 254 / Micro-Fit 3.0, cable side and board side, each saying what it mates with; machine parts: spur gears, gear racks, timing pulleys, compression springs; frame bars: SquareTube, RectangularTube, RoundTube, AngleBar, TSlotProfile, whose sizes the frame feature takes too) with their inputs (size, standard lengths), and the knowledge base's own parts saved as cells (niulang_library_add) with theirs. Then niulang_library_place.",
    input: { text: z.string().optional().describe("Words to match, e.g. 'screw', 'nut', 'standoff', 'gear', 'spring', 'bracket'") },
    run: async ({ text }, call) => (await call("library.find", { ...(text ? { text: String(text) } : {}) })).text,
  },
  {
    name: "niulang_library_place",
    method: "library.place",
    description: "Place a library part into an assembly: standard hardware (e.g. cell ISO4762, inputs {size: 'M3', length: '10', material: 'stainless A2', class: 'A2-70'}; a connector, e.g. cell JST-PH-Housing inputs {pins: '2'} for a PHR-2 and JST-PH-Header for its B2B-PH-K-S, Molex-MicroFit3-Housing {pins: '2', rows: '2'}; a gear, cell SpurGear {module: '1', teeth: '20', width: '10', bore: '5'}, GearRack, TimingPulley, CompressionSpring; a bar of a frame profile, cell SquareTube {size: '40x40x2.6', length: '500'}) or one of the knowledge base's own cells (niulang_library_find lists them; its inputs are its exposed parameters, e.g. {length: '30'}; built from the cell's feature tree and pinned to its revision). Into an assembly, beside its parts; or into a new assembly (assemblyTitle). The part is built once per cell and inputs and reused; its refs are named (screw: 'head underside', 'shank axis', 'tip'; nut: 'bearing face', 'thread axis'; washer, gear, pulley: 'bottom face', 'top face', 'axis'; rack: 'back face'; spring: 'axis', ground ends 'bottom face', 'top face'). Two generated gears (or a gear and a rack, or two pulleys) mated with gear / rack / belt take their ratio from their teeth and mesh; the answer says how far apart the axes go. A width, bore, height or backlash is the person's to give: say which you chose. Then mate it: concentric shank axis on a hole's side ref, coincident head underside on the plate's top face (niulang_mate_add).",
    input: {
      cell: z.string().describe("The cell: ISO4762, ISO7380, ISO4032, ISO7089, Standoff-MF, a connector (JST-PH-Housing / JST-PH-Header, JST-XH-…, Dupont-2.54-…, Molex-KK254-…, Molex-MicroFit3-…; niulang_library_find 'connector' lists them), SpurGear, GearRack, TimingPulley, CompressionSpring, or a knowledge base cell's name"),
      library: z.string().optional().describe("The library, for a knowledge base cell when the name is in more than one (default: found by name)"),
      inputs: z.record(z.string(), z.string()).describe("Its inputs: a connector's pins (per row) and rows; a fastener's size (M2–M6), for screws and standoffs length in mm, and material / class / finish (e.g. material 'stainless A2', class 'A2-70'; steel 'steel' with class '8.8' / '10.9' / '12.9'); a machine part's as niulang_library_find 'machine part' gives them; left out, the family's default (A2-70 for screws, nuts, washers; brass for standoffs)"),
      assembly: ASM_IN.optional(),
      assemblyTitle: z.string().optional().describe("Or a new assembly's title"),
      project: z.string().optional(),
    },
    run: async ({ cell, library, inputs, assembly, assemblyTitle, project }, call) =>
      (await call("library.place", { cell: String(cell), ...(library ? { library: String(library) } : {}), inputs: Object.fromEntries(Object.entries((inputs ?? {}) as Record<string, unknown>).map(([k, v]) => [k, String(v)])), ...(assembly ? { assembly: String(assembly) } : {}), ...(assemblyTitle ? { assemblyTitle: String(assemblyTitle) } : {}), ...(project ? { project: String(project) } : {}) })).text,
  },
  {
    name: "niulang_library_add",
    method: "library.add",
    description: "Save a part as a library cell (Niulang D0216, D0347), so it can be placed again with other values: its feature tree is the function, the parameters you name are the inputs. E.g. \"make this bracket a library part with length 20 / 30 / 40\": inputs [{name: 'length', choices: ['20','30','40']}]. Inputs must be parameters of the part that its features or sketches use (niulang_params shows them; if the length is a plain number in a feature, first add the parameter and write the feature's value as its name with niulang_feature_edit). A range: {name, min, max}; a table: type 'table' on each column and rows [{size:'M3', length:'4'}, …]. A part with no inputs can be a cell as it is (a bought part's STEP from niulang_import_step). Kept in the knowledge base's libraries/<library>/ (default my-parts, 'My parts'), which Zhinü's and Niulang's Library views list. Saving the same cell again after the part's tree changed makes its next revision; the answer says which parts would change (they stay on their revision). A library cell modelled in its own folder: its 3D is saved as its model, except when the maker's STEP is there (add_model_file): then the maker's is the model and Niulang writes no second copy, unless you say what is wrong with it (makerStepBad).",
    input: {
      item: z.string().describe("The part (cell id or title from niulang_cells)"),
      inputs: z.array(z.object({
        name: z.string().describe("A parameter of the part"),
        type: z.enum(["free", "range", "choice", "table"]).optional(),
        choices: z.array(z.string()).optional().describe("Allowed values in the parameter's unit (mm), e.g. ['20','30','40']"),
        min: z.string().optional(),
        max: z.string().optional(),
        default: z.string().optional(),
        description: z.string().optional(),
      })).optional().describe("The exposed inputs; none: the part as it is"),
      rows: z.array(z.record(z.string(), z.string())).optional().describe("Table rows for inputs of type table"),
      cell: z.string().optional().describe("The cell's name (default the part's title)"),
      library: z.string().optional().describe("Library folder name (default my-parts)"),
      description: z.string().optional(),
      note: z.string().optional().describe("Why (the revision's note)"),
      makerStepBad: z.string().optional().describe("A library cell with the maker's STEP (brought in with add_model_file): what is wrong with it (inch units, rotated, broken solids, …). Only then does Niulang write a STEP of its own; otherwise the maker's is the cell's 3D model and nothing is copied"),
    },
    run: async ({ item, inputs, rows, cell, library, description, note, makerStepBad }, call) =>
      (await call("library.add", { item: String(item), ...(inputs ? { inputs: inputs as never } : {}), ...(rows ? { rows: rows as never } : {}), ...(cell ? { cell: String(cell) } : {}), ...(library ? { library: String(library) } : {}), ...(description ? { description: String(description) } : {}), ...(note ? { note: String(note) } : {}), ...(makerStepBad ? { makerStepBad: String(makerStepBad) } : {}) })).text,
  },
  {
    name: "niulang_library_uses",
    method: "library.uses",
    description: "Where a knowledge base cell is placed: each part made from it, the revision it is pinned to and its inputs, which would change with the newest revision, and whether the source part changed since (save it again with niulang_library_add for the next revision).",
    input: { cell: z.string(), library: z.string().optional() },
    run: async ({ cell, library }, call) => (await call("library.uses", { cell: String(cell), ...(library ? { library: String(library) } : {}) })).text,
  },
  {
    name: "niulang_import_step",
    method: "step.import",
    description: "Import a STEP file (.step / .stp), or a mesh (.stl, .obj, .3mf), as a new part, the same import the person has. A STEP: a bought part's model becomes a cell (a body as the file is; a direct edit starts a feature tree on it), which niulang_library_add can then save as a library cell. A mesh (a scan, a download, a print file) is a file that never changes: its flat areas and round holes are found and fitted, so they can be named, sketched on, mated, measured, clash-checked and designed against with a new body; a closed one can also be cut into and added to (niulang_feature_add: pad, pocket, hole, or a boolean join / subtract with another body), the result a mesh (mass and STL / 3MF export work; STEP export, drawings, fillets and direct edits need an exact shape). An STL or OBJ doesn't say its unit: leave unit out to get its size both ways, then ask the person or judge from the size and say so. path: a file on this computer, absolute, or relative to the knowledge base (an attached file: the path it was saved to).",
    input: {
      path: z.string().describe("The STEP, STL, OBJ or 3MF file"),
      unit: z.enum(["mm", "inch"]).optional().describe("What an STL's or OBJ's numbers are in (needed for those, not for the others)"),
      title: z.string().optional().describe("The part's title (default the file name)"),
      project: z.string().optional().describe("The project it goes in (default a project of its own)"),
      another: z.boolean().optional().describe("The person asked for a part of their own though this file is here already; give it a title of its own"),
    },
    run: async ({ path, title, project, unit, another }, call) => {
      const r = await call("step.import", { file: "", path: String(path), ...(unit ? { unit: unit as "mm" | "inch" } : {}), ...(title ? { title: String(title) } : {}), ...(project ? { project: String(project) } : {}), ...(another ? { another: true } : {}) });
      if (r.there) return `${fileThereWords(r.there)} (part ${r.item}). If the person wants another one of their own, call this again with another: true and a title that is free.`;
      return `Imported ${r.title} as part ${r.item} (body ${r.body}, ${r.step}).${r.mesh ? ` ${r.mesh.text}` : ""}${alsoText(r)}`;
    },
  },
];
