/**
 * What to buy (Qixi Q0115, batch 54): a whole BOM (whole-bom.ts) added up for how many of each variant one builds, less
 * what one has and has ordered. Ben, 2026-12-27: "can you also incorporate sourcing buying etc".
 *
 * The person's side is the buying file, `<cell>/production/buying.json`: how many, I have, ordered, bare or assembled
 * boards, the maker chosen. It is no part of the design. Every number of the list can be followed to the places it
 * comes from (`BuyLine.from`); one that can't be worked out isn't in the sum, and why is in the answer itself
 * (`BuyList.missing`): nobody gets the lines without hearing that they aren't all.
 *
 * Portable (D0019): no DOM, no Node.
 */
import { type ApprovedPart, bareBoard, type BomLine, type BomPart, countOf, type WholeBom } from "./whole-bom.ts";

export const BUYING_FILE = "buying.json";
export const BUYING_SCHEMA_VERSION = 1;

export interface BuyPlan {
  schemaVersion: 1;
  /** How many of each variant one builds. */
  build: Record<string, number>;
  /** By part (`BomPart.id`): how many one has, and has ordered. */
  have: Record<string, number>;
  ordered: Record<string, number>;
  /** By cell: how a board is ordered. A board that isn't here counts as assembled, and is asked about. */
  boards: Record<string, "assembled" | "bare">;
  /** By part: the maker's part chosen, or that any will do. */
  maker: Record<string, ApprovedPart | "any">;
}

/** A change of it: only what is named, so two people at once keep each other's; null takes an entry away. */
export type BuyPlanChange = { [K in Exclude<keyof BuyPlan, "schemaVersion">]?: Record<string, BuyPlan[K][string] | null> };

export const emptyPlan = (): BuyPlan => ({ schemaVersion: BUYING_SCHEMA_VERSION, build: {}, have: {}, ordered: {}, boards: {}, maker: {} });

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const MOST = 1e6;
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= MOST;
const isMaker = (v: unknown): v is ApprovedPart | "any" => v === "any" || (isObj(v) && typeof v.maker === "string" && typeof v.mpn === "string" && !!(v.maker.trim() || v.mpn.trim()) && v.maker.length <= 200 && v.mpn.length <= 200);
const isBoard = (v: unknown): v is "assembled" | "bare" => v === "assembled" || v === "bare";
const CHECK: Record<keyof BuyPlanChange, [(v: unknown) => boolean, string]> = {
  build: [isCount, "a whole number from 0"], have: [isCount, "a whole number from 0"], ordered: [isCount, "a whole number from 0"],
  boards: [isBoard, `"assembled" or "bare"`], maker: [isMaker, `a maker and its number, or "any"`],
};
const KEYS = Object.keys(CHECK) as (keyof BuyPlanChange)[];

/** Read the buying file; throws in words when it is another version or isn't one. */
export function parsePlan(text: string): BuyPlan {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new Error(`${BUYING_FILE} isn't readable: it isn't JSON`);
  }
  if (!isObj(v) || typeof v.schemaVersion !== "number") throw new Error(`${BUYING_FILE} isn't a buying file`);
  if (v.schemaVersion > BUYING_SCHEMA_VERSION) throw new Error(`${BUYING_FILE} was written by a newer Qixi`);
  // An entry that isn't understood would be gone at the next change: refused, so that somebody looks.
  const out = emptyPlan();
  for (const [k, entries] of Object.entries(v)) {
    if (k === "schemaVersion") continue;
    if (!(k in CHECK) || !isObj(entries)) throw new Error(`${BUYING_FILE} has a "${k.slice(0, 40)}" that isn't understood`);
    const [ok, want] = CHECK[k as keyof BuyPlanChange];
    for (const [id, x] of Object.entries(entries)) {
      if (!ok(x) || id === "__proto__") throw new Error(`${BUYING_FILE}: ${k} of ${id.slice(0, 80)} must be ${want}`);
      (out[k as keyof BuyPlanChange] as Record<string, unknown>)[id] = x;
    }
  }
  return out;
}

