/**
 * Technologies as folders (Qixi Q0010, batch 27 e13): `technologies/<id>/` with
 *
 *   README.md          front matter: id, kind, title, version, format, schemaVersion, shippedFrom, pin (a PDK at a
 *                      version and hash, where to get it), provenance; the body says what it is
 *   technology.json    the technology itself (layers, rules, stack; a mechanical kind's own section)
 *   drc/  lvs/         optional: a PDK's decks when small and licensed for it (else found through the pin)
 *
 * Copy what you own or what's small; pin what's big and third-party: a full PDK is never copied in, its install path is
 * per machine in `_kb/local/technologies.json` (Q0005). `kind` is open: pcb, ic, package (Zhinü's layout), sheet-metal,
 * cnc-milling, cnc-turning, additive, laser-cut, injection-moulding (the tool that knows the kind reads it).
 *
 * Portable (D0019): names and text only; the hosts read and write the files.
 */
import { parseFrontMatter } from "./write.ts";
import { frontMatterText } from "./cell-paths.ts";

export const TECHNOLOGY_FILE = "technology.json";
export const TECHNOLOGY_README = "README.md";
/** This machine's install paths of pinned PDKs, by technology id (git-ignored with `_kb/local/`). */
export const KB_LOCAL_TECHNOLOGIES = "_kb/local/technologies.json";
/** Before Q0010: one file per technology, `technologies/<id>.tech.json` (still read). */
export const OLD_TECHNOLOGY_SUFFIX = ".tech.json";

export interface TechnologyReadmeMeta {
  id: string;
  kind: string;
  title: string;
  version?: number;
  /** Where a copy came from: "Zhinü" / "Niulang" for a shipped one, else absent. */
  shippedFrom?: string;
  pin?: TechnologyPin;
  provenance?: { by: string; origin: string; at: string; why?: string };
  [k: string]: unknown;
}

const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Record<string, unknown>;

