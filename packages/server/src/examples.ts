/**
 * Examples (batch 45 X, Q0062): cells that come with Qixi and are added whole to the knowledge base, so a person has the
 * schematic, the program with its source and build, and the wiring in their own folder. Test designs (designs.ts) are
 * Qixi's own and are read from the source checkout instead.
 *
 * The schematic and the source are the ones the tests use (fixtures/kicad, fixtures/firmware); what only the example
 * has is in fixtures/examples/<id>/. An assembly example (Niulang 0258) is a whole project folder there, project/, made
 * by its build.ts; it is offered in Zhinü too, and opens in Niulang. A schematic one's folder has: README.md (the cell's text), and, when there, program.json (its summary and
 * build record), parts/ (cells that come with it, into the same project: what an assembly is made of), built/ (the program's build/; git ignores folders of that name) and wiring.json.
 */
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { ARMS_FILE, CODE_DIR, CODE_FILE, type CodeJson, type Engine, FIRMWARE_FIELD, type HumanActor, type AgentActor, PLACE_FILE, type Project, type ServoArms, WIRING_FILE } from "@zhinu/core";
import { importKicadSchematic } from "@zhinu/kicad-io";
import { BREADBOARD_VIEW, cellReadmeText, readCellReadme } from "@zhinu/kb";
import { cellIndex } from "@zhinu/kb-host";
import { sourceHashOf } from "./code/programs.ts";
import { itemDir, nameTaken, scanWorkspace } from "./workspace.ts";
import { writeHex } from "./sim/firmware.ts";
import { simViewDir } from "./sim/view.ts";

const FIXTURES = join(import.meta.dirname, "../../../fixtures");

interface Example {
  id: string;
  title: string;
  /** One line under the title. */
  text: string;
  /** Under fixtures/kicad. */
  schematic: string;
  program: { name: string; title: string; /** Under fixtures/firmware. */ source: string; /** Beside it; left out: it ships without a build, and is built on the person's computer. */ hex?: string; /** The part it runs on. */ ref: string };
  /** Its cell holds an assembly too (`<id>/views/assembly`) of the cells in `<id>/parts`, and a servo turns one of its joints (`<id>/arm.json`, Q0066). */
  arm?: true;
}

const EXAMPLES: Example[] = [
  {
    id: "blink", title: "Blink", text: "Arduino Uno: a light goes on and off. Schematic and program, with steps to follow: a good first one.",
    schematic: "blink",
    program: { name: "blink", title: "Blink", source: "blink.ino", hex: "blink.hex", ref: "A1" },
  },
  {
    id: "knob-dimmer", title: "Knob dimmer", text: "Arduino Uno: a knob dims an LED. Schematic and program.",
    schematic: "knob_dimmer",
    program: { name: "knob-dimmer", title: "Knob dimmer", source: "knob-dimmer.ino", hex: "knob-dimmer.hex", ref: "A1" },
  },
  {
    // No build ships: it would hold parts of Arduino's Servo library (LGPL), which Qixi doesn't carry (D0532).
    id: "knob-servo", title: "Knob servo", text: "Arduino Uno: a knob turns a servo's arm, a buzzer sounds. Schematic and program; needs the Arduino tools and the Servo library.",
    schematic: "knob_servo",
    program: { name: "knob-servo", title: "Knob servo", source: "knob-servo.ino", ref: "A1" },
  },
  {
    id: "knob-arm", title: "Knob arm", text: "Arduino Uno: a knob turns an arm with a weight, and the weight slows or stalls the servo. Schematic, program and assembly, with its parts as cells of their own; needs the Arduino tools and the Servo library.",
    schematic: "knob_arm",
    program: { name: "knob-arm", title: "Knob arm", source: "knob-arm.ino", ref: "A1" }, arm: true,
  },
  {
    id: "thermometer", title: "Thermometer", text: "Arduino Uno: a TMP36 measures a temperature you set while it runs. Schematic and program.",
    schematic: "uno_tmp36",
    program: { name: "thermometer", title: "Thermometer", source: "tmp36.ino", hex: "tmp36.hex", ref: "A1" },
  },
  {
    id: "distance-meter", title: "Distance meter", text: "Arduino Uno: an HC-SR04 measures a distance you set while it runs. Schematic and program.",
    schematic: "uno_hcsr04",
    program: { name: "distance-meter", title: "Distance meter", source: "hc-sr04.ino", hex: "hc-sr04.hex", ref: "A1" },
  },
  {
    id: "room-climate", title: "Room climate", text: "Arduino Uno: a DHT22 measures temperature and humidity. Schematic and program.",
    schematic: "uno_dht22",
    program: { name: "room-climate", title: "Room climate", source: "dht22.ino", hex: "dht22.hex", ref: "A1" },
  },
  {
    id: "display", title: "Display", text: "Arduino Uno: a 16x2 character display shows a greeting and counts the seconds, with a knob for its contrast. Schematic and program.",
    schematic: "uno_lcd",
    program: { name: "display", title: "Display", source: "lcd.ino", hex: "lcd.hex", ref: "A1" },
  },
];

