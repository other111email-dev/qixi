import { describe, expect, it } from "vitest";
import {
  appendHistory, canonicalLine, conflictId, historyId, historyMonthFile, isCanonicalJsonl, jsonlConflicts, jsonlSpecFor, JsonlError, KB_GITATTRIBUTES, mergeGitattributes, mergeHistory, mergeJsonl, readHistory,
  readJsonl, resolveJsonlConflict, writeJsonl, type JsonlSpec,
} from "./jsonl.ts";

// A small spec like the one F1 will supply for schematic.jsonl (e16): a part's fields in their order, defaults left out.
const SPEC: JsonlSpec = {
  order: { part: ["ref", "cell", "row", "value", "at", "rot", "mirror", "unit"], wire: ["a", "b"], label: ["text", "at"] },
  defaults: { part: { rot: 0, mirror: false, unit: 1, inBom: true } },
  headerOrder: ["unit", "pages", "nets"],
};

// M5's LED example (apps/zhinu/docs/mockups/batch-27-knowledge-base-layout.md), its lines as written there.
const LED = `{"kind":"schematic","schemaVersion":25,"unit":"um","nets":{"3e71.1":{"alias":"VCC","powered":{"at":"2026-12-05T21:10:00Z","by":"Ben","why":"supplied by J1 on the parent board"}}}}
{"id":"1f3a","kind":"part","ref":"R1","cell":"parts/RC_L","row":"RC0603FR-07330RL","value":"330","at":[101600,50800],"rot":90,"prov":{"by":"Ben","at":"2026-12-05T21:10:00Z"}}
{"id":"2c9d","kind":"part","ref":"D1","cell":"generic/LED","value":"red","at":[101600,63500],"rot":90,"prov":{"by":"claude-opus-5-5","for":"Ben","at":"2026-12-05T21:11:00Z","why":"Ben asked for a power-on LED"}}
{"id":"3e71","kind":"power","at":[101600,40640],"net":"VCC"}
{"id":"4a02","kind":"power","at":[101600,73660],"net":"GND"}
{"id":"5b10","kind":"wire","a":[101600,40640],"b":[101600,46990]}
{"id":"6c21","kind":"wire","a":[101600,54610],"b":[101600,59690]}
{"id":"7d32","kind":"wire","a":[101600,67310],"b":[101600,73660]}
{"id":"8e43","kind":"label","text":"LED_A","at":[101600,57150]}
`;

