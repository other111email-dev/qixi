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
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { ARMS_FILE, armsFile, CODE_DIR, CODE_FILE, type CodeJson, codeVersionFor, type Engine, FIRMWARE_FIELD, type ExampleNewer, type HumanActor, type AgentActor, loadProject, PLACE_FILE, type Project, WIRING_FILE } from "@zhinu/core";
import { importKicadSchematic } from "@zhinu/kicad-io";
import { BREADBOARD_VIEW, cellFolderOf, cellNameOf, cellReadmeText, readCellReadme } from "@zhinu/kb";
import { type CellEntry, cellIdOfEntry, cellIndex, isCellInside } from "@zhinu/kb-host";
import { sourceHashOf } from "./code/programs.ts";
import { contentHash, drawn, exampleFiles, exampleVersion, sameFiles } from "./example-versions.ts";
import { itemDir, nameTaken, readProjectDir, scanWorkspace } from "./workspace.ts";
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
  program: { name: string; title: string; /** Under fixtures/firmware. */ source: string; /** Beside it; left out: it ships without a build, and is built on the person's computer. */ hex?: string; /** The part it runs on. */ ref: string; /** Left out: an Uno. */ target?: "pico" };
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
    // No build ships: it would hold parts of Arduino's Servo library (LGPL), which Qixi doesn't carry (D0532). A server's
    // install puts one it made itself into its own copy of fixtures/examples (Q0113).
    id: "knob-servo", title: "Knob servo", text: "Arduino Uno: a knob turns a servo's arm, a buzzer sounds. Schematic and program.",
    schematic: "knob_servo",
    program: { name: "knob-servo", title: "Knob servo", source: "knob-servo.ino", ref: "A1" },
  },
  {
    id: "knob-arm", title: "Knob arm", text: "Arduino Uno: a knob turns an arm with a weight, and the weight slows or stalls the servo. Schematic, program and assembly, with its parts as cells of their own.",
    schematic: "knob_arm",
    program: { name: "knob-arm", title: "Knob arm", source: "knob-arm.ino", ref: "A1" }, arm: true,
  },
  {
    id: "knob-motor", title: "Knob motor", text: "Arduino Uno: a knob sets the speed of a DC gear motor through a DRV8833, from a battery. Schematic and program.",
    schematic: "knob_motor",
    program: { name: "knob-motor", title: "Knob motor", source: "knob-motor.ino", hex: "knob-motor.hex", ref: "A1" },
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
  {
    id: "oled", title: "OLED", text: "Arduino Uno: a small OLED display on two wires (I2C) shows a frame, a diagonal and a moving square. Schematic and program.",
    schematic: "uno_oled",
    program: { name: "oled", title: "OLED", source: "oled.ino", hex: "oled.hex", ref: "A1" },
  },
  {
    // No hex: the firmware field is an Uno's in full SPICE.
    id: "pico-button", title: "Pico button", text: "Raspberry Pi Pico: an LED is on while you hold a button. Schematic and program.",
    schematic: "pico_button",
    program: { name: "pico-button", title: "Pico button", source: "pico-button.ino", ref: "A1", target: "pico" },
  },
];

/** Assemblies: `<id>/project` is copied to `projects/<id>`, which holds the cell `<id>.cell`. */
const ASSEMBLIES = [{ id: "toy-car", title: "Toy car in a yard", text: "Drive a car by hand up a ramp and into boxes, and look through its camera." }, { id: "pendulum", title: "Pendulum", text: "Swings by gravity alone: the simplest look at the physics." }, { id: "swing-arm", title: "Arm on a motor", text: "A motor lifts an arm and lays it down: an assembly that moves." }, { id: "box-with-pins", title: "Box with two pins", text: "How a box, its lid and two pins go together, step by step in 3D." }];

