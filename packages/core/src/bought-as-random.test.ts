/**
 * The one rule for what a part is ordered as (bought-as.ts), on random drawings and configs. This test keeps its own books:
 * which number was given by whom, for which cell, own config, value and footprint. Then, for every part of every config:
 * each number listed was given for the very part it is now, or the lists say it isn't sure; a part that changed and has no
 * number is said; a number that is gone is named; and the window, the CSV and the release check show just that.
 * The configs are written one after the other and then edited, as is the drawing, so numbers stay behind in a config whose
 * part has changed since; and a part has several numbers of a kind, in any order.
 */
import { expect, it } from "vitest";
import { applyRow, baseChain, type CellRow, type CellRowChange, type CellRowsTable, cellTableText, keepGivenFor, parseCellTable, setRow } from "./cell-table.ts";
import { bomCsvOf, configChecks, configParts } from "./config-bom.ts";
import type { Project } from "./model.ts";
import { buyList, emptyPlan } from "./buy-list.ts";
import { ITEM_FIELD } from "./system.ts";
import { wholeBom } from "./whole-bom.ts";

/** A part's numbers by name, the one that counts first. */
const NAMES = { mpn: ["MPN", "Manufacturer Part Number", "Mfr P/N", "Part #"], lcsc: ["LCSC", "LCSC Part #", "JLC PN"], digikey: ["Digi-Key_PN", "DK_Part_Number"] } as const;
type Kind = keyof typeof NAMES;
const KINDS = Object.keys(NAMES) as Kind[];
const KIND_OF = new Map<string, Kind>(KINDS.flatMap((k) => NAMES[k].map((n) => [n, k] as const)));
interface Id { place: string; own: string; value: string; footprint: string; rated: Record<string, string> }
interface Given { field: string; kind: Kind; number: string; id: Id; step: number }

function random(seed: number) {
  const n = (k: number) => ((seed = (seed * 48271) % 2147483647), seed % k);
  const pick = <T,>(a: readonly T[]): T => a[n(a.length)]!;
  return { n, pick, some: (percent: number) => n(100) < percent };
}
const same = (a: Id, b: Id) => a.place === b.place && a.own === b.own && a.value.toLowerCase() === b.value.toLowerCase() && a.footprint === b.footprint && rating(a) === rating(b);
/** What the part is rated for, under the names other tools give it. */
const RATINGS = { voltage: ["Voltage", "Voltage Rating", "Rated Voltage"], tolerance: ["Tolerance"] } as const;
const ratedIn = (f: Record<string, string>) => Object.fromEntries(Object.values(RATINGS).flat().flatMap((k) => (f[k] === undefined ? [] : [[k, f[k]!] as const])));
function rating(id: Id): string {
  return Object.values(RATINGS).map((names) => [...new Set(names.flatMap((k) => (id.rated[k] ? [id.rated[k]!.replace(" ", "")] : [])))].sort().join("/")).join(";");
}
const numbersIn = (f: Record<string, string> = {}) => Object.entries(f).filter(([k, v]) => KIND_OF.has(k) && v && v !== "Basic").map(([field, number]) => ({ field, kind: KIND_OF.get(field)!, number }));

/** The maker's number that is shown, when it is only one. */
const top0 = (listed: { field: string; kind: Kind; number: string }[]) => {
  const all = [...new Set(listed.filter((l) => l.kind === "mpn").map((l) => l.number))];
  return all.length === 1 ? all : [];
};
/** Another cell in the drawn one's place is that cell, whatever Value a block of it was once drawn with. */
const asCell = (id: Id, atHome: string): Id => (id.place.startsWith("card") && id.place !== atHome ? { ...id, value: id.place } : id);