describe("the .jsonl writer (Q0011)", () => {
  it("writes M5's LED example back unchanged: header first, sorted by id, prov last, canonical", () => {
    const doc = readJsonl(LED, SPEC);
    expect(doc.header?.kind).toBe("schematic");
    expect(doc.objects).toHaveLength(8);
    expect(writeJsonl(doc, SPEC)).toBe(LED);
    expect(isCanonicalJsonl(LED, SPEC)).toBe(true);
  });

  it("sorts by id whatever order the objects come in, and fixes the key order", () => {
    const doc = readJsonl(LED, SPEC);
    const shuffled = { ...doc, objects: [...doc.objects].reverse().map((o) => Object.fromEntries(Object.entries(o).reverse()) as typeof o) };
    expect(writeJsonl(shuffled, SPEC)).toBe(LED);
  });

  it("leaves out defaults and puts them back with fill", () => {
    const line = canonicalLine({ id: "a", kind: "part", ref: "R1", rot: 0, mirror: false, unit: 1, inBom: true, value: "1k" }, SPEC);
    expect(line).toBe('{"id":"a","kind":"part","ref":"R1","value":"1k"}');
    const [o] = readJsonl(`${line}\n`, SPEC, { fill: true }).objects;
    expect(o).toEqual({ id: "a", kind: "part", ref: "R1", value: "1k", rot: 0, mirror: false, unit: 1, inBom: true });
    // A non-default value is written.
    expect(canonicalLine({ id: "a", kind: "part", mirror: true }, SPEC)).toBe('{"id":"a","kind":"part","mirror":true}');
  });

  it("writes numbers one way and refuses what JSON can't hold", () => {
    expect(canonicalLine({ id: "n", kind: "x", a: -0, b: 1.5e-7, c: 100, d: 0.1 + 0.2 })).toBe('{"id":"n","kind":"x","a":0,"b":1.5e-7,"c":100,"d":0.30000000000000004}');
    expect(() => canonicalLine({ id: "n", kind: "x", a: Number.NaN })).toThrow(/finite/);
    expect(() => canonicalLine({ id: "n", kind: "x", a: Infinity })).toThrow(/finite/);
  });

  it("orders nested keys: prov by, for, at, why; other objects by key", () => {
    expect(canonicalLine({ id: "p", kind: "x", prov: { why: "w", at: "t", for: "Ben", by: "m" }, z: { b: 1, a: 2 } })).toBe('{"id":"p","kind":"x","z":{"a":2,"b":1},"prov":{"by":"m","for":"Ben","at":"t","why":"w"}}');
  });

  it("refuses a missing or repeated id, naming the line", () => {
    expect(() => readJsonl('{"kind":"h"}\n{"kind":"part"}\n')).toThrow(JsonlError);
    expect(() => readJsonl('{"id":"a"}\n{"id":"a"}\n')).toThrow(/line 2.*earlier/);
    expect(() => readJsonl('{"id":"a"}\nnot json\n')).toThrow(/line 2/);
    expect(() => writeJsonl({ objects: [{ id: "a" }, { id: "a" }] })).toThrow(/two objects/);
  });

  it("a file without a header (knowledge.jsonl) and an empty file", () => {
    const t = '{"id":"0215","kind":"role","text":"Grid leak"}\n';
    expect(readJsonl(t).header).toBeUndefined();
    expect(writeJsonl(readJsonl(t))).toBe(t);
    expect(writeJsonl(readJsonl(""))).toBe("");
  });

  it("isCanonicalJsonl tells a hand-edited file", () => {
    expect(isCanonicalJsonl('{"kind":"part","id":"a"}\n')).toBe(false);
    expect(isCanonicalJsonl('{"id":"b"}\n{"id":"a"}\n')).toBe(false);
    expect(isCanonicalJsonl('{"id":"a"}')).toBe(false); // no final newline
    expect(isCanonicalJsonl('{"id":"a"}\n')).toBe(true);
  });

  it("finds a spec by file name, history months by folder", () => {
    expect(jsonlSpecFor("projects/p/c/views/schematic/history/2026-12.jsonl").order?.["*"]).toEqual(["at", "by", "why", "changes"]);
    expect(jsonlSpecFor("x/unknown.jsonl")).toEqual({});
  });
});

describe("history months (Q0011)", () => {
  it("ids are time to the second + four random letters; files by month", () => {
    expect(historyId("2026-12-05T21:11:00.123Z", () => 0.5)).toBe("2026-12-05T21:11:00Z-iiii");
    expect(historyMonthFile("2026-12-31T23:59:59Z")).toBe("2026-12.jsonl");
  });

  it("append never rewrites earlier lines and never repeats an id", () => {
    let r = 0;
    const seq = [0, 0, 0, 0, 0, 0, 0, 0, 0.1, 0.1, 0.1, 0.1]; // the second entry's first id clashes
    const rand = () => seq[r++ % seq.length]!;
    const a = appendHistory(undefined, { by: "Ben", why: "first", changes: [{ cmd: "part.place", ids: ["2c9d"] }] }, "2026-12-05T21:11:00Z", rand);
    const b = appendHistory(a.text, { by: "Ben", why: "second" }, "2026-12-05T21:11:00Z", rand);
    expect(b.text.startsWith(a.text)).toBe(true);
    expect(a.id).not.toBe(b.id);
    expect(a.text).toBe('{"id":"2026-12-05T21:11:00Z-0000","by":"Ben","why":"first","changes":[{"cmd":"part.place","ids":["2c9d"]}]}\n');
  });

  it("two branches' lines are both kept, once each, in time order", () => {
    const base = '{"id":"2026-12-01T00:00:00Z-aaaa","by":"Ben"}\n';
    const ours = `${base}{"id":"2026-12-03T00:00:00Z-cccc","by":"Ben"}\n`;
    const theirs = `${base}{"id":"2026-12-02T00:00:00Z-bbbb","by":"Alice"}\n`;
    const m = mergeHistory(base, ours, theirs);
    expect(readHistory([m]).entries.map((e) => e.id)).toEqual(["2026-12-01T00:00:00Z-aaaa", "2026-12-02T00:00:00Z-bbbb", "2026-12-03T00:00:00Z-cccc"]);
  });
});

