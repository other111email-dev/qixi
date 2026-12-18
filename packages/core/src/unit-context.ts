/**
 * Unit context (D0070): what the chat knows about the unit on the bench as
 * soon as a technician scans its traveler barcode, so the agent doesn't have
 * to ask basic questions (serials, revisions, firmware, production step,
 * latest tests, who the technician is).
 *
 * Portable (D0019): the model, barcode parsing, merging what adapters found,
 * choosing a design revision per board, and the text given to the agent.
 * The adapters that read files or a MES live in the server
 * (packages/server/src/context/); scanning lives in the web app.
 *
 * Every record says where it came from (`source.adapter`) and whether a
 * person corrected it (`source.origin` "human"), as everything does (D0016).
 */
import { z } from "zod";
import { Origin } from "./provenance.ts";

/** v1 (2026-11-14): first version (D0070). */
export const UNIT_CONTEXT_SCHEMA_VERSION = 1;

/** Where one record came from. */
export const ContextSource = z.object({
  /** "barcode", "local-file", "test-logs", "mes-http", "profile", "manual", or a plugin's own id. */
  adapter: z.string(),
  /** The file, folder or URL it was read from. */
  ref: z.string().optional(),
  at: z.string(),
  /** "imported" when an adapter read it; "human" when the person entered or corrected it. */
  origin: Origin,
  /** Who corrected it: a person's id, or an agent's model "for" its person. */
  by: z.string().optional(),
});
export type ContextSource = z.infer<typeof ContextSource>;

export const Symbology = z.enum(["code128", "code39", "qr", "datamatrix", "ean13", "pdf417", "aztec", "unknown"]);
export type Symbology = z.infer<typeof Symbology>;

export const ScanInfo = z.object({
  raw: z.string(),
  symbology: Symbology.optional(),
  /** How it was scanned. */
  via: z.enum(["wedge", "camera", "typed"]).optional(),
  at: z.string(),
});

export const UnitInfo = z.object({
  serial: z.string(),
  product: z.string().optional(),
  revision: z.string().optional(),
  source: ContextSource,
});

export const BoardInfo = z.object({
  serial: z.string(),
  /** What the source calls the board design (a Zhinü design id, or a board name / part number). */
  design: z.string().optional(),
  revision: z.string().optional(),
  variant: z.string().optional(),
  firmware: z.string().optional(),
  /** Position in the unit (e.g. "main", "slot 2"). */
  position: z.string().optional(),
  source: ContextSource,
  /** Which Zhinü design + revision was chosen for this board (see matchBoardDesign). */
  match: z
    .object({
      designId: z.string().optional(),
      label: z.string().optional(),
      revision: z.string().optional(),
      variant: z.string().optional(),
      exact: z.boolean(),
      warning: z.string().optional(),
    })
    .optional(),
});
export type BoardInfo = z.infer<typeof BoardInfo>;

export const ProductionStep = z.object({
  name: z.string(),
  station: z.string().optional(),
  /** 1-based position in the flow, and how many steps it has, when known. */
  index: z.number().int().optional(),
  of: z.number().int().optional(),
  source: ContextSource,
});

export const TestResult = z.object({
  testId: z.string(),
  station: z.string().optional(),
  result: z.enum(["pass", "fail", "error", "skip", "unknown"]),
  measured: z.union([z.number(), z.string()]).optional(),
  limits: z.object({ low: z.number().optional(), high: z.number().optional(), expected: z.string().optional() }).optional(),
  unit: z.string().optional(),
  at: z.string().optional(),
  /** The log it came from. */
  logFile: z.string().optional(),
  source: ContextSource,
});
export type TestResult = z.infer<typeof TestResult>;

export const PersonInfo = z.object({
  id: z.string(),
  name: z.string().optional(),
  /** e.g. "technician", "engineer" (roles are D0069; this is only what the profile says). */
  role: z.string().optional(),
  /** Free text from the profile, e.g. "1", "senior", "trainee". */
  level: z.string().optional(),
  /** e.g. { language: "de", detail: "short answers", units: "mV" }. */
  preferences: z.record(z.string(), z.string()).default({}),
  source: ContextSource,
});
export type PersonInfo = z.infer<typeof PersonInfo>;