type Copy = { /** The cell's id. */ cell: string; version: number };
/** The version a cell's README says its example had; 0: added before that was noted. */
const noted = (meta: Record<string, unknown> | undefined) => Number(meta?.["exampleVersion"]) || 0; // front matter reads a number as text
const metaOf = (cell: string): Record<string, unknown> | undefined => {
  try {
    return readCellReadme(readFileSync(join(cell, "README.md"), "utf8"))?.meta;
  } catch {
    return undefined;
  }
};
/** Which copy of an example stands first by its name: the example's own, then `blink-2`, `blink-3`, then those with a name of their own. */
const place = (id: string, cell: string): number => (cell === id ? 1 : cell.startsWith(`${id}-`) && /^\d+$/.test(cell.slice(id.length + 1)) ? Number(cell.slice(id.length + 1)) : Infinity);
/**
 * The copy that everybody opens (Q0092), the same whoever asks and wherever its folder is: the newest version of the
 * example (Q0077), and of those the one that came first by its name.
 */
const theOne = <T extends { cell: string; version: number }>(id: string, copies: T[]): T | undefined =>
  copies.sort((a, b) => b.version - a.version || (place(id, a.cell) === place(id, b.cell) ? 0 : place(id, a.cell) - place(id, b.cell)) || (a.cell < b.cell ? -1 : 1))[0];
/** Every example's copies, by the example's id, from one look at the cells' READMEs: of `cells`, folder and id. */
function copiesIn(cells: Iterable<{ dir: string; id: string }>): Map<string, Copy[]> {
  const out = new Map<string, Copy[]>();
  for (const c of cells) {
    const meta = metaOf(c.dir), id = meta?.["example"];
    if (typeof id === "string") out.set(id, [...(out.get(id) ?? []), { cell: c.id, version: noted(meta) }]);
  }
  return out;
}
/** The copies among the projects' cells, with a schematic or without. */
const copiesInProjects = (kb: string, index = cellIndex(kb)) => copiesIn(index.filter((c) => c.top === "projects").map((c) => ({ dir: join(kb, c.dir), id: cellIdOfEntry(c, index) })));
/** The copies among the cells with a schematic of their own. */
const copiesDrawn = (kb: string, index?: CellEntry[]) => copiesIn(scanWorkspace(kb, index).filter((w) => w.own).map((w) => ({ dir: itemDir(w.dir), id: w.id })));
/** The ids of the cells that came from each example, whoever added them. */
export const exampleCells = (kb: string, index?: CellEntry[]): Map<string, string[]> => new Map([...copiesInProjects(kb, index)].map(([id, copies]) => [id, copies.map((c) => c.cell)]));
/** Where an assembly example was added, if it is still there. */
const assemblyAt = (kb: string, id: string, copies = copiesInProjects(kb)): { item: string; version: number } | undefined => {
  const c = theOne(id, copies.get(id) ?? []);
  return c && { item: c.cell, version: c.version };
};

const TEXT = /\.(json|jsonl|md)$/;
/** The example's name in a file: its cells', records' and bodies' ids all begin with it. */
const inWords = (id: string) => new RegExp(`(?<![A-Za-z0-9])${id}(?![A-Za-z0-9])`, "g");
/** Name the cells of a copied folder as a knowledge base does (Qixi Q0578). */
function endInCell(dir: string, names: readonly string[]): void {
  for (const n of names) if (existsSync(join(dir, n))) renameSync(join(dir, n), join(dir, cellFolderOf(n)));
}
/** A copied folder under another name, so that two copies share no id: file names, and the texts in them. */
function renameIn(dir: string, id: string, as: string): void {
  if (as === id) return;
  const re = inWords(id);
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const to = join(dir, e.name.replace(re, as));
    if (to !== join(dir, e.name)) renameSync(join(dir, e.name), to);
    if (e.isDirectory()) renameIn(to, id, as);
    else if (TEXT.test(e.name)) writeFileSync(to, readFileSync(to, "utf8").replace(re, as));
  }
}
/** The name for one beside those there: `knob-arm-2`. Its parts are called after it, so they are free with it. */
function beside(kb: string, id: string, parts: string[]): { as: string; n: number } {
  for (let n = 2; ; n++) {
    const as = `${id}-${n}`;
    try {
      free(kb, as, parts.map((p) => p.replace(inWords(id), as)));
      return { as, n };
    } catch { /* taken */ }
  }
}