describe("the qixi merge (Q0011)", () => {
  const base = LED;
  const edit = (t: string, id: string, f: (o: Record<string, unknown>) => void) => {
    const d = readJsonl(t, SPEC);
    const o = d.objects.find((x) => x.id === id)!;
    f(o);
    return writeJsonl(d, SPEC);
  };

  it("you moved R1, Alice changed its value: both kept, no conflict", () => {
    const ours = edit(base, "1f3a", (o) => (o.at = [99060, 50800]));
    const theirs = edit(base, "1f3a", (o) => (o.value = "470"));
    const r = mergeJsonl(base, ours, theirs, SPEC, { now: "2026-12-06T00:00:00Z" })!;
    expect(r.conflicts).toEqual([]);
    const R1 = readJsonl(r.text, SPEC).objects.find((x) => x.id === "1f3a")!;
    expect(R1.at).toEqual([99060, 50800]);
    expect(R1.value).toBe("470");
  });

  it("different objects, an added and a deleted one: merged", () => {
    const ours = edit(base, "5b10", (o) => (o.b = [101600, 47000]));
    const theirsDoc = readJsonl(base, SPEC);
    theirsDoc.objects = theirsDoc.objects.filter((x) => x.id !== "8e43");
    theirsDoc.objects.push({ id: "9f54", kind: "label", text: "NEW", at: [0, 0] });
    const r = mergeJsonl(base, ours, writeJsonl(theirsDoc, SPEC), SPEC)!;
    const ids = readJsonl(r.text, SPEC).objects.map((x) => x.id);
    expect(ids).toContain("9f54");
    expect(ids).not.toContain("8e43");
    expect(r.conflicts).toEqual([]);
    expect(isCanonicalJsonl(r.text, SPEC)).toBe(true);
  });

  it("both moved R1: one conflict record, ours in the file, Before / After resolve either way", () => {
    const ours = edit(base, "1f3a", (o) => (o.at = [1, 1]));
    const theirs = edit(base, "1f3a", (o) => (o.at = [2, 2]));
    const r = mergeJsonl(base, ours, theirs, SPEC, { now: "2026-12-06T00:00:00Z", file: "projects/p/led/views/schematic/schematic.jsonl" })!;
    expect(r.conflicts).toHaveLength(1);
    expect(r.text).not.toContain("<<<<<<<");
    const [c] = jsonlConflicts(r.text, SPEC);
    expect(c).toMatchObject({ id: conflictId("1f3a"), kind: "conflict", about: "1f3a", fields: [{ path: ["at"], base: [101600, 50800], ours: [1, 1], theirs: [2, 2] }] });
    expect(readJsonl(r.text, SPEC).objects.find((x) => x.id === "1f3a")!.at).toEqual([1, 1]);
    const before = resolveJsonlConflict(r.text, c!.id, "ours", SPEC);
    expect(before).toBe(ours);
    const after = resolveJsonlConflict(r.text, c!.id, "theirs", SPEC);
    expect(after).toBe(theirs);
  });

  it("deleted on one side, changed on the other: kept as ours says, theirs in the record, restorable", () => {
    const oursDoc = readJsonl(base, SPEC);
    oursDoc.objects = oursDoc.objects.filter((x) => x.id !== "2c9d");
    const ours = writeJsonl(oursDoc, SPEC);
    const theirs = edit(base, "2c9d", (o) => (o.value = "green"));
    const r = mergeJsonl(base, ours, theirs, SPEC)!;
    expect(r.conflicts[0]!.fields[0]!.path).toEqual([]);
    expect(r.conflicts[0]!.fields[0]!.ours).toBeUndefined();
    expect(readJsonl(r.text, SPEC).objects.some((x) => x.id === "2c9d")).toBe(false);
    expect(resolveJsonlConflict(r.text, "conflict:2c9d", "theirs", SPEC)).toBe(theirs);
  });

  it("the header merges field by field (net properties keyed by a pin)", () => {
    const h = (t: string, f: (h: Record<string, unknown>) => void) => {
      const d = readJsonl(t, SPEC);
      f(d.header!);
      return writeJsonl(d, SPEC);
    };
    const ours = h(base, (x) => ((x.nets as Record<string, unknown>)["4a02.1"] = { alias: "GND" }));
    const theirs = h(base, (x) => (x.pages = [{ id: "p1" }, { id: "p2" }]));
    const r = mergeJsonl(base, ours, theirs, SPEC)!;
    const hd = readJsonl(r.text, SPEC).header!;
    expect(Object.keys(hd.nets as object)).toEqual(["3e71.1", "4a02.1"]);
    expect(hd.pages).toHaveLength(2);
  });

  it("sides at different schemaVersions, or not .jsonl: left to git's line merge", () => {
    const theirs = base.replace('"schemaVersion":25', '"schemaVersion":26');
    expect(mergeJsonl(base, base, theirs, SPEC)).toBeUndefined();
    expect(mergeJsonl(base, "<<<", base, SPEC)).toBeUndefined();
  });
});