/** Assemblies: `<id>/project` is copied to `projects/<id>`, which holds the cell `<id>`. */
const ASSEMBLIES = [{ id: "pendulum", title: "Pendulum", text: "Swings by gravity alone: the simplest look at the physics." }, { id: "swing-arm", title: "Arm on a motor", text: "A motor lifts an arm and lays it down: an assembly that moves." }, { id: "box-with-pins", title: "Box with two pins", text: "How a box, its lid and two pins go together, step by step in 3D." }];

/** Where an assembly example was added, if it is still there under its own name. */
function assemblyAt(kb: string, id: string): { item: string } | undefined {
  try {
    if (readCellReadme(readFileSync(join(kb, "projects", id, id, "README.md"), "utf8"))?.meta["example"] === id) return { item: id };
  } catch { /* not there */ }
  return undefined;
}

function addAssembly(kb: string, id: string): { designId: string; made: boolean; item: string } {
  if (assemblyAt(kb, id)) return { designId: "", made: false, item: id };
  const to = join(kb, "projects", id);
  free(kb, id, []);
  const readme = join(exampleFile(id, "project"), id, "README.md"), about = readFileSync(exampleFile(id, "README.md"), "utf8");
  const meta = (existsSync(readme) ? readCellReadme(readFileSync(readme, "utf8"))?.meta : undefined) ?? { id, kind: "cell" as const, schemaVersion: 3, title: id };
  // Whole or not at all: half a copy would stand in the way of the next try.
  try {
    cpSync(exampleFile(id, "project"), to, { recursive: true });
    writeFileSync(join(to, id, "README.md"), cellReadmeText({ ...meta, example: id }, about));
  } catch (e) {
    rmSync(to, { recursive: true, force: true });
    throw e;
  }
  return { designId: "", made: true, item: id };
}

const exampleFile = (id: string, ...rel: string[]) => join(FIXTURES, "examples", id, ...rel);
const schematicDir = (x: Example) => join(FIXTURES, "kicad", x.schematic);

/** An example's kept breadboard, or where it stands in the assembly, where it has one, into the cell's breadboard view (Niulang 0257). */
export function putWiring(file: string, views: string, as = WIRING_FILE): void {
  if (!existsSync(file)) return;
  mkdirSync(join(views, BREADBOARD_VIEW), { recursive: true });
  copyFileSync(file, join(views, BREADBOARD_VIEW, as));
}

function get(id: string): Example {
  const x = EXAMPLES.find((e) => e.id === id);
  if (!x) throw new Error(`No example "${String(id).slice(0, 60)}". There is: ${EXAMPLES.map((e) => e.id).join(", ")}`);
  return x;
}

/** The cell an example was added as (its README says which example), if it is still there. */
function cellOf(kb: string, id: string): string | undefined {
  for (const w of scanWorkspace(kb)) {
    if (!w.own) continue;
    try {
      if (readCellReadme(readFileSync(join(itemDir(w.dir), "README.md"), "utf8"))?.meta["example"] === id) return w.id;
    } catch {
      /* no README: not an example */
    }
  }
  return undefined;
}

