/**
 * Testbench cells (Qixi Q0045, batch 38 b10; supersedes Q0023 point 5 and Zhinü D0514 point 4). Testbench cells are
 * never placeable parts (Q0023, batch 33 m1, b17). Ben, 2026-12-11: "a bit concerned then a testbench could come up as
 * a selectable part you can place in the library window", and on how to filter: "by metadata". Ben, 2026-12-15: "i'd
 * name the folder explicitly \"testbenches\" … other library parts would be able to (and must be able to, otherwise no
 * point in being in library) to be placed and used, except for stuff in this testbenches folder which is reserved for
 * testbenches"; "i'm leaning just one testbenches folder under library, not one for each library, since again a
 * testbench could test many things".
 *
 * - **One reserved folder**, `libraries/testbenches/` for the whole knowledge base (not a library of parts: its README
 *   isn't a `zhinu-library` one, so no picker lists it). A project may hold benches anywhere among its cells.
 * - **What a bench tests** (README front matter): `tests:` a list of cell ids (in `testbenches/`: library parts only),
 *   and / or `fits:` what may fill its slot (`{ kind, pins, family }`, or words like "2-pin resistor"). The old single
 *   `testbench_for: <cell id>` (Q0016) still reads, as a one-entry `tests:`.
 * - **The slot**: `slot:` the designator(s) of the part on its schematic that is swapped per run (one part, or several
 *   of the same part, e.g. `[L1, L2]`). A run records what filled it.
 * - **The one test**, `isTestbench`: in `libraries/testbenches/`, or marked by that metadata. Every picker, search and
 *   placing path calls it (the Library view's list and search, Add a part…, the part chooser, `find_library_part`,
 *   `place_library_part`, `bind_part`, system blocks); a cell's name is never trusted.
 *
 * Portable (D0019): reads a cell's metadata as given, no files.
 */

/** The README front matter key of Q0016 (one cell id); read as a one-entry `tests:`. */
export const TESTBENCH_FOR = "testbench_for";
/** README front matter: the cell ids a bench tests (Q0045). */
export const TESTBENCH_TESTS = "tests";
/** README front matter: what may fill a bench's slot (Q0045). */
export const TESTBENCH_FITS = "fits";
/** README front matter: the designator(s) of the part in the slot (Q0045). */
export const TESTBENCH_SLOT = "slot";
/** README front matter: folders a cell had before a move (kept as aliases: an old path still finds it, Q0045). */
export const FORMER_PATHS = "formerPaths";

/** kbSchemaVersion 21 (Q0045): library benches in `libraries/testbenches/`. */
export const TESTBENCHES_KB_VERSION = 21;

/** The reserved folder's name, and its place in the knowledge base. */
export const TESTBENCHES_DIR = "testbenches";
export const TESTBENCHES_PATH = `libraries/${TESTBENCHES_DIR}`;
/** Folder names under `libraries/` that can't be a library of parts. */
export const RESERVED_LIBRARY_NAMES: ReadonlySet<string> = new Set([TESTBENCHES_DIR]);
/** The front matter of `libraries/testbenches/README.md` (a reserved folder, not a library). */
export const TESTBENCHES_README_KIND = "testbenches";

type Meta = Record<string, unknown> | null | undefined;