export const UnitContext = z.object({
  unitContextSchemaVersion: z.literal(UNIT_CONTEXT_SCHEMA_VERSION),
  scanned: ScanInfo,
  unit: UnitInfo,
  boards: z.array(BoardInfo).default([]),
  productionStep: ProductionStep.optional(),
  latestTests: z.array(TestResult).default([]),
  /** Other fields the barcode or an adapter gave that the model has no place for (e.g. "order": "4711"). */
  extra: z.record(z.string(), z.object({ value: z.string(), source: ContextSource })).default({}),
  person: PersonInfo.optional(),
  /** Visible problems: adapters that failed, boards with no matching design revision. */
  warnings: z.array(z.string()).default([]),
});
export type UnitContext = z.infer<typeof UnitContext>;

/** What one adapter found for a scan; merged into a UnitContext by `mergeContext`. */
export interface ContextPatch {
  unit?: { serial?: string; product?: string; revision?: string };
  boards?: Omit<BoardInfo, "source" | "match">[];
  productionStep?: Omit<z.infer<typeof ProductionStep>, "source">;
  latestTests?: Omit<TestResult, "source">[];
  extra?: Record<string, string>;
  source: Omit<ContextSource, "at"> & { at?: string };
}

// ---------------------------------------------------------------- barcode payloads

/** What the barcode itself says: the ID to look up, and any fields it carries. */
export interface ScanPayload {
  /** The unit's ID for adapters to look up (the serial, or the whole text when it's a plain ID). */
  id: string;
  /** The barcode carried data (JSON or key=value), not just an ID. */
  structured: boolean;
  patch?: ContextPatch;
}

const UNIT_KEYS: Record<string, "serial" | "product" | "revision"> = {
  serial: "serial", sn: "serial", s_n: "serial", unit: "serial", unit_serial: "serial", unitsn: "serial", id: "serial",
  product: "product", pn: "product", part: "product", model: "product", product_name: "product",
  rev: "revision", revision: "revision", unit_rev: "revision",
};
const STEP_KEYS = new Set(["step", "op", "operation", "production_step", "stage"]);
const STATION_KEYS = new Set(["station", "workcenter", "work_center"]);
const BOARD_FIELD: Record<string, "serial" | "design" | "revision" | "variant" | "firmware" | "position"> = {
  serial: "serial", sn: "serial", design: "design", board: "design", pn: "design", name: "design",
  rev: "revision", revision: "revision", variant: "variant", fw: "firmware", firmware: "firmware", position: "position", slot: "position",
};

const normKey = (k: string) => k.trim().toLowerCase().replace(/[\s.-]+/g, "_");

/**
 * Split "a=1;b=2", "a:1|b:2", newline or ASCII GS separated pairs. Returns
 * undefined unless every part is a pair (so plain IDs like "SN-0042" stay IDs).
 */
function keyValues(text: string): [string, string][] | undefined {
  const parts = text.split(/[;&|\n\r\u001d]+/).map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return undefined;
  const pairs: [string, string][] = [];
  for (const p of parts) {
    const m = /^([A-Za-z][\w .-]{0,40}?)\s*[=:]\s*(.*)$/.exec(p);
    if (!m) return undefined;
    pairs.push([m[1]!, m[2]!.trim()]);
  }
  // "SN:123" alone is a pair too; a single "ABC-1" is not.
  return pairs;
}

/** Turn flat keys into a patch. Board keys: "board1.serial", "board.2.rev", "b1_fw". */
export function patchFromFields(fields: [string, string][], source: ContextPatch["source"]): { patch: ContextPatch; serial?: string } {
  const patch: ContextPatch = { source };
  const boards = new Map<string, Record<string, string>>();
  for (const [rawKey, value] of fields) {
    const key = normKey(rawKey);
    const b = /^(?:board|b|pcb)_?(\d+)_?(.+)$/.exec(key);
    if (b && BOARD_FIELD[b[2]!]) {
      const rec = boards.get(b[1]!) ?? {};
      rec[BOARD_FIELD[b[2]!]!] = value;
      boards.set(b[1]!, rec);
    } else if (UNIT_KEYS[key]) (patch.unit ??= {})[UNIT_KEYS[key]!] = value;
    else if (STEP_KEYS.has(key)) patch.productionStep = { ...patch.productionStep, name: value };
    else if (STATION_KEYS.has(key)) patch.productionStep = { name: patch.productionStep?.name ?? "", ...patch.productionStep, station: value };
    else if (key === "fw" || key === "firmware") (patch.extra ??= {}).firmware = value;
    else (patch.extra ??= {})[rawKey.trim()] = value;
  }
  if (boards.size) {
    patch.boards = [...boards.entries()].sort(([a], [b]) => Number(a) - Number(b)).filter(([, r]) => r.serial).map(([n, r]) => ({ ...r, serial: r.serial!, position: r.position ?? `board ${n}` }));
  }
  if (patch.productionStep && !patch.productionStep.name) delete patch.productionStep;
  return { patch, serial: patch.unit?.serial };
}