/** The example a cell came from, by its schematic's folder, if it did. */
export function exampleOf(designDir: string): string | undefined {
  try {
    const id = readCellReadme(readFileSync(join(itemDir(designDir), "README.md"), "utf8"))?.meta["example"];
    return typeof id === "string" ? id : undefined;
  } catch {
    return undefined;
  }
}

/** The hash of the source an example comes with, as a program's own is counted (`CodeProgram.sourceHash`). */
export function shippedHash(id: string): string | undefined {
  const x = EXAMPLES.find((e) => e.id === id);
  return x && sourceHashOf({ [x.program.source]: readFileSync(join(FIXTURES, "firmware", x.program.source), "utf8") });
}

/** The examples this copy of Qixi carries; `cell`: already added, as this cell. `withAssemblies`: also those only Niulang opens. */
export function listExamples(kb: string | undefined, withAssemblies = false): { id: string; title: string; text: string; from: string; cell?: string; kind?: "assembly" }[] {
  if (!kb) return [];
  const assemblies = withAssemblies ? ASSEMBLIES.filter((x) => existsSync(exampleFile(x.id, "project"))).map((x) => ({ ...x, kind: "assembly" as const, from: `examples/${x.id}`, ...(assemblyAt(kb, x.id) ? { cell: x.id } : {}) })) : [];
  return EXAMPLES.filter((x) => existsSync(join(schematicDir(x), `${x.schematic}.kicad_sch`))).map((x) => {
    const cell = cellOf(kb, x.id);
    return { id: x.id, title: x.title, text: x.text, from: `fixture/${x.schematic}`, ...(cell ? { cell } : {}) };
  }).concat(assemblies);
}

const partUuid = (p: Project, ref: string) => {
  for (const d of Object.values(p.sheets)) for (const s of d.symbols) if (s.annotations[0]?.reference === ref) return s.uuid;
  return undefined;
};

export interface AddHost {
  kb: string | undefined;
  actor: HumanActor | AgentActor;
  /** Make a cell from a schematic (session.ts createDesign, not opened); its id and views/schematic folder. */
  make(name: string, project: Project, ref: string, build: (e: Engine) => void): Promise<{ designId: string; dir: string }>;
  /** Tell every window of cells made beside it (their folders, relative to the knowledge base). */
  told(cells: string[]): void;
}

/** Refuses when the project's folder, or the id of a cell of the example, is somebody else's: its assembly finds its parts by their ids. */
function free(kb: string, id: string, parts: string[]): void {
  if (existsSync(join(kb, "projects", id))) throw new Error(`there is already a project folder "${id}" without this example's cell in it: rename or delete it first`);
  for (const name of [id, ...parts]) {
    const c = cellIndex(kb).find((x) => x.id === name || x.folder === name);
    if (c || (name === id && nameTaken(kb, name))) throw new Error(`there is already a cell "${name}"${c ? ` (${c.dir})` : ""}, a name this example needs: rename or delete it first`);
  }
}

/** Being added now, by knowledge base and example. */
const adding = new Map<string, Promise<{ designId: string; made: boolean; item?: string }>>();

/** Add an example whole; one that is there already is given back as it is, never written over. One addition of an example at a time: a double click, or two people, make one cell. */
export async function addExample(id: string, host: AddHost): Promise<{ designId: string; made: boolean; item?: string }> {
  const key = `${host.kb}\n${id}`;
  for (let now; (now = adding.get(key)); ) {
    const made = await now.catch(() => undefined);
    if (made) return { ...made, made: false };
  }
  const one = addNow(id, host);
  adding.set(key, one);
  try {
    return await one;
  } finally {
    adding.delete(key);
  }
}