/** The file's text: keys sorted, so two people's changes merge line by line. */
export function planText(p: BuyPlan): string {
  const sorted = <T,>(o: Record<string, T>) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));
  return `${JSON.stringify({ schemaVersion: BUYING_SCHEMA_VERSION, ...Object.fromEntries(KEYS.map((k) => [k, sorted(p[k] as Record<string, unknown>)])) }, null, 1)}\n`;
}

/** The plan with a change made; throws when the change isn't one. */
export function changePlan(p: BuyPlan, change: BuyPlanChange): BuyPlan {
  const out = JSON.parse(JSON.stringify(p)) as BuyPlan;
  for (const [k, entries] of Object.entries(change)) {
    if (!(k in CHECK)) throw new Error(`The buying file has no "${k}" (it has ${KEYS.join(", ")})`);
    const [ok, want] = CHECK[k as keyof BuyPlanChange], at = out[k as keyof BuyPlanChange] as Record<string, unknown>;
    if (!isObj(entries)) throw new Error(`${k} must name what changes`);
    for (const [id, v] of Object.entries(entries)) {
      if (!id || id === "__proto__" || id.length > 500) throw new Error(`${k}: "${id.slice(0, 40)}" can't be named`);
      if (v === null || v === 0) delete at[id];
      else if (ok(v)) at[id] = v;
      else throw new Error(`${k} of ${id.slice(0, 80)} must be ${want}`);
    }
  }
  return out;
}

export interface BuySource {
  /** How many of what holds it there are in all, and how many of the part are in each. */
  times: number;
  /** What holds it: a part with something inside; absent: the thing built itself. */
  in?: string;
  each: number;
  refs: string[];
}
export interface BuyLine {
  part: string;
  need: number;
  from: BuySource[];
  /** Bare boards that aren't needed because one has or ordered that many with their parts on: `from` adds up to `need` and these. */
  covered?: { part: string; count: number }[];
  /** Places it is in whose number can't be worked out: not in `need`. */
  unsure: string[];
  /** What to check about it, in words: also in the list's `said` or `missing`. */
  check: string[];
}

export const BUY_GROUPS = ["Boards", "Electronics", "Hardware", "Other things", "Parts to make", "Programs to load"] as const;
export type BuyGroup = (typeof BUY_GROUPS)[number];
export const groupOf = (p: BomPart): BuyGroup => (p.kind === "board" ? "Boards" : p.kind === "program" ? "Programs to load" : p.kind === "make" ? "Parts to make" : p.electric ? "Electronics" : p.added ? "Other things" : "Hardware");

/** Whether a line is soldered on, so that it comes with an assembled board. */
const soldered = (w: WholeBom, l: BomLine) => !l.loose && w.parts[l.part]!.kind !== "board";

/** What to buy, and whether that is all. */
export interface BuyList {
  lines: BuyLine[];
  /** Nothing is missing that is known of. */
  complete: boolean;
  /** Complete, and nothing to check either. */
  sure: boolean;
  /** What isn't in the numbers, or may be in them wrongly, in words. */
  missing: string[];
  /** Said beside it; the numbers hold. */
  said: string[];
  /** Cells whose supply is only in the simulation, and what it feeds. */
  power: { cell: string; title: string; sources: string[]; feeds: string[] }[];
}