describe(".gitattributes (Q0011)", () => {
  it("union only for history months, the view files on the driver, tables by line", () => {
    expect(KB_GITATTRIBUTES).toContain("\n**/history/[0-9][0-9][0-9][0-9]-[0-9][0-9].jsonl merge=union\n");
    expect(KB_GITATTRIBUTES).not.toContain("\n*.jsonl merge=union\n");
    expect(KB_GITATTRIBUTES).toContain("\nschematic.jsonl merge=qixi\n");
    expect(KB_GITATTRIBUTES).toContain("\nlayout.jsonl merge=qixi\n");
    expect(KB_GITATTRIBUTES).toContain("\ntable.jsonl merge=text\n");
  });
  it("adds what's missing, keeps the person's lines, a second time changes nothing", () => {
    const mine = "*.png filter=lfs\n";
    const once = mergeGitattributes(mine);
    expect(once.startsWith(mine)).toBe(true);
    expect(mergeGitattributes(once)).toBe(once);
    expect(mergeGitattributes(undefined)).toBe(KB_GITATTRIBUTES);
  });
  it("takes out F0's first version's `*.jsonl merge=union` from a file Zhinü wrote, never from the person's own", () => {
    const first = "# Written by Zhinü (Qixi Q0011): …\n*.jsonl merge=union\nschematic.jsonl merge=qixi\n";
    expect(mergeGitattributes(first)).not.toMatch(/^\*\.jsonl merge=union$/m);
    expect(mergeGitattributes("*.jsonl merge=union\n")).toMatch(/^\*\.jsonl merge=union$/m);
  });
});