function addAssembly({ kb, actor }: AddHost & { kb: string }, id: string, another: boolean): { designId: string; made: boolean; item: string } {
  const have = assemblyAt(kb, id);
  if (have && !(another && have.version < (exampleVersion(id) ?? 1))) return { designId: "", made: false, item: have.item };
  const { as, n } = have ? beside(kb, id, []) : { as: id, n: 1 };
  const to = join(kb, "projects", as);
  if (!have) free(kb, id, []);
  const readme = join(exampleFile(id, "project"), id, "README.md"), about = readFileSync(exampleFile(id, "README.md"), "utf8");
  const meta = (existsSync(readme) ? readCellReadme(readFileSync(readme, "utf8"))?.meta : undefined) ?? { id, kind: "cell" as const, schemaVersion: 3, title: id };
  // Whole or not at all: half a copy would stand in the way of the next try.
  try {
    cpSync(exampleFile(id, "project"), to, { recursive: true });
    renameIn(to, id, as);
    if (n > 1) writeFileSync(join(to, "README.md"), readFileSync(join(to, "README.md"), "utf8").replace(/^title: (.*)$/m, `title: $1 ${n}`));
    endInCell(to, readdirSync(to, { withFileTypes: true }).filter((e) => e.isDirectory() && isCellInside(join(to, e.name))).map((e) => e.name));
    writeFileSync(join(to, cellFolderOf(as), "README.md"), cellReadmeText({ ...meta, id: as, ...(n > 1 ? { title: `${meta.title ?? id} ${n}` } : {}), example: id, exampleVersion: exampleVersion(id), ...addedBy(actor) }, about));
  } catch (e) {
    rmSync(to, { recursive: true, force: true });
    throw e;
  }
  return { designId: "", made: true, item: as };
}

/** Kept with the copy: whose it is. */
const addedBy = (a: HumanActor | AgentActor): { exampleBy?: string } => ((p) => (p ? { exampleBy: p } : {}))(a.kind === "human" ? a.id : a.onBehalfOf);

const exampleFile = (id: string, ...rel: string[]) => join(FIXTURES, "examples", id, ...rel);
/** Whether its program comes built here. */
const comesBuilt = (x: Example) => !!x.program.hex || existsSync(exampleFile(x.id, "built"));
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

/** The cell an example was added as (its README says which example), if it is still there; where there are several, the one everybody opens (`theOne`). */
const cellOf = (kb: string, id: string, copies = copiesDrawn(kb)): Copy | undefined => theOne(id, copies.get(id) ?? []);

/** What an example's own folder leaves out: its schematic and its source. */
function outside(x: Example): Record<string, string> {
  const sheets = readdirSync(schematicDir(x)).filter((f) => f.endsWith(".kicad_sch"));
  return Object.fromEntries([...sheets.map((f) => [f, readFileSync(join(schematicDir(x), f), "utf8")] as const), [x.program.source, readFileSync(join(FIXTURES, "firmware", x.program.source), "utf8")] as const]);
}
/** What each example is now, for versions.json and the test that holds it to this. */
export const exampleContents = (): Record<string, string> => Object.fromEntries([...EXAMPLES.map((x) => [x.id, contentHash(exampleFile(x.id), outside(x))] as const), ...ASSEMBLIES.map((x) => [x.id, contentHash(exampleFile(x.id), {})] as const)]);

const importExample = (x: Example) => importKicadSchematic(`${x.schematic}.kicad_sch`, (f) => Promise.resolve(readFileSync(join(schematicDir(x), basename(f)), "utf8")));