async function addNow(id: string, host: AddHost): Promise<{ designId: string; made: boolean; item?: string }> {
  if (host.kb && ASSEMBLIES.some((x) => x.id === id)) {
    const r = addAssembly(host.kb, id);
    if (r.made) host.told([`projects/${id}/${id}`]);
    return r;
  }
  const x = get(id);
  if (!host.kb) throw new Error("This server doesn't keep a knowledge base, so it can't add an example");
  const have = cellOf(host.kb, id);
  if (have) return { designId: have, made: false };
  const root = `${x.schematic}.kicad_sch`;
  const project = await importKicadSchematic(root, (f) => Promise.resolve(readFileSync(join(schematicDir(x), basename(f)), "utf8")));
  const part = partUuid(project, x.program.ref);
  if (!part) throw new Error(`The example's schematic has no ${x.program.ref}`);
  // Everything that can fail to be read is read before the cell is made.
  const source = readFileSync(join(FIXTURES, "firmware", x.program.source), "utf8");
  const hexName = x.program.hex, hex = hexName && readFileSync(join(FIXTURES, "firmware", hexName), "utf8");
  const about = readFileSync(exampleFile(id, "README.md"), "utf8");
  const extra = existsSync(exampleFile(id, "program.json")) ? (JSON.parse(readFileSync(exampleFile(id, "program.json"), "utf8")) as Pick<CodeJson, "summary" | "build">) : {};

  // The assembly names its cell and its folder, so this one is only added under its own name.
  const arm = x.arm && (JSON.parse(readFileSync(exampleFile(id, "arm.json"), "utf8")) as { servo: string; joint: string; zero: number; way: 1 | -1 }), servo = arm && partUuid(project, arm.servo);
  if (arm && !servo) throw new Error(`The example's schematic has no ${arm.servo}`);
  const parts = arm ? readdirSync(exampleFile(id, "parts")).sort() : [];
  if (arm) free(host.kb, id, parts);

  // A full SPICE run runs what the live run runs: the example's own build when it ships one.
  const ownHex = extra.build?.hex && exampleFile(id, "built", basename(extra.build.hex));
  const shippedHex = ownHex && existsSync(ownHex) ? readFileSync(ownHex, "utf8") : hex;

  try {
    const { designId, dir } = await host.make(x.title, project, `Qixi's example ${id}`, (e) => {
      if (hexName) e.dispatch(host.actor, { type: "symbol.setField", args: { uuid: part, name: FIRMWARE_FIELD, value: hexName } }, { why: `${x.program.ref} runs the example's program` });
    });
    const cell = itemDir(dir), views = dirname(dir);

    const program = join(views, CODE_DIR, x.program.name);
    mkdirSync(program, { recursive: true });
    writeFileSync(join(program, x.program.source), source);
    const code: CodeJson = { schemaVersion: 2, title: x.program.title, target: "uno", part, main: x.program.source, ...extra };
    writeFileSync(join(program, CODE_FILE), `${JSON.stringify(code, null, 2)}\n`);
    const built = exampleFile(id, "built");
    if (extra.build && existsSync(built)) {
      mkdirSync(join(program, "build"), { recursive: true });
      for (const f of readdirSync(built)) copyFileSync(join(built, f), join(program, "build", f));
    }
    if (hexName) writeHex(simViewDir(dir), hexName, shippedHex!);
    putWiring(exampleFile(id, WIRING_FILE), views);
    putWiring(exampleFile(id, PLACE_FILE), views, PLACE_FILE);

    if (arm) {
      for (const p of parts) cpSync(exampleFile(id, "parts", p), join(dirname(cell), p), { recursive: true });
      cpSync(exampleFile(id, "views/assembly"), join(views, "assembly"), { recursive: true });
      const file: ServoArms = { schemaVersion: 1, arms: [{ servo: servo!, ref: arm.servo, assembly: id, joint: arm.joint, zero: arm.zero, way: arm.way, by: host.actor, at: new Date().toISOString() }] };
      writeFileSync(join(views, CODE_DIR, ARMS_FILE), `${JSON.stringify(file, null, 2)}\n`);
    }

    const readme = join(cell, "README.md");
    const meta = (existsSync(readme) ? readCellReadme(readFileSync(readme, "utf8"))?.meta : undefined) ?? { id: basename(cell), kind: "cell" as const, schemaVersion: 3, title: x.title };
    writeFileSync(readme, cellReadmeText({ ...meta, example: id }, about));
    if (parts.length) host.told([id, ...parts].map((p) => `projects/${id}/${p}`));
    return { designId, made: true };
  } catch (e) {
    // All of it or nothing: the project's folder wasn't there before (free).
    if (arm) rmSync(join(host.kb, "projects", id), { recursive: true, force: true });
    throw e;
  }
}