/** A part's id in words, for one that isn't on the list any more. */
const wordsOf = (id: string) => {
  const [kind, rest] = [id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1)];
  if (kind === "mpn") return rest.replace("|", ", ").replace("#", ", ").replace(/, $/, "");
  if (kind === "value") return rest.split("|").filter(Boolean).slice(0, 3).join(" ");
  if (kind === "bare") return `${rest}, bare`;
  return id.includes(":") ? rest.replace(/[@#?]/, " ").trim() : id;
};
const mpnIn = (id: string) => (id.startsWith("mpn:") ? id.slice(4).split(/[|#]/)[0]! : undefined);

/** Everything for the variants one builds (`build`: the plan's), added up. Units are what they are made of; a board is a line, and its parts too when it is bare. */
export function buyList(w: WholeBom, plan: Pick<BuyPlan, "boards"> & Partial<BuyPlan>, build: Record<string, number>): BuyList {
  // What holds what has no loops once the unsure lines are left out: every holder is counted before what is in it.
  const order: string[] = [], seen = new Set<string>();
  const visit = (key: string) => {
    if (seen.has(key)) return;
    seen.add(key);
    for (const l of w.nodes[key]!.lines) {
      const n = w.parts[l.part]!.node;
      if (n && !l.unsure && !l.dnp) visit(n);
    }
    order.unshift(key);
  };
  const have = plan.have ?? {}, ordered = plan.ordered ?? {}, inHand = (id: string) => (have[id] ?? 0) + (ordered[id] ?? 0);
  /** How many there are of a cell, and of how many of them one buys what is soldered on. A unit soldered to an assembled board comes with it; what is only put on it, and the boards on it, don't. */
  const all = new Map<string, number>(), open = new Map<string, number>();
  const add = (m: Map<string, number>, k: string, n: number) => m.set(k, (m.get(k) ?? 0) + n);
  const power: BuyList["power"] = [];
  const lines = new Map<string, BuyLine>(), missing = new Set<string>(), said = new Set<string>();
  const lineOf = (part: string) => lines.get(part) ?? (lines.set(part, { part, need: 0, from: [], unsure: [], check: [] }), lines.get(part)!);
  /** What is bought for a board: the bare one when its parts are soldered on here. */
  const isBare = (p: BomPart) => p.kind === "board" && !p.problem && !!p.node && plan.boards[p.cell!] === "bare";
  const asBought = (p: BomPart) => (isBare(p) ? bareBoard(p.cell!) : p.id);
  const doubt = (p: BomPart) => {
    if (p.problem) missing.add(`${p.problem}.${p.kind === "part" || p.kind === "make" ? "" : " What is in it isn't counted."}`);
    for (const x of p.missing ?? []) missing.add(x);
  };
  for (const [name, n] of Object.entries(build)) if (n > 0 && !w.variants.some((v) => v.name === name)) missing.add(`${n} of ${name} are to be built, and ${w.title} has no variant called that now: they aren't counted.`);
  for (const v of w.variants) {
    const n = build[v.name] ?? 0;
    if (n <= 0) continue;
    const p = w.parts[v.part]!;
    visit(p.node!);
    add(all, p.node!, n);
    if (p.kind !== "board") add(open, p.node!, n);
    else {
      const l = lineOf(asBought(p));
      l.need += n;
      l.from.push({ times: 1, each: n, refs: [] });
    }
  }
  for (const key of order) {
    const node = w.nodes[key]!, holder = w.parts[node.part]!, inAll = all.get(key) ?? 0;
    if (!inAll) continue;
    for (const x of node.missing ?? []) missing.add(x);
    if (node.power && !power.some((x) => x.cell === node.cell)) power.push({ cell: node.cell, title: holder.name, ...node.power });
    for (const x of node.notes ?? []) said.add(x);
    let soldering = open.get(key) ?? 0;
    if (holder.kind === "board") {
      const bareId = bareBoard(node.cell);
      soldering = 0;
      if (isBare(holder)) {
        // Ones with their parts on, from before: they are boards one has.
        const covered = Math.min(inAll, inHand(holder.id)), l = lineOf(bareId);
        soldering = inAll - covered;
        if (covered) {
          l.need -= covered;
          (l.covered ??= []).push({ part: holder.id, count: covered });
          said.add(`${covered} ${holder.name} with the parts on, which you have or ordered, count: that many bare boards and their parts fewer.`);
        }
      }
    }
    for (const l of node.lines) {
      if (l.dnp && !l.unsure) continue;
      const p = w.parts[l.part]!, each = countOf(l), isProgram = p.kind === "program";
      const times = isProgram || !soldered(w, l) ? inAll : soldering;
      if (p.node && !l.unsure) {
        add(all, p.node, inAll * each);
        if (p.kind !== "board") add(open, p.node, times * each);
      }
      // A unit that comes with the board may hold what doesn't: not knowing what is in it counts either way.
      if (p.problem && p.kind === "unit") doubt(p);
      if (l.unsure) {
        // Also of a part that comes soldered on: whether it does is what isn't known.
        const why = `${l.refs.join(", ")} in ${holder.name}: ${l.unsure}`;
        missing.add(`${why}. ${l.refs.length === 1 ? "It isn't" : "They aren't"} counted.`);
        if (times && (p.kind !== "unit" || p.problem)) lineOf(asBought(p)).unsure.push(why);
        continue;
      }
      if (!times) {
        // It comes with an assembled board: its number is that board's to check.
        if (l.check && holder.kind === "board") lineOf(asBought(holder)).check.push(...l.check);
        continue;
      }
      doubt(p);
      if (p.kind === "unit" && !p.problem) {
        if (l.check) for (const x of l.check) said.add(x);
        continue;
      }
      const b = lineOf(asBought(p));
      if (l.check) b.check.push(...l.check);
      b.need += times * each;
      b.from.push({ times, in: node.part, each, refs: l.refs });
    }
  }
  const listed = [...lines.values()].filter((l) => l.need || l.unsure.length || l.covered);
  // What one has, ordered or chose for something that isn't there: kept, and said, or it is ordered twice.
  for (const id of new Set([...Object.keys(have), ...Object.keys(ordered)])) {
    const got = [have[id] ? `${have[id]} you have` : "", ordered[id] ? `${ordered[id]} ordered` : ""].filter(Boolean).join(" and "), p = w.parts[id];
    if (!got || lines.has(id) && !listed.every((l) => l.part !== id)) continue;
    if (!p) {
      const n = mpnIn(id), now = listed.filter((l) => n !== undefined && (mpnIn(l.part) === n || w.parts[l.part]!.approved.some((a) => a.mpn === n))).map((l) => w.parts[l.part]!);
      missing.add(`${got} of ${wordsOf(id)}: nothing here is that now${now.length ? `; it may be ${now.map((x) => [x.name, x.approved[0]?.maker].filter(Boolean).join(", ")).join(" or ")}` : ""}. They aren't counted.`);
    } else if (id.startsWith("bare:") && listed.some((l) => w.parts[l.part]!.kind === "board" && w.parts[l.part]!.cell === p.cell)) missing.add(`${got} of ${p.name} without parts, and the list orders it with the parts on: they aren't counted. Say how it is ordered.`);
    else if (!(p.kind === "board" && plan.boards[p.cell!] === "bare")) said.add(`${got} of ${[p.name, p.config].filter(Boolean).join(" ")}, which isn't needed for what is built.`);
  }
  const there = new Set(listed.map((l) => l.part));
  for (const a of w.alike) {
    const n = a.parts.filter((p) => there.has(p)).length;
    if (!(a.parts.length === 1 ? n : n > 1)) continue;
    const why = `${a.why}.${a.parts.length === 1 ? " Check whether it is." : " They are separate lines: check whether they are one part."}`;
    said.add(why);
    for (const l of listed) if (a.parts.includes(l.part)) l.check.push(why);
  }
  for (const l of listed) {
    const p = w.parts[l.part]!;
    l.check = [...new Set([...(p.missing ?? []), ...l.check])];
  }
  return {
    sure: !missing.size && !said.size && listed.every((l) => !l.check.length && !l.unsure.length && !undecided(w, plan, w.parts[l.part]!)),
    lines: listed.sort((a, b) => {
      const p = w.parts[a.part]!, q = w.parts[b.part]!;
      return BUY_GROUPS.indexOf(groupOf(p)) - BUY_GROUPS.indexOf(groupOf(q)) || p.name.localeCompare(q.name, "en", { numeric: true }) || a.part.localeCompare(b.part);
    }),
    complete: !missing.size, missing: [...missing], said: [...said], power,
  };
}

/** Still to get: never below 0. */
export const stillToGet = (l: Pick<BuyLine, "part" | "need">, plan: Pick<BuyPlan, "have" | "ordered">) => Math.max(0, l.need - (plan.have[l.part] ?? 0) - (plan.ordered[l.part] ?? 0));

/** The maker's part one buys: the one chosen, else the preferred one; undefined: none is named, or any will do. */
export function makerOf(p: BomPart, plan: Pick<BuyPlan, "maker">): ApprovedPart | undefined {
  const m = plan.maker[p.id];
  return m === "any" ? undefined : (m ?? p.approved[0]);
}

export interface BuyQuestions {
  /** Boards whose parts are soldered on, and nobody has said by whom (cell ids). */
  boards: string[];
  /** Parts to buy that name no maker. */
  noMaker: BuyLine[];
}

/** A board whose parts are soldered on, and nobody has said by whom. */
const undecided = (w: WholeBom, plan: Pick<BuyPlan, "boards">, p: BomPart) => p.kind === "board" && !plan.boards[p.cell!] && !!w.nodes[p.node ?? ""]?.lines.some((l) => soldered(w, l) && !l.dnp);

/** What to decide first. */
export function buyQuestions(w: WholeBom, plan: BuyPlan, list: BuyList): BuyQuestions {
  const part = (l: BuyLine) => w.parts[l.part]!;
  return {
    boards: [...new Set(list.lines.map(part).filter((p) => undecided(w, plan, p)).map((p) => p.cell!))],
    noMaker: list.lines.filter((l) => part(l).kind === "part" && !part(l).problem && !part(l).approved.length && !plan.maker[l.part]),
  };
}

// A cell a spreadsheet would work out as a formula gets a quote in front, so a part's name can't run anything.
const csvCell = (v: string | number) => {
  const s = typeof v === "string" && /^[=+\-@\t\r]/.test(v) ? `'${v}` : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const UNDECIDED = "Nobody has said whether it comes assembled or bare: counted as assembled, and its parts aren't on this list";

/** What is said of a line, in words: everything the window shows about it, for a list that leaves the window. */
export function lineWords(w: WholeBom, plan: BuyPlan, l: BuyLine): string[] {
  const p = w.parts[l.part]!;
  return [
    ...(p.problem ? [p.problem] : []), ...l.unsure.map((x) => `Not in this number: ${x}`), ...l.check,
    ...(undecided(w, plan, p) ? [UNDECIDED] : []),
    ...(p.kind === "part" && !p.problem && !p.approved.length && !plan.maker[p.id] ? ["No maker's number"] : []),
  ];
}

/**
 * What is still to get, as CSV: the form every shop's list takes in some order of columns. `lines`: some of the list's.
 * What is to be checked about a line is in its last column; what the whole list lacks or leaves to check, in the last rows.
 */
export function buyCsv(w: WholeBom, plan: BuyPlan, list: BuyList, lines: readonly BuyLine[] = list.lines): string {
  const rows: (string | number)[][] = [["Part", "Part number", "Maker", "Maker's number", "Quantity", "To check"]];
  for (const l of lines) {
    const n = stillToGet(l, plan), p = w.parts[l.part]!, m = makerOf(p, plan);
    if ((n || l.unsure.length) && p.kind !== "program") rows.push([p.name, p.partNumber ?? "", m?.maker ?? "", m?.mpn ?? "", n || "?", lineWords(w, plan, l).join(" | ")]);
  }
  for (const why of list.missing) rows.push([`NOT COMPLETE: ${why}`, "", "", "", "", ""]);
  for (const p of new Set(lines.map((l) => w.parts[l.part]!).filter((p) => undecided(w, plan, p)))) rows.push([`TO CHECK: ${p.name}: ${UNDECIDED}`, "", "", "", "", ""]);
  for (const why of list.said) rows.push([`TO CHECK: ${why}`, "", "", "", "", ""]);
  return `${rows.map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;
}