/** Is a copy without a number as the example is today? What the person can have of it is compared; a thing that can't be read counts as different. */
async function asToday(id: string, cell: string): Promise<boolean> {
  const read = (...rel: string[]) => (existsSync(join(cell, ...rel)) ? readFileSync(join(cell, ...rel), "utf8") : undefined);
  const about = new Map([["README.md", readFileSync(exampleFile(id, "README.md"), "utf8")]]);
  const x = EXAMPLES.find((e) => e.id === id);
  try {
    if (!sameFiles(about, (p) => read(p))) return false;
    if (!x) {
      const own = [...exampleFiles(exampleFile(id, "project", id))].filter(([p]) => p !== "README.md");
      return sameFiles(new Map(own), (p) => read(p));
    }
    if (!sameFiles(new Map([[x.program.source, readFileSync(join(FIXTURES, "firmware", x.program.source), "utf8").replace(/\r\n/g, "\n")]]), (p) => read("views", CODE_DIR, x.program.name, p))) return false;
    for (const f of [WIRING_FILE, PLACE_FILE]) if (existsSync(exampleFile(id, f)) && !sameFiles(new Map([[f, exampleFiles(exampleFile(id)).get(f)!]]), (p) => read("views", BREADBOARD_VIEW, p))) return false;
    if (x.arm && !(sameFiles(exampleFiles(exampleFile(id, "views/assembly")), (p) => read("views/assembly", p)) && sameFiles(exampleFiles(exampleFile(id, "parts")), (p) => read("..", p.replace(/^[^/]+/, cellFolderOf))))) return false;
    const files = readProjectDir(join(cell, "views", "schematic"), { remember: false });
    return !!files && drawn(loadProject(files).project) === drawn(await importExample(x));
  } catch {
    return false;
  }
}