/** A JSON record (a barcode, a local file's entry): flat fields, or the model's own shape ({ unit: {...}, boards: [...] }). */
export function patchFromJson(obj: Record<string, unknown>, source: ContextPatch["source"]): { patch: ContextPatch; serial?: string } {
  const flat: [string, string][] = [];
  const nested: ContextPatch = { source };
  for (const [k, v] of Object.entries(obj)) {
    if (k === "unit" && v && typeof v === "object") nested.unit = { ...(v as Record<string, string>) };
    else if (k === "boards" && Array.isArray(v)) {
      nested.boards = v.filter((b): b is Record<string, unknown> => !!b && typeof b === "object").flatMap((b) => {
        const rec: Record<string, string> = {};
        for (const [bk, bv] of Object.entries(b)) if (BOARD_FIELD[normKey(bk)] && bv != null) rec[BOARD_FIELD[normKey(bk)]!] = String(bv);
        return rec.serial ? [{ ...rec, serial: rec.serial }] : [];
      });
    } else if (k === "productionStep" && v && typeof v === "object") nested.productionStep = v as ContextPatch["productionStep"];
    else if (v != null && typeof v !== "object") flat.push([k, String(v)]);
  }
  const { patch } = patchFromFields(flat, source);
  const merged: ContextPatch = {
    ...patch,
    ...(nested.unit || patch.unit ? { unit: { ...patch.unit, ...nested.unit } } : {}),
    ...(nested.boards ? { boards: nested.boards } : {}),
    ...(nested.productionStep ? { productionStep: nested.productionStep } : {}),
  };
  return { patch: merged, serial: merged.unit?.serial };
}

/**
 * What a scanned barcode says. Travelers may carry only an ID, or data
 * (Ben didn't know yet which, D0070), so all three are accepted:
 * JSON (`{"sn":"…","boards":[…]}`), key=value pairs (`SN=…;REV=C;STEP=ICT`),
 * or a plain ID.
 */