/** What may fill a bench's slot (Q0045): a part's kind, its pin count, its family. All given must match. */
export interface TestbenchFits {
  /** A word a part's kind is known by ("resistor", "R", "ldr"): matched against its keywords, `implements` cell and symbol name. */
  kind?: string;
  /** Pins of the part's symbol. */
  pins?: number;
  /** The part's `family` (its README), when the bench is for one family only. */
  family?: string;
  /** The words as written ("2-pin resistor"), when given as words. */
  text?: string;
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const metaOf = (cell: Meta): Record<string, unknown> | undefined => {
  if (!cell || typeof cell !== "object") return undefined;
  return cell as Record<string, unknown>;
};
/** Front matter, a library cell, or `{ meta }`: the record holding the bench's fields. */
function fieldsOf(cell: Meta): Record<string, unknown> | undefined {
  const c = metaOf(cell);
  if (!c) return undefined;
  const has = (o: Record<string, unknown>) => [TESTBENCH_FOR, "testbenchFor", TESTBENCH_TESTS, TESTBENCH_FITS, TESTBENCH_SLOT].some((k) => o[k] !== undefined);
  if (has(c)) return c;
  const meta = c.meta;
  if (meta && typeof meta === "object" && meta !== cell && has(meta as Record<string, unknown>)) return meta as Record<string, unknown>;
  return c;
}

/** The cell ids a bench tests: `tests:` then the old `testbench_for` (deduplicated, in order). */
export function testbenchTests(cell: Meta): string[] {
  const c = fieldsOf(cell);
  if (!c) return [];
  const out: string[] = [];
  const t = c[TESTBENCH_TESTS];
  if (Array.isArray(t)) for (const x of t) {
    const s = str(x);
    if (s) out.push(s);
  } else if (str(t)) out.push(str(t)!);
  for (const v of [c[TESTBENCH_FOR], c.testbenchFor]) if (str(v)) out.push(str(v)!);
  return [...new Set(out)];
}

/** "2-pin resistor" → { pins: 2, kind: "resistor" }; "3 pin NPN family BC54x" → kind npn, family BC54x. */
export function parseFits(words: string): TestbenchFits {
  const text = words.trim();
  const out: TestbenchFits = { text };
  let rest = text;
  const fam = /\bfamily\s*[:=]?\s*(\S+)/i.exec(rest);
  if (fam) {
    out.family = fam[1]!;
    rest = rest.replace(fam[0], " ");
  }
  const pins = /\b(\d+)\s*-?\s*pins?\b/i.exec(rest);
  if (pins) {
    out.pins = Number(pins[1]);
    rest = rest.replace(pins[0], " ");
  }
  const kind = rest.replace(/[^\p{L}\p{N}_.+-]+/gu, " ").trim().toLowerCase();
  if (kind) out.kind = kind;
  return out;
}

/** A bench's `fits:` (an object or words), undefined when it has none. */
export function testbenchFits(cell: Meta): TestbenchFits | undefined {
  const c = fieldsOf(cell);
  const f = c?.[TESTBENCH_FITS];
  if (typeof f === "string") return f.trim() ? parseFits(f) : undefined;
  if (!f || typeof f !== "object" || Array.isArray(f)) return undefined;
  const o = f as Record<string, unknown>;
  const out: TestbenchFits = {};
  if (str(o.kind)) out.kind = str(o.kind)!.toLowerCase();
  if (typeof o.pins === "number" && Number.isInteger(o.pins) && o.pins > 0) out.pins = o.pins;
  else if (typeof o.pins === "string" && /^\d+$/.test(o.pins.trim())) out.pins = Number(o.pins.trim());
  if (str(o.family)) out.family = str(o.family)!;
  if (str(o.text)) out.text = str(o.text)!;
  return out.kind || out.pins || out.family ? out : undefined;
}

/** The designators in a bench's slot (`slot: R1` or `slot: [L1, L2]`), [] when it names none. */
export function testbenchSlot(cell: Meta): string[] {
  const c = fieldsOf(cell);
  const s = c?.[TESTBENCH_SLOT];
  const list = Array.isArray(s) ? s : typeof s === "string" ? s.split(/[\s,]+/) : [];
  return [...new Set(list.map((x) => str(x)).filter((x): x is string => !!x && /^[A-Za-z_#][\w.#-]{0,31}$/.test(x)))];
}

/**
 * A cell's `formerPaths` (Q0045): only cell folders (`projects/<p>/<cell>` or `libraries/<lib>/<cell>`, no `.` / `..`
 * parts), so a crafted README can't make an alias as broad as `projects` or `libraries/parts`, which would catch old
 * paths of other cells (fixT review).
 */
export function formerPathsOf(cell: Meta): string[] {
  const c = metaOf(cell);
  const v = c?.[FORMER_PATHS] ?? (c?.meta && typeof c.meta === "object" ? (c.meta as Record<string, unknown>)[FORMER_PATHS] : undefined);
  if (!Array.isArray(v)) return [];
  const ok = (s: string) => (/^(projects|libraries)\/[^/\\\0]+\/[^/\\\0]+$/.test(s) || /^projects\/[^\\\0]*[^/\\\0]\.cell$/.test(s)) && !s.split("/").some((x) => x === "." || x === ".." || !x.trim());
  return [...new Set(v.filter((x): x is string => typeof x === "string").map((x) => x.trim().replace(/\/+$/, "")).filter(ok))];
}

/** The first cell id a bench tests (Q0016's single `testbench_for`; kept for callers that show one). */
export function testbenchFor(cell: Meta): string | undefined {
  return testbenchTests(cell)[0];
}

/** Whether a knowledge-base-relative cell folder is in the reserved `libraries/testbenches/`. */
export const inTestbenchesFolder = (path: string | undefined): boolean => !!path && path.replace(/\\/g, "/").replace(/^\/+/, "").startsWith(`${TESTBENCHES_PATH}/`);

/** Whether a cell's metadata marks it as a testbench (`tests`, `fits` or `testbench_for`), wherever it lives. */
export const hasTestbenchMeta = (cell: Meta): boolean => testbenchTests(cell).length > 0 || testbenchFits(cell) !== undefined;

/**
 * Whether a cell is a testbench (so never offered or accepted as a part to place): in `libraries/testbenches/`
 * (`path`, knowledge-base-relative, when known), or marked by its metadata.
 */
export const isTestbench = (cell: Meta, path?: string): boolean => inTestbenchesFolder(path) || hasTestbenchMeta(cell);

/** What a candidate for a bench's slot is known by (from its README and symbol). */
export interface SlotCandidate {
  id: string;
  /** `projects/…` or `libraries/…`. */
  path?: string;
  keywords?: string[];
  /** The generic cell it implements ("R"), its symbol's name ("R_Photo"), its title: more words its kind is known by. */
  words?: string[];
  pins?: number;
  family?: string;
}

/** Whether a candidate matches `fits:` (every given field), with the reason when it doesn't. */
export function fitsMatch(fits: TestbenchFits, c: SlotCandidate): { ok: boolean; why: string } {
  if (fits.pins !== undefined) {
    if (c.pins === undefined) return { ok: false, why: `its pin count isn't known (the bench needs ${fits.pins})` };
    if (c.pins !== fits.pins) return { ok: false, why: `it has ${c.pins} pins, the bench's slot ${fits.pins}` };
  }
  if (fits.family !== undefined && (c.family ?? "").toLowerCase() !== fits.family.toLowerCase()) return { ok: false, why: `its family is ${c.family ?? "not given"}, the bench's ${fits.family}` };
  if (fits.kind !== undefined) {
    const words = [...(c.keywords ?? []), ...(c.words ?? [])].map((w) => w.toLowerCase().trim()).filter(Boolean);
    const k = fits.kind.toLowerCase();
    // Every word of the kind must be one of the part's words, or inside one ("resistor" in "light dependent resistor").
    const ok = k.split(/\s+/).every((kw) => words.some((w) => w === kw || w.split(/[^\p{L}\p{N}]+/u).includes(kw)));
    if (!ok) return { ok: false, why: `it isn't known as a ${fits.kind} (its keywords: ${words.join(", ") || "none"})` };
  }
  return { ok: true, why: "" };
}

/**
 * Whether a bench may test a cell, and how: named in its `tests:` ("tests"), or matching its `fits:` ("fits");
 * undefined when neither. A library bench names only library parts in `tests:` (checked by `kb check`), but its
 * `fits:` may match a project cell (Ben: "a library testbench used for a project … should work").
 */
export function benchTakes(bench: Meta, c: SlotCandidate): "tests" | "fits" | undefined {
  if (testbenchTests(bench).includes(c.id)) return "tests";
  const f = testbenchFits(bench);
  if (f && fitsMatch(f, c).ok) return "fits";
  return undefined;
}

/** A bench folder's name from what it tests (no `-tb-`): the part's kind word (its first keyword) and the test. */
export function benchFolderName(part: { keywords?: unknown; name?: unknown; folder?: string }, test: string): string {
  const slug = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9.]+/g, "-").replace(/^[-.]+|-+$/g, "").slice(0, 80);
  const kw = Array.isArray(part.keywords) ? part.keywords.map((k) => (typeof k === "string" ? slug(k) : "")).find((k) => k && k.length <= 24) : undefined;
  const kind = kw || slug(typeof part.name === "string" ? part.name : part.folder ?? "part") || "part";
  const t = slug(test);
  return t ? `${kind}-${t}` : `${kind}-bench`;
}

/** Problems `zhinu kb check` reports as errors (Q0045), for one cell: undefined when fine. */
export function testbenchPlaceProblem(path: string, meta: Meta, isLibraryPart: (id: string) => boolean): { code: "testbench-metadata" | "testbench-outside" | "testbench-tests"; message: string } | undefined {
  const p = path.replace(/\\/g, "/");
  const inBenches = inTestbenchesFolder(p);
  const marked = hasTestbenchMeta(meta);
  if (inBenches && !marked) return { code: "testbench-metadata", message: `${p} is in ${TESTBENCHES_PATH}/ (reserved for testbenches) but its README says neither ${TESTBENCH_TESTS}: nor ${TESTBENCH_FITS}: what it tests. Add them, or move the cell out (move_cell)` };
  if (!inBenches && marked && p.startsWith("libraries/")) return { code: "testbench-outside", message: `${p} is a testbench in a library of parts: every library cell must be placeable, so benches live in ${TESTBENCHES_PATH}/ (move_cell into it, or zhinu kb migrate)` };
  if (inBenches) {
    const bad = testbenchTests(meta).filter((id) => !isLibraryPart(id));
    if (bad.length) return { code: "testbench-tests", message: `${p} tests ${bad.join(", ")}, which ${bad.length === 1 ? "isn't a library part" : "aren't library parts"}: a bench in ${TESTBENCHES_PATH}/ names only library parts in ${TESTBENCH_TESTS}: (a library never points into projects); use ${TESTBENCH_FITS}: for project cells` };
  }
  return undefined;
}

/**
 * The part of `libraries/README.md` about the reserved folder (Qixi Q0045; Ben: "document in readmes that this is
 * special folder"). Added to the README by the engine (new knowledge bases, the v21 migration, `kb check --fix-readmes`)
 * when it doesn't mention `testbenches/` yet; the rest of the README is left as it is.
 */
export const LIBRARIES_README_TESTBENCHES_PART = `
## Every library cell is placeable; \`${TESTBENCHES_DIR}/\` is the one reserved folder

Every library here holds cells that can be placed and used: a cell in a library must be placeable, otherwise it has no
reason to be in a library. The one exception is \`${TESTBENCHES_DIR}/\`: a reserved folder (not a library) for
testbench cells that test library parts; nothing in it is ever offered or placed as a part. One bench may test many
parts (every resistor, across libraries and vendors), so there is one \`${TESTBENCHES_DIR}/\` for the whole knowledge
base, not one per library, and no library may be called \`${TESTBENCHES_DIR}\` (Qixi Q0045). Projects are free: a
project may hold only testbenches or have them among its cells; there a testbench is known by its README
(\`${TESTBENCH_TESTS}:\`, \`${TESTBENCH_FITS}:\`, \`${TESTBENCH_SLOT}:\`).
`;

/** `libraries/README.md` with the testbenches part (added once; undefined text: the part alone under a title). */
export function withTestbenchesPart(readme: string | undefined): string {
  if (readme === undefined) return `# Libraries\n${LIBRARIES_README_TESTBENCHES_PART}`;
  if (readme.includes(`\`${TESTBENCHES_DIR}/\``)) return readme;
  return `${readme.replace(/\n*$/, "\n")}${LIBRARIES_README_TESTBENCHES_PART}`;
}

/** `libraries/testbenches/README.md`'s front matter and body (written by the engine; kept current by `zhinu kb check`). */
export const TESTBENCHES_README_META = { kind: TESTBENCHES_README_KIND, schemaVersion: 1, title: "Testbenches" } as const;
export const TESTBENCHES_README_BODY = `# Testbenches

Reserved for testbench cells that test library parts (Qixi Q0045). **Nothing here is placeable**: no picker lists these
cells and none can be placed as a part. This folder isn't a library.

Each folder is a testbench cell: its README says what it tests, its schematic draws the sources and loads, its
simulation view holds the tests and the runs.

- \`${TESTBENCH_TESTS}:\` the library parts it tests (cell ids; only library parts here: a library never points into projects).
- \`${TESTBENCH_FITS}:\` what may fill its slot (a kind, a pin count, a family), e.g. \`{ kind: resistor, pins: 2 }\`;
  a project's cell may fill it too.
- \`${TESTBENCH_SLOT}:\` the designator(s) of the part under test on its schematic, swapped per run. Each run records
  which part filled the slot, so one bench keeps results for many parts side by side.

A run with a project's cell in the slot is saved in that project; nothing is written here.
`;