it("every listed number was given for the part as it is, or the lists say they aren't sure", { timeout: 60_000 }, () => {
  const met = { sure: 0, doubtful: 0, none: 0, left: 0, behind: 0, several: 0, older: 0, copied: 0, rating: 0, whole: 0 };
  for (let seed = 1; seed <= 1500; seed++) {
    const { n, pick, some } = random(seed * 7919);
    const numbers = (chance: number) => {
      const f: [string, string][] = [];
      for (const k of KINDS) if (some(chance)) for (const name of new Set([pick(NAMES[k]), ...(some(30) ? [pick(NAMES[k])] : [])])) f.push([name, k === "lcsc" ? (some(15) ? "Basic" : `C${n(3) + 1}`) : `${k}-${n(3)}`]);
      return Object.fromEntries(f.map((x) => [n(1000), x] as const).sort((a, b) => a[0] - b[0]).map(([, x]) => x));
    };
    const ratings = (chance: number) => ({ ...(some(chance) ? { [pick(RATINGS.voltage)]: pick(["10V", "10 V", "50V"]) } : {}), ...(some(chance) ? { Tolerance: pick(["1%", "5%"]) } : {}) });
    const block = some(40);
    let drawn: Record<string, string> = { ...numbers(55), ...ratings(30), Value: block ? "card-a" : pick(["10k", "22k"]), Footprint: pick(["a", "b"]), ...(block ? { [ITEM_FIELD]: "card-a" } : {}) };
    const optional = block && some(50), choices = ["card-a", "card-b", "card-c"];
    const project = () => {
      const symbol = { uuid: "R1", libId: "Device:R", at: { x: 0, y: 0 }, angle: 0, unit: 1, inBom: true, onBoard: true, dnp: false, fields: drawn, pins: {}, annotations: [{ path: "/root", reference: "R1", unit: 1 }] };
      return { name: "p", rootFile: "r", libraries: { bindings: {} }, sheets: { r: { uuid: "root", file: "r", symbols: [symbol], sheets: [], libSymbols: {}, wires: [], labels: [], junctions: [] } } } as unknown as Project;
    };
    const change = (): CellRowChange => {
      const c: CellRowChange = {}, what = n(8), fields: Record<string, string> = { ...(some(35) ? { Value: pick(["10k", "10K", "22k", "47k"]) } : {}), ...(some(20) ? { Footprint: pick(["a", "b", "c"]) } : {}), ...ratings(12), ...numbers(25) };
      if (Object.keys(fields).length) c.fields = fields;
      if (!optional && what === 0) c.replace = pick(choices);
      if (!optional && what === 1) c.part = { library: "l", cell: "servo", parameters: { size: pick(["9g", "20g"]) } } as NonNullable<CellRowChange["part"]>;
      if (what === 2) c.config = pick(["brass", "steel"]);
      return c;
    };

    // The books: what the part is after each config of the chain, and for what a config was given each of its numbers.
    const known = new Map<string, { number: string; ids: Id[] }>();
    const walk = (t: CellRowsTable, row: string) => {
      const atHome = block ? drawn[ITEM_FIELD]! : "", first: Id = { place: atHome, own: "", value: drawn["Value"]!, footprint: drawn["Footprint"]!, rated: ratedIn(drawn) };
      const to = (id: Id, place: string, f: Record<string, string>, own: string | undefined, c: CellRowChange): Id => {
        const moved = place !== id.place, start = !moved ? id : place === atHome ? first : c.part ? { ...id, value: "servo", footprint: "", rated: {} } : { ...id, value: place, rated: {} };
        // A cell in the drawn one's place is called what it is; the drawn block's own Value may be set.
        return { place, own: own ?? (moved ? "" : id.own), value: place.startsWith("card") && (place !== atHome || (moved && !f["Value"])) ? place : (f["Value"] ?? start.value), footprint: f["Footprint"] ?? start.footprint, rated: { ...start.rated, ...ratedIn(f) } };
      };
      const chain = baseChain(t, row).reverse();
      const ids = [first];
      let id = optional ? to(first, choices[0]!, {}, undefined, {}) : first;
      for (const x of chain) {
        const c = x.changes?.["R1"] ?? {}, cell = c.replace ?? x.choices?.["s"];
        ids.push((id = to(id, c.part ? `l/servo ${JSON.stringify(c.part.parameters)}` : typeof cell === "string" ? cell : id.place, c.fields ?? {}, c.config, c)));
      }
      return { chain, ids, id, first };
    };
    let t: CellRowsTable = { schemaVersion: 2, options: optional ? [{ id: "s", part: "R1", choices }] : [], rows: [] };
    const write = (row: CellRow) => {
      const before = t;
      t = parseCellTable(cellTableText(keepGivenFor(project(), before, setRow(before, row), row.row)));
      const { id, first } = walk(t, row.row), had = before.rows.find((x) => x.row === row.row)?.changes?.["R1"]?.fields ?? {}, now = new Map(known);
      for (const x of numbersIn(row.changes?.["R1"]?.fields)) if (had[x.field] !== x.number) {
        // A number that is in the drawing or in any config already was given for what it was given for there, whoever writes it again.
        const there = [...numbersIn(drawn).map((o) => ({ ...o, ids: [first] })), ...before.rows.flatMap((r) => numbersIn(r.changes?.["R1"]?.fields).map((o) => ({ ...o, ids: known.get(`${r.row} ${o.field}`)!.ids })))].filter((o) => o.kind === x.kind && o.number === x.number).flatMap((o) => o.ids);
        now.set(`${row.row} ${x.field}`, { number: x.number, ids: !there.length || there.some((o) => same(asCell(o, first.place), id)) ? [id] : there });
      }
      for (const [k, v] of now) known.set(k, v);
    };
    const count = 1 + n(4);
    for (let i = 0; i < count; i++) {
      const c = change();
      write({ row: `c${i}`, ...(i && some(85) ? { basedOn: `c${n(i)}` } : {}), ...(Object.keys(c).length ? { changes: { R1: c } } : {}), ...(optional && some(50) ? { choices: { s: pick(choices) } } : {}) });
    }
    // Then a value, a choice, the part, a base or the drawing changes, and the numbers stay as they are.
    for (let i = n(5); i > 0; i--) {
      const row = pick(t.rows), { givenFor: _g, ...c } = row.changes?.["R1"] ?? {}, what = n(8);
      if (what === 0) drawn = { ...drawn, ...(block ? { [ITEM_FIELD]: "card-b", Value: "card-b" } : { Value: pick(["10k", "22k", "47k"]) }) };
      else if (what === 1) drawn = { ...drawn, Footprint: pick(["a", "b", "c"]) };
      else if (what === 2 && optional) write({ ...row, choices: { s: pick(choices) } });
      else if (what === 3) {
        const more = change();
        write({ ...row, changes: { R1: { ...more, fields: { ...(c.fields ?? {}), ...(more.fields ?? {}) } } } });
      } else if (what === 4) drawn = { ...drawn, ...ratings(50) };
      else if (what === 5) {
        write({ ...row, changes: { R1: { ...c, fields: { ...(c.fields ?? {}), ...ratings(70) } } } });
        met.rating++;
      } else if (what === 6) {
        // What a config shows, written into a new one, maybe under another name of the field and with another value.
        const shown = applyRow(project(), t, row.row).project.sheets["r"]!.symbols[0]!.fields;
        const copy = Object.fromEntries(numbersIn(shown).filter(() => some(80)).map((x) => [some(40) ? pick(NAMES[x.kind]) : x.field, x.number]));
        write({ row: `w${i}`, ...(some(50) ? { basedOn: row.row } : {}), changes: { R1: { fields: { ...copy, ...(some(60) ? { Value: some(50) ? shown["Value"]! : pick(["10k", "22k", "47k"]) } : {}) } } } });
        met.copied += Object.keys(copy).length;
      } else write({ ...row, changes: { R1: { ...c, fields: { ...(c.fields ?? {}), Value: pick(["10k", "22k", "47k"]) } } } });
    }
    // A table from before what a number was given for was kept: taken as given for the part as it is, and said.
    const older = some(10);
    if (older) {
      known.clear();
      t = { ...t, rows: t.rows.map((r) => ({ ...r, ...(r.changes ? { changes: Object.fromEntries(Object.entries(r.changes).map(([k, { givenFor: _g, ...c }]) => [k, c])) } : {}) })) };
    }
    const p = project();

    for (const { row } of t.rows) {
      const { chain, ids, id, first } = walk(t, row), given: Given[] = numbersIn(drawn).map((x) => ({ ...x, id: first, step: 0 }));
      chain.forEach((x, i) => {
        for (const g of numbersIn(x.changes?.["R1"]?.fields)) for (const was of older ? [ids[i + 1]!] : known.get(`${x.row} ${g.field}`)!.ids) given.push({ ...g, id: older ? was : asCell(was, first.place), step: i + 1 });
      });

      const r = applyRow(p, t, row), fields = r.project.sheets["r"]!.symbols[0]!.fields, said = r.numbers.join("\n"), is = r.parts.get("R1");
      const at = `seed ${seed} ${row}\n${JSON.stringify(drawn)}\n${JSON.stringify(t)}\n→ ${JSON.stringify(fields)}\nsaid: ${said}`;
      const listed = numbersIn(fields);
      const doubt = !!is && !is.is.sure;
      expect(doubt ? said !== "" : true, at).toBe(true);
      // Those of a kind were given by one hand: never the one before beside the one now.
      for (const k of KINDS) if (listed.some((l) => l.kind === k)) expect(ids.some((_, step) => listed.every((l) => l.kind !== k || given.some((g) => g.step === step && g.kind === k && g.number === l.number))), at).toBe(true);
      if (!same(id, first) && !listed.length) expect(said, `no number, and nothing said\n${at}`).not.toBe("");
      // A number that a config wrote "Basic" over was taken away by it.
      const overwritten = (g: Given) => chain.slice(g.step).some((x) => given.some((o) => o.kind === g.kind && x.changes?.["R1"]?.fields?.[o.field] === "Basic"));
      // The last number of each kind there was, and the part hasn't, is named.
      for (const g of KINDS.flatMap((k) => given.filter((x) => x.kind === k).slice(-1)).filter((x) => !listed.some((l) => l.kind === x.kind) && !overwritten(x))) if (!same(id, first)) expect(said, `${g.number} is gone, and not named\n${at}`).toContain(g.number);
      // So is one that stands in a config whose part has become another cell or library part.
      for (const g of given) if (g.step && !listed.some((l) => l.kind === g.kind && l.number === g.number) && !given.some((x) => x.step === g.step && x.field === g.field && x.id.place === ids[g.step]!.place) && ids.slice(g.step).every((x) => x.place === id.place) && !given.some((x) => x.kind === g.kind && x.step >= g.step && x.id.place === id.place)
        && !chain.slice(g.step).some((x) => Object.entries(x.changes?.["R1"]?.fields ?? {}).some(([k]) => KIND_OF.get(k) === g.kind))) expect(said, `${g.number} is another part's, and not named\n${at}`).toContain(g.number);
      // Sure: one hand gave them all, for the part exactly as it is; with a number given again comes what it had come with.
      {
        // Another maker's number is another part, though a shop's number is the same.
        const mpns = (a: string[]) => a.filter((x) => x.startsWith("mpn ")), anotherMpn = (now: string[], was: string[]) => mpns(now).length > 0 && mpns(was).length > 0 && !mpns(now).some((x) => was.includes(x));
        const together: { id: Id; all: Set<string> }[] = [];
        for (const [step, at] of ids.entries()) {
          const mine = given.filter((g) => g.step === step), now = mine.filter((g) => same(g.id, at)).map((g) => `${g.kind} ${g.number}`);
          for (const g of mine) if (!same(g.id, at)) together.push({ id: g.id, all: new Set(mine.filter((x) => same(x.id, g.id)).map((x) => `${x.kind} ${x.number}`)) });
          together.push({ id: at, all: new Set([...now, ...together.filter((x) => [at.place, ids[step - 1]?.place].includes(x.id.place) && now.some((g) => x.all.has(g)) && !anotherMpn(now, [...x.all])).flatMap((x) => [...x.all])]) });
        }
        // The whole BOM counts a number only when it is that very part's; another one is named.
        const w = wholeBom("t", (x) => (x === "t" ? { id: x, title: x, drawing: p, configs: t } : { id: x, title: x, configs: { schemaVersion: 2, options: [], default: "std", rows: ["std", "brass", "steel"].map((row) => ({ row })) } })), buy = buyList(w, emptyPlan(), { [row]: 1 });
        const bought = buy.lines.filter((l) => l.need).flatMap((l) => w.parts[l.part]!.approved.map((a) => a.mpn));
        for (const m of bought) expect(together.some((x) => same(x.id, id) && x.all.has(`mpn ${m}`)), `the whole BOM buys ${m}\n${at}`).toBe(true);
        for (const m of top0(listed)) if (!bought.includes(m)) expect([...buy.said, ...buy.missing].join(), `${m} isn't in the whole BOM, and not named\n${at}`).toContain(m);
        met.whole += bought.length;
        if (listed.length && !doubt) expect(together.some((x) => same(x.id, id) && listed.every((l) => x.all.has(`${l.kind} ${l.number}`))), `given for another part, or by different hands, and not said\n${at}`).toBe(true);
      }

      // Everything that lists parts shows the same.
      const mpns = listed.filter((l) => l.kind === "mpn"), tier = (f: string) => ["MPN", "Manufacturer Part Number", "Mfr P/N", "Part #"].indexOf(f), top = [[0], [1, 2], [3]].map((ns) => mpns.filter((l) => ns.includes(tier(l.field)))).find((x) => x.length) ?? [];
      const w = configParts(p, t, row).get("R1")!, checks = configChecks(p, t, row), untold = checks.filter((x) => x.includes("doesn't say which part"));
      expect(top.length ? top.map((l) => l.number) : [""], at).toContain(w.mpn);
      expect(w.config ?? "", at).toBe(id.own);
      expect(checks.filter((x) => !untold.includes(x)).join("\n"), at).toBe(said);
      if (!older) expect(untold, at).toEqual([]);
      else if (!doubt && listed.length && listed.every((l) => !given.some((g) => g.step === 0 && g.number === l.number))) expect(untold.length, at).toBe(1);
      met.older += untold.length;
      if (mpns.length > 1) met.several++;
      if (doubt && listed.length && given.some((g) => g.step > 0 && !same(g.id, ids[g.step]!))) met.behind++;
      expect(bomCsvOf(p, t, row), at).toContain(`"R1","${fields["Value"]}${id.own ? ` · ${id.own}` : ""}"`);
      met[!is || is.is.sure ? "sure" : listed.length ? "doubtful" : "none"]++;
      if (is?.is.numbers.some((x) => x.state === "out")) met.left++;
    }
  }
  // Each of the cases came up often.
  for (const [k, v] of Object.entries(met)) expect(v, k).toBeGreaterThan(k === "several" || k === "older" ? 50 : 300);
});