describe("review fixes (Q0011)", () => {
  const two = (a: Record<string, unknown>, b: Record<string, unknown>) => writeJsonl({ objects: [a as never, b as never] }, SPEC);
  const R1 = { id: "1f3a", kind: "part", ref: "R1", value: "330", at: [0, 0], prov: { by: "Ben", at: "2026-12-01T00:00:00Z" } };
  const D1 = { id: "2c9d", kind: "part", ref: "D1", value: "red" };

  it("1. different fields of one object, both stamping prov: no conflict, the later prov", () => {
    const base = two(R1, D1);
    const ours = two({ ...R1, at: [5, 5], prov: { by: "Ben", at: "2026-12-02T00:00:00Z" } }, D1);
    const theirs = two({ ...R1, value: "470", prov: { by: "Alice", at: "2026-12-03T00:00:00Z" } }, D1);
    const r = mergeJsonl(base, ours, theirs, SPEC)!;
    expect(r.conflicts).toEqual([]);
    expect(readJsonl(r.text, SPEC).objects[0]).toMatchObject({ at: [5, 5], value: "470", prov: { by: "Alice" } });
    // Only one side changed prov: that side's.
    const r2 = mergeJsonl(base, two({ ...R1, at: [5, 5], prov: { by: "Ben", at: "2026-12-02T00:00:00Z" } }, D1), two(R1, { ...D1, value: "blue" }), SPEC)!;
    expect(readJsonl(r2.text, SPEC).objects[0]!.prov).toEqual({ by: "Ben", at: "2026-12-02T00:00:00Z" });
  });

  it("1. a whole-object conflict keeps each side whole, provenance included", () => {
    const base = two(R1, D1);
    const theirs = two({ ...R1, value: "470", prov: { by: "Alice", at: "2026-12-03T00:00:00Z" } }, D1);
    const r = mergeJsonl(base, writeJsonl({ objects: [D1 as never] }, SPEC), theirs, SPEC)!;
    expect(resolveJsonlConflict(r.text, "conflict:1f3a", "theirs", SPEC)).toBe(theirs);
  });

  it("3. two branches that each merged the same third: one record, not a conflict about a conflict", () => {
    const base = two(R1, D1);
    const third = two({ ...R1, at: [9, 9] }, D1);
    const mine = two({ ...R1, at: [1, 1] }, D1);
    const a = mergeJsonl(base, mine, third, SPEC, { now: "2026-12-06T01:00:00Z" })!.text;
    const b = mergeJsonl(base, mine, third, SPEC, { now: "2026-12-06T02:00:00Z" })!.text;
    const r = mergeJsonl(mine, a, b, SPEC)!;
    expect(r.conflicts).toEqual([]);
    const recs = jsonlConflicts(r.text, SPEC);
    expect(recs.map((c) => c.id)).toEqual(["conflict:1f3a"]);
    expect(recs[0]!.fields).toHaveLength(1);
    expect(recs[0]!.at).toBe("2026-12-06T02:00:00Z");
    // Decided on one branch, untouched on the other: decided.
    const decided = resolveJsonlConflict(a, "conflict:1f3a", "theirs", SPEC);
    const r2 = mergeJsonl(a, decided, a, SPEC)!;
    expect(jsonlConflicts(r2.text, SPEC)).toEqual([]);
  });

  it("7. history merge keeps an id on two different lines, and unreadable lines", () => {
    const base = "";
    const ours = '{"id":"2026-12-01T00:00:00Z-aaaa","by":"Ben"}\nnot json\n';
    const theirs = '{"id":"2026-12-01T00:00:00Z-aaaa","by":"Alice"}\n';
    const m = mergeHistory(base, ours, theirs);
    expect(m.split("\n").filter(Boolean)).toHaveLength(3);
    expect(readHistory([m]).clashes).toEqual(["2026-12-01T00:00:00Z-aaaa"]);
    expect(readHistory([m]).bad).toEqual(["not json"]);
  });

  it("9. a conflict record's field order applies only on conflict lines", () => {
    expect(canonicalLine({ id: "x", kind: "part", fields: [{ theirs: 1, path: 2 }] })).toBe('{"id":"x","kind":"part","fields":[{"path":2,"theirs":1}]}');
    expect(canonicalLine({ id: "x", kind: "part", fields: [{ theirs: 1, ours: 2, base: 3 }] })).toBe('{"id":"x","kind":"part","fields":[{"base":3,"ours":2,"theirs":1}]}');
  });

  it("10. a __proto__ key stays an ordinary field through defaults, merge and resolve", () => {
    const line = '{"id":"p","kind":"x","__proto__":{"polluted":true},"v":1}\n';
    const doc = readJsonl(line, SPEC, { fill: true });
    expect(Object.getPrototypeOf(doc.objects[0])).toBe(Object.prototype);
    expect(writeJsonl(doc, SPEC)).toBe(line);
    const r = mergeJsonl(line, line.replace('"v":1', '"v":2'), line.replace("true", "false"), SPEC)!;
    expect(r.text).toBe('{"id":"p","kind":"x","__proto__":{"polluted":false},"v":2}\n');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});