export function parseScan(raw: string, at?: string): ScanPayload {
  const text = raw.replace(/^\s+|\s+$/g, "");
  const source: ContextPatch["source"] = { adapter: "barcode", origin: "imported", ...(at ? { at } : {}) };
  if (/^[{]/.test(text)) {
    try {
      const obj = JSON.parse(text) as unknown;
      if (obj && typeof obj === "object" && !Array.isArray(obj)) {
        const { patch, serial } = patchFromJson(obj as Record<string, unknown>, source);
        return { id: serial ?? text, structured: true, patch };
      }
    } catch {
      // not JSON: fall through
    }
  }
  const pairs = keyValues(text);
  if (pairs && (pairs.length > 1 || UNIT_KEYS[normKey(pairs[0]![0])])) {
    const { patch, serial } = patchFromFields(pairs, source);
    return { id: serial ?? text, structured: true, patch };
  }
  // A plain ID may be a traveler number rather than the serial: adapters say which (mergeContext uses it until then).
  return { id: text, structured: false };
}

// ---------------------------------------------------------------- merging

const stamp = (s: ContextPatch["source"], at: string): ContextSource => ({ ...s, at: s.at ?? at });

/**
 * Merge what the barcode and each adapter found. Patches come in priority
 * order: a later patch fills gaps and adds records; a field already set by
 * an earlier patch is kept (the barcode is read first, so what is printed on
 * the unit wins), except corrections by a person (origin "human"), which
 * always win. Boards are joined by serial; tests by test id + time.
 */
export function mergeContext(scan: z.infer<typeof ScanInfo>, id: string, patches: ContextPatch[], person?: PersonInfo): UnitContext {
  const at = scan.at;
  const ctx: UnitContext = {
    unitContextSchemaVersion: UNIT_CONTEXT_SCHEMA_VERSION,
    scanned: scan,
    unit: { serial: id, source: { adapter: "barcode", origin: "imported", at } },
    boards: [],
    latestTests: [],
    extra: {},
    warnings: [],
    ...(person ? { person } : {}),
  };
  let unitSet = false;
  for (const p of patches) {
    const src = stamp(p.source, at);
    // Corrections in the unit panel ("manual") always win, whoever typed them.
    const human = src.origin === "human" || src.adapter === "manual";
    if (p.unit) {
      const u = ctx.unit;
      const take = <K extends "serial" | "product" | "revision">(k: K) => {
        const v = p.unit![k];
        if (v && (human || !u[k] || (k === "serial" && !unitSet))) {
          u[k] = v;
          if (human || k === "serial" || u.source.adapter === "barcode") u.source = src;
        }
      };
      take("serial");
      take("product");
      take("revision");
      if (p.unit.serial) unitSet = true;
    }
    for (const b of p.boards ?? []) {
      const cur = ctx.boards.find((x) => x.serial === b.serial);
      if (!cur) ctx.boards.push({ ...b, source: src });
      else for (const [k, v] of Object.entries(b) as [keyof typeof b, string | undefined][]) {
        if (v && (human || !cur[k])) {
          (cur as Record<string, unknown>)[k] = v;
          if (human) cur.source = src; // filling a gap keeps the record's source
        }
      }
    }
    if (p.productionStep && (human || !ctx.productionStep)) ctx.productionStep = { ...p.productionStep, source: src };
    for (const t of p.latestTests ?? []) {
      if (!ctx.latestTests.some((x) => x.testId === t.testId && x.at === t.at)) ctx.latestTests.push({ ...t, source: src });
    }
    for (const [k, v] of Object.entries(p.extra ?? {})) if (human || !ctx.extra[k]) ctx.extra[k] = { value: v, source: src };
  }
  // A unit-level firmware (from a barcode "FW=…") applies to a single board that doesn't say.
  const fw = ctx.extra.firmware;
  if (fw && ctx.boards.length === 1 && !ctx.boards[0]!.firmware) ctx.boards[0]!.firmware = fw.value;
  ctx.latestTests.sort((a, b) => (b.at ?? "").localeCompare(a.at ?? ""));
  return ctx;
}

// ---------------------------------------------------------------- design revisions

/** A design in this workspace that a board could be. */
export interface DesignCandidate {
  designId: string;
  label: string;
  /** Board names / part numbers this design is (from the catalog, or the design's own name). */
  boards: string[];
  revision?: string;
  variant?: string;
}

/** "Rev. C" → "C", "r1.2" → "1.2", "  b " → "B". */
export function normalizeRevision(rev: string): string {
  return rev.trim().toUpperCase().replace(/^(REVISION|REV\.?|R)(?=[\s\d._-]|$)\s*[._-]?\s*/, "").replace(/\s+/g, "");
}

/** Order revisions: A < B < … < Z < AA; 1 < 2 < 10; "1.2" < "1.10"; letters by length first. */
export function compareRevision(a: string, b: string): number {
  const ta = normalizeRevision(a).match(/\d+|[A-Z]+/g) ?? [];
  const tb = normalizeRevision(b).match(/\d+|[A-Z]+/g) ?? [];
  for (let i = 0; i < Math.max(ta.length, tb.length); i++) {
    const x = ta[i], y = tb[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const nx = /^\d/.test(x), ny = /^\d/.test(y);
    if (nx && ny) {
      if (Number(x) !== Number(y)) return Number(x) - Number(y);
    } else if (nx !== ny) return nx ? -1 : 1;
    else if (x.length !== y.length) return x.length - y.length;
    else if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Choose the Zhinü design + revision/variant for a board. An exact revision
 * (and variant, when both say) is a match; otherwise the closest earlier
 * revision is used and the board gets a visible warning, e.g.
 * "board is rev C, newest design here is rev B".
 */
export function matchBoardDesign(board: Pick<BoardInfo, "serial" | "design" | "revision" | "variant">, designs: DesignCandidate[]): NonNullable<BoardInfo["match"]> {
  const name = board.design;
  if (!name) return { exact: false, warning: `board ${board.serial}: the context doesn't say which design it is` };
  const cands = designs.filter((d) => d.designId === name || d.boards.some((b) => sameName(b, name)) || sameName(d.label, name));
  if (!cands.length) return { exact: false, warning: `board ${board.serial} (${name}): no design for it in this workspace` };
  const pick = (d: DesignCandidate, exact: boolean, warning?: string) => ({
    designId: d.designId, label: d.label, exact,
    ...(d.revision ? { revision: d.revision } : {}), ...(d.variant ? { variant: d.variant } : {}), ...(warning ? { warning } : {}),
  });
  const rev = board.revision;
  if (!rev) return pick(cands[0]!, false, `board ${board.serial} (${name}): the context doesn't say its revision; showing ${cands[0]!.label}${cands[0]!.revision ? ` rev ${cands[0]!.revision}` : ""}`);
  const withRev = cands.filter((d) => d.revision);
  const same = withRev.filter((d) => compareRevision(d.revision!, rev) === 0);
  if (same.length) {
    const v = board.variant ? same.find((d) => d.variant && sameName(d.variant, board.variant!)) : undefined;
    if (v) return pick(v, true);
    const plain = same.find((d) => !d.variant) ?? same[0]!;
    const warn = board.variant && plain.variant && !sameName(plain.variant, board.variant) ? `board ${board.serial} is variant ${board.variant}; the rev ${rev} design here is variant ${plain.variant}` : undefined;
    return pick(plain, !warn, warn);
  }
  if (!withRev.length) return pick(cands[0]!, false, `board ${board.serial} is rev ${normalizeRevision(rev)}; the design here (${cands[0]!.label}) doesn't say its revision`);
  // Same revision: the board's variant first, then the base design.
  const prefer = (d: DesignCandidate) => (d.variant ? (board.variant && sameName(d.variant, board.variant) ? 2 : 0) : 1);
  const sorted = [...withRev].sort((a, b) => compareRevision(a.revision!, b.revision!) || prefer(a) - prefer(b));
  const newest = sorted.at(-1)!;
  const earlier = sorted.filter((d) => compareRevision(d.revision!, rev) < 0).at(-1);
  const r = normalizeRevision(rev);
  if (earlier) {
    const newer = compareRevision(newest.revision!, rev) > 0;
    return pick(earlier, false, newer
      ? `board ${board.serial} is rev ${r}; no rev ${r} design here, showing rev ${normalizeRevision(earlier.revision!)}`
      : `board ${board.serial} is rev ${r}, newest design here is rev ${normalizeRevision(newest.revision!)}`);
  }
  return pick(sorted[0]!, false, `board ${board.serial} is rev ${r}, oldest design here is rev ${normalizeRevision(sorted[0]!.revision!)}`);
}

/** Fill every board's `match` and collect the warnings. */
export function matchDesigns(ctx: UnitContext, designs: DesignCandidate[]): UnitContext {
  const boards = ctx.boards.map((b) => ({ ...b, match: matchBoardDesign(b, designs) }));
  const warnings = [...ctx.warnings.filter((w) => !/^board /.test(w)), ...boards.flatMap((b) => (b.match.warning ? [b.match.warning] : []))];
  return { ...ctx, boards, warnings };
}

// ---------------------------------------------------------------- for the agent

const srcLabel = (s: ContextSource) => (s.adapter === "manual" ? `corrected by ${s.by ?? "a person"}` : s.adapter);

/**
 * The unit context as the chat agent's system context: short, one fact per
 * line, each with where it came from, so the agent can say how sure it is.
 */
export function contextPrompt(ctx: UnitContext): string {
  const lines: string[] = [
    "Unit on the bench (from the traveler scan; the person can see and correct this in the chat's unit chip, so don't ask for what is here):",
    `- Unit ${ctx.unit.serial}${ctx.unit.product ? `, ${ctx.unit.product}` : ""}${ctx.unit.revision ? ` rev ${ctx.unit.revision}` : ""} [${srcLabel(ctx.unit.source)}]`,
  ];
  for (const b of ctx.boards) {
    const m = b.match;
    const design = m?.designId ? ` → design ${m.designId}${m.revision ? ` rev ${m.revision}` : ""}${m.variant ? ` (${m.variant})` : ""}${m.exact ? "" : " (not an exact match)"}` : "";
    lines.push(`- Board ${b.serial}${b.position ? ` (${b.position})` : ""}: ${b.design ?? "unknown design"}${b.revision ? ` rev ${b.revision}` : ""}${b.variant ? `, variant ${b.variant}` : ""}${b.firmware ? `, firmware ${b.firmware}` : ""}${design} [${srcLabel(b.source)}]`);
  }
  if (ctx.productionStep) {
    const s = ctx.productionStep;
    lines.push(`- Production step: ${s.name}${s.index ? ` (${s.index}${s.of ? ` of ${s.of}` : ""})` : ""}${s.station ? ` at ${s.station}` : ""} [${srcLabel(s.source)}]`);
  }
  for (const [k, v] of Object.entries(ctx.extra)) lines.push(`- ${k}: ${v.value} [${srcLabel(v.source)}]`);
  const tests = ctx.latestTests.slice(0, 12);
  if (tests.length) {
    const fails = ctx.latestTests.filter((t) => t.result === "fail" || t.result === "error").length;
    lines.push(`- Latest tests (${ctx.latestTests.length}${fails ? `, ${fails} failed` : ""}; newest first):`);
    for (const t of tests) {
      const lim = t.limits ? ` limits ${t.limits.low ?? "–"}…${t.limits.high ?? "–"}${t.limits.expected ? ` expected ${t.limits.expected}` : ""}` : "";
      lines.push(`  - ${t.testId}: ${t.result.toUpperCase()}${t.measured !== undefined ? `, measured ${t.measured}${t.unit ? ` ${t.unit}` : ""}` : ""}${lim}${t.station ? ` @${t.station}` : ""}${t.at ? ` ${t.at}` : ""}${t.logFile ? ` (${t.logFile})` : ""}`);
    }
  }
  if (ctx.person) {
    const p = ctx.person;
    const prefs = Object.entries(p.preferences).map(([k, v]) => `${k}: ${v}`).join("; ");
    lines.push(`- Person: ${p.name ?? p.id}${p.role ? `, ${p.role}` : ""}${p.level ? `, level ${p.level}` : ""}${prefs ? `. Preferences: ${prefs}` : ""}.${p.level || prefs ? " Pitch explanations to this level and follow these preferences." : ""}`);
  }
  for (const w of ctx.warnings) lines.push(`- Warning: ${w}`);
  return lines.join("\n");
}

// ---------------------------------------------------------------- configuration

/**
 * Which adapters run for a scan (saved by the server as unit-context.json in
 * the config folder). None is required: with nothing configured, the barcode
 * alone fills the context. Nothing here is a secret: MES headers may name an
 * environment variable ("env:MES_TOKEN") instead of holding a token.
 */
export const UnitContextConfig = z.object({
  /** (1) A JSON or CSV export mapping scanned IDs to unit, boards, firmware, step. */
  localFile: z.object({ path: z.string() }).optional(),
  /** (2) A folder of test logs; the newest ones mentioning the serial are read. */
  testLogs: z
    .object({
      dir: z.string(),
      /** "auto" reads .csv and .json (the generic formats); others are skipped. */
      format: z.enum(["auto", "csv", "json"]).default("auto"),
      /** Column (CSV) or key (JSON) names, when they differ from the generic ones (e.g. { measured: "Value" }). */
      columns: z.record(z.string(), z.string()).default({}),
      /** How many of the newest matching log files to read. */
      files: z.number().int().min(1).max(100).default(5),
    })
    .optional(),
  /** (3) A MES over HTTP: off unless `enabled` and a URL are set; nothing is sent otherwise. */
  mes: z
    .object({
      enabled: z.boolean().default(false),
      /** With {id} for the scanned ID, e.g. "http://mes.local/api/units/{id}". */
      url: z.string().default(""),
      /** Model field ← dotted path in the MES response, e.g. { "unit.product": "item.name", "boards": "children" }. */
      fields: z.record(z.string(), z.string()).default({}),
      headers: z.record(z.string(), z.string()).default({}),
      timeoutMs: z.number().int().min(100).max(60_000).default(3000),
    })
    .optional(),
  /** Which Zhinü design is which board name / part number at which revision. */
  catalog: z.array(z.object({ board: z.string(), design: z.string(), revision: z.string().optional(), variant: z.string().optional() })).default([]),
  /** Local profiles by person id: the technician comes from here, not the barcode. */
  people: z.record(z.string(), z.object({ name: z.string().optional(), role: z.string().optional(), level: z.string().optional(), preferences: z.record(z.string(), z.string()).default({}) })).default({}),
});
export type UnitContextConfig = z.infer<typeof UnitContextConfig>;

/** A person's correction in the unit panel (merged with origin "human"). */
export type UnitCorrection = Omit<ContextPatch, "source">;