/** A technology folder's README text (front matter + what it is). */
export function technologyReadmeText(meta: TechnologyReadmeMeta, description: string): string {
  const { id, kind, title, version, shippedFrom, pin, provenance, ...rest } = meta;
  const fm = json({ id, kind, title, ...(version !== undefined ? { version } : {}), format: "zhinu-technology", schemaVersion: 3, ...(shippedFrom ? { shippedFrom } : {}), ...(pin ? { pin } : {}), ...(provenance ? { provenance } : {}), ...rest });
  return frontMatterText(fm, `# ${title}\n\n${description.trim()}\n\n\`technology.json\` holds it as data (Zhinü D0410, Qixi Q0010)${pin ? `; the full ${pin.name} isn't copied here: get it at ${pin.version}${pin.url ? ` from ${pin.url}` : ""} and say where it is on this machine (\`zhinu tech pdk ${id} <path>\`)` : ""}.\n`);
}

/** A technology README's front matter, or undefined when it isn't one. */
export function readTechnologyReadme(text: string): { meta: TechnologyReadmeMeta; body: string } | undefined {
  const { fm, body } = parseFrontMatter(text);
  if (typeof fm.id !== "string" || typeof fm.kind !== "string") return undefined;
  return { meta: { ...fm, id: fm.id, kind: fm.kind, title: typeof fm.title === "string" ? fm.title : fm.id } as TechnologyReadmeMeta, body };
}

/** `technologies/<id>/…` paths (relative to the knowledge base). */
export const technologyPaths = (id: string) => ({ dir: `technologies/${id}`, readme: `technologies/${id}/${TECHNOLOGY_README}`, file: `technologies/${id}/${TECHNOLOGY_FILE}`, old: `technologies/${id}${OLD_TECHNOLOGY_SUFFIX}` });

/**
 * A technology's pin to an outside source too big or not ours to copy (Qixi Q0010): a foundry's PDK at a version and
 * hash, where to get it. Written in the technology's README front matter; each machine's install path is in
 * `_kb/local/technologies.json` (Q0005's no machine paths in shared files).
 */
export interface TechnologyPin {
  [k: string]: unknown;
  name: string;
  version: string;
  hash?: string;
  url?: string;
  note?: string;
}

/** The shipped technologies' pins (their README.md says the same: the test checks). */
export const SHIPPED_TECHNOLOGY_PINS: Readonly<Record<string, TechnologyPin>> = {
  gf180mcu: {
    name: "gf180mcu_fd_pr",
    version: "9f992d5",
    hash: "9f992d5a9186d1f7820c58f039c484ad35b2edea",
    url: "https://github.com/google/globalfoundries-pdk-libs-gf180mcu_fd_pr",
    note: "Apache-2.0; the DRC / LVS decks are rules/klayout/ in it. Install path per machine in _kb/local/technologies.json (Zhinü's default: ~/.cache/zhinu/pdks/gf180mcu_fd_pr)",
  },
};

/** One line on what a shipped technology is, for its README (seeded copies get it too). */
export const SHIPPED_TECHNOLOGY_DESCRIPTIONS: Readonly<Record<string, string>> = {
  "jlc-2layer-1.6mm": "JLCPCB's 2-layer FR-4 board, 1.6 mm, 1 oz copper: KiCad's layer names and JLC's published minimums.",
  "jlc-2layer-1.6mm-2oz": "JLCPCB's 2-layer FR-4 board, 1.6 mm, 2 oz outer copper (D0416): its own track / space, annular ring and mask bridge.",
  "jlc-4layer-1.6mm": "JLCPCB's 4-layer FR-4 board, 1.6 mm, stackup JLC04161H-7628 (D0321).",
  "jlc-6layer-1.6mm": "JLCPCB's 6-layer FR-4 board, 1.6 mm, stackup JLC06161H-3313 (D0321).",
  "jlccnc-sheet-metal": "JLCCNC's laser cut and bent sheet metal, as its pages said on 2026-12-05: materials and thicknesses, the bend radius table, tolerances, rules, processes, finishes (each value citing jlccnc.com by page and section; none checked by a person or an order yet). Niulang's base flange reads it (Niulang D0225): the thickness from the list, the bend radius from the table, the DFM check.\n\n## Ask JLCCNC\n\nWhat the pages don't say (`gaps` in technology.json, never guessed): the K-factor or bend deduction (Niulang keeps K 0.4, ANSI); minimum flange length and hole to bend distance (an image only); hole to edge distance; maximum width and minimum part size; the bend radius for 0.8 mm; the U minimum width for 0.5, 0.8, 1.2, 1.5 and 2.5 mm; the unit of the radius table (mm assumed: FITTED); silkscreen colours. Where the pages disagree: bend angle ±1.0° or +1.0° (± used); thickness as a list or a range (the list used); aluminium's finishes; welding offered but not by default.",
  "jlccnc-cnc-milling": "JLCCNC's limits for milled parts, as its pages said on 2026-12-23: inside corner radius by depth, pocket depth, wall thickness for metal and plastic. Niulang's check \"Can it be made?\" reads it (Niulang 0250). None of it has been checked by a person or an order yet; a check without a value here says no limit is set.\n\n## Not on the pages\n\nthe smallest hole and the deepest hole for its size; the smallest cutter (The table starts at 2 mm, yet R 0.5 mm is offered: they don't agree, so a narrow slot is checked by its depth only).\n\n## Sources\n\n- A: CNC Machining Design Guideline (JLCCNC Help Center) (https://jlccnc.com/help/article/cnc-machining-design-guideline), checked 2026-12-23\n- B: CNC Machining Capabilities (https://jlccnc.com/capabilities/cnc-machining-service), checked 2026-12-23",
  "jlc3dp-fdm": "JLC3DP's limits for filament printing, as its pages said on 2026-12-23: walls, pins, holes, grooves and overhangs. Niulang's check \"Can it be made?\" reads it (Niulang 0250). None of it has been checked by a person or an order yet; a check without a value here says no limit is set.\n\n## Not on the pages\n\nthe nozzle and so the thinnest line.\n\n## Sources\n\n- A: What is Fused Deposition Modeling (FDM) 3D Printing? (JLC3DP Help Center) (https://jlc3dp.com/help/article/what-is-fdm-3d-printing), checked 2026-12-23\n- B: Design for Additive Manufacturing: A Practical DfAM Guide (JLC3DP Blog) (https://jlc3dp.com/blog/design-for-additive-manufacturing), checked 2026-12-23",
  "prusa-fdm-0.4": "Prusa's advice for its filament printers with the usual 0.4 mm nozzle, as its Knowledge Base said on 2026-12-23: the thinnest wall and the overhang angle. Niulang's check \"Can it be made?\" reads it (Niulang 0250). None of it has been checked by a person or an order yet; a check without a value here says no limit is set.\n\n## Not on the pages\n\nthe smallest hole; the thinnest pin; the narrowest gap in one part; how long a bridge may be (The page says only that short horizontal bridges can be printed without supports).\n\n## Sources\n\n- A: Modeling with 3D printing in mind (Prusa Knowledge Base) (https://help.prusa3d.com/article/modeling-with-3d-printing-in-mind_164135), checked 2026-12-23",
  "prusa-nextruder-0.4": "Prusa's advice for the MK4S and CORE One printers with a 0.4 mm nozzle, as its Knowledge Base said on 2026-12-23: the thinnest wall and the overhang angle, which is larger on these. Niulang's check \"Can it be made?\" reads it (Niulang 0250). None of it has been checked by a person or an order yet; a check without a value here says no limit is set.\n\n## Not on the pages\n\nthe smallest hole; the thinnest pin; the narrowest gap in one part; how long a bridge may be (The page says only that short horizontal bridges can be printed without supports).\n\n## Sources\n\n- A: Modeling with 3D printing in mind (Prusa Knowledge Base) (https://help.prusa3d.com/article/modeling-with-3d-printing-in-mind_164135), checked 2026-12-23",
  gf180mcu: "GlobalFoundries 180 nm MCU process (the open PDK, Apache-2.0): its main drawing layers with their GDS numbers and a few width / spacing rules, enough for a small cell and the KLayout oracle. The full PDK isn't copied: it is pinned below, and each machine says where it is installed (`_kb/local/technologies.json`).",
};