/** What there is to say on a cell that came from an example (batch 49 item 4): Qixi has a newer one, or, for a copy added before copies had a number, only that the two differ. */
export async function exampleNews(kb: string, cell: string): Promise<ExampleNewer | undefined> {
  const meta = metaOf(cell), id = meta?.["example"], now = typeof id === "string" ? exampleVersion(id) : undefined, x = [...EXAMPLES, ...ASSEMBLIES].find((e) => e.id === id);
  if (!meta || !x || !now) return undefined;
  const mine = noted(meta);
  if (mine >= now || (!mine && (await asToday(x.id, cell)))) return undefined;
  const have = "schematic" in x ? cellOf(kb, x.id) : assemblyAt(kb, x.id);
  return {
    id: x.id, key: String(meta["id"]), version: now, title: x.title,
    text: mine ? `Qixi's example ${x.title} was updated after this one was added.` : `This ${x.title} is different from Qixi's example: it was changed here, or the example was updated.`,
    ...(have && have.version >= now ? { have: true as const } : {}),
  };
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

/** The examples this copy of Qixi carries; `cell`: already added, as this cell, whoever added it. `withAssemblies`: also those only Niulang opens. `index`: the cells, when the caller has just read them. */
export function listExamples(kb: string | undefined, withAssemblies = false, index = kb ? cellIndex(kb) : []): { id: string; title: string; text: string; from: string; cell?: string; kind?: "assembly" }[] {
  if (!kb) return [];
  // The knowledge base is read once for all of them, not once per example (batch 52).
  const drawn = copiesDrawn(kb, index), inProjects = withAssemblies ? copiesInProjects(kb, index) : undefined;
  const assemblies = withAssemblies ? ASSEMBLIES.filter((x) => existsSync(exampleFile(x.id, "project"))).map((x) => ({ ...x, kind: "assembly" as const, from: `examples/${x.id}`, ...((a) => (a ? { cell: a.item } : {}))(assemblyAt(kb, x.id, inProjects)) })) : [];
  return EXAMPLES.filter((x) => existsSync(join(schematicDir(x), `${x.schematic}.kicad_sch`))).map((x) => {
    const cell = cellOf(kb, x.id, drawn)?.cell;
    return { id: x.id, title: x.title, text: comesBuilt(x) ? x.text : `${x.text} Needs the Arduino tools and the Servo library.`, from: `fixture/${x.schematic}`, ...(cell ? { cell } : {}) };
  }).concat(assemblies);
}

const partUuid = (p: Project, ref: string) => {
  for (const d of Object.values(p.sheets)) for (const s of d.symbols) if (s.annotations[0]?.reference === ref) return s.uuid;
  return undefined;
};

export interface AddHost {
  kb: string | undefined;
  actor: HumanActor | AgentActor;
  /** Make a cell from a schematic (session.ts createDesign, not opened), with `group` in a new folder of its own name; its id and views/schematic folder. */
  make(name: string, project: Project, ref: string, build: (e: Engine) => void, group: boolean): Promise<{ designId: string; dir: string }>;
  /** Tell every window of cells made beside it (their folders, relative to the knowledge base). */
  told(cells: string[]): void;
}

/** Refuses when the project's folder, or the id of a cell of the example, is somebody else's: its assembly finds its parts by their ids. */
function free(kb: string, id: string, parts: string[]): void {
  if (existsSync(join(kb, "projects", id))) throw new Error(`there is already a project folder "${id}" without this example's cell in it: rename or delete it first`);
  const index = cellIndex(kb);
  for (const name of [id, ...parts]) {
    const c = index.find((x) => x.id === name || x.folder === name);
    if (c || (name === id && nameTaken(kb, name))) throw new Error(`there is already a cell "${name}"${c ? ` (${c.dir})` : ""}, a name this example needs: rename or delete it first`);
  }
}

/** Being added now, by knowledge base and example. */
const adding = new Map<string, Promise<{ designId: string; made: boolean; item?: string }>>();

/** Add an example whole; one that is there already is given back as it is, never written over. `another`: when that one is older than Qixi's, today's is added beside it, under a name of its own. One addition of an example at a time: a double click, or two people, make one cell. */
export async function addExample(id: string, host: AddHost, another = false): Promise<{ designId: string; made: boolean; item?: string }> {
  const key = `${host.kb}\n${id}`;
  for (let now; (now = adding.get(key)); ) {
    const r = await now.catch(() => undefined);
    if (r?.made) return { ...r, made: false }; // two people at the same moment have the one that was made
  }
  const one = addNow(id, host, another);
  adding.set(key, one);
  try {
    return await one;
  } finally {
    adding.delete(key);
  }
}

/** What its README says where it was built by this server (Q0113). */
const UNBUILT = /^\*\*It comes without a build\.\*\*.*$/m;
const BUILT_HERE = "**It comes built:** this server made the build itself, with Arduino's compiler and Servo library, which aren't part of Qixi.";

async function addNow(id: string, host: AddHost, another: boolean): Promise<{ designId: string; made: boolean; item?: string }> {
  if (host.kb && ASSEMBLIES.some((x) => x.id === id)) {
    const r = addAssembly({ ...host, kb: host.kb }, id, another);
    if (r.made) host.told([`projects/${r.item}/${cellFolderOf(r.item)}`]);
    return r;
  }
  const x = get(id);
  if (!host.kb) throw new Error("This server doesn't keep a knowledge base, so it can't add an example");
  const have = cellOf(host.kb, id);
  if (have && !(another && have.version < (exampleVersion(id) ?? 1))) return { designId: have.cell, made: false };
  const project = await importExample(x);
  const part = partUuid(project, x.program.ref);
  if (!part) throw new Error(`The example's schematic has no ${x.program.ref}`);
  // Everything that can fail to be read is read before the cell is made.
  const source = readFileSync(join(FIXTURES, "firmware", x.program.source), "utf8");
  const shipsHex = x.program.hex, hex = shipsHex && readFileSync(join(FIXTURES, "firmware", shipsHex), "utf8");
  const itsText = readFileSync(exampleFile(id, "README.md"), "utf8"), about = comesBuilt(x) ? itsText.replace(UNBUILT, BUILT_HERE) : itsText;
  const program = existsSync(exampleFile(id, "program.json")) ? (JSON.parse(readFileSync(exampleFile(id, "program.json"), "utf8")) as Pick<CodeJson, "summary" | "build">) : {};
  // Its `built`, the built files' hashes, is for the test only.
  const extra: Pick<CodeJson, "summary" | "build"> = { ...(program.summary ? { summary: program.summary } : {}), ...(program.build ? { build: program.build } : {}) };

  // The assembly names its cell and its folder, so this one is only added under its own name.
  const arm = x.arm && (JSON.parse(readFileSync(exampleFile(id, "arm.json"), "utf8")) as { servo: string; joint: string; zero: number; way: 1 | -1 }), servo = arm && partUuid(project, arm.servo);
  if (arm && !servo) throw new Error(`The example's schematic has no ${arm.servo}`);
  const parts = arm ? readdirSync(exampleFile(id, "parts")).sort() : [];
  const { as, n } = have ? beside(host.kb, id, parts) : { as: id, n: 1 }, named = (s: string) => s.replace(inWords(id), as), title = n > 1 ? `${x.title} ${n}` : x.title;
  if (arm && !have) free(host.kb, id, parts);

  // A full SPICE run runs what the live run runs: the example's own build when it ships one.
  const ownHex = extra.build?.hex && exampleFile(id, "built", basename(extra.build.hex));
  const shippedHex = ownHex && existsSync(ownHex) ? readFileSync(ownHex, "utf8") : hex;
  const hexName = shippedHex === undefined ? undefined : (shipsHex ?? `${x.program.name}.hex`);

  try {
    const { designId, dir } = await host.make(title, project, `Qixi's example ${id}`, (e) => {
      if (hexName) e.dispatch(host.actor, { type: "symbol.setField", args: { uuid: part, name: FIRMWARE_FIELD, value: hexName } }, { why: `${x.program.ref} runs the example's program` });
    }, !!arm);
    const cell = itemDir(dir), views = dirname(dir);

    const program = join(views, CODE_DIR, x.program.name);
    mkdirSync(program, { recursive: true });
    writeFileSync(join(program, x.program.source), source);
    const target = x.program.target ?? "uno", code: CodeJson = { schemaVersion: codeVersionFor(target), title: x.program.title, target, part, main: x.program.source, ...extra };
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
      for (const p of parts) {
        cpSync(exampleFile(id, "parts", p), join(dirname(cell), cellFolderOf(named(p))), { recursive: true });
        renameIn(join(dirname(cell), cellFolderOf(named(p))), id, as);
      }
      cpSync(exampleFile(id, "views/assembly"), join(views, "assembly"), { recursive: true });
      renameIn(join(views, "assembly"), id, as);
      if (existsSync(join(views, BREADBOARD_VIEW))) renameIn(join(views, BREADBOARD_VIEW), id, as);
      const file = armsFile([{ servo: servo!, ref: arm.servo, assembly: as, joint: named(arm.joint), zero: arm.zero, way: arm.way, by: host.actor, at: new Date().toISOString() }]);
      writeFileSync(join(views, CODE_DIR, ARMS_FILE), `${JSON.stringify(file, null, 2)}\n`);
    }

    const readme = join(cell, "README.md");
    const meta = (existsSync(readme) ? readCellReadme(readFileSync(readme, "utf8"))?.meta : undefined) ?? { id: cellNameOf(cell), kind: "cell" as const, schemaVersion: 3, title };
    writeFileSync(readme, cellReadmeText({ ...meta, example: id, exampleVersion: exampleVersion(id), ...addedBy(host.actor) }, about));
    if (parts.length) host.told([id, ...parts].map((p) => `projects/${as}/${cellFolderOf(named(p))}`));
    return { designId, made: true };
  } catch (e) {
    // All of it or nothing: the project's folder wasn't there before (free).
    if (arm) rmSync(join(host.kb, "projects", as), { recursive: true, force: true });
    throw e;
  }
}
