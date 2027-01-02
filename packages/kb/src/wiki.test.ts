/**
 * The Knowledge wiki's pages (Qixi Q0043, batch 38 b6): indexes, subject pages, backlinks, probes read live, Talk,
 * History, Page information, search, the Markdown export, and how quick a page is. A small made-up cell shaped like
 * ecc83-ladder's records (no numbers of its own: the probe's value comes from its "run").
 */
import { describe, expect, it } from "vitest";
import type { KnowledgeNode } from "./knowledge.ts";
import { indexItems, levelOf, probeReading, verdictsOf, wikiExport, wikiHistory, wikiIndex, wikiInfo, wikiNav, wikiPage, wikiSearch, wikiTalk, type WikiBlock, type WikiInline, type WikiSource } from "./wiki.ts";

const R3 = "00000000-0000-0000-0000-0000000000r3";
const C2 = "00000000-0000-0000-0000-0000000000c2";
const P2 = "00000000-0000-0000-0000-0000000000p2";
const ai = (why: string, extra: Record<string, unknown> = {}) => ({ by: "claude-opus-5-5", for: "Ben", at: "2026-12-15T22:57:20.000Z", why, agent: { id: "x", provider: "anthropic (cloud)" }, ...extra });

const nodes: KnowledgeNode[] = [
  { id: "ov", kind: "overview", text: "x", purpose: "Couples the stage's output to P2 without DC.", how: "C2 passes the signal to Net-(P2-P1); R3 holds it at 0 V DC.", limits: "No B+ is given.", prov: ai("layer 0") } as KnowledgeNode,
  { id: "role-r3", kind: "role", about: [{ subject: `part:${R3}`, alias: "R3" }], text: "Output reference resistor from P2.1 to ground: holds C2's output side at 0 V DC.", block: "Output coupling", prov: { ...ai("layer 1"), ver: { history: [{ at: "2026-12-15T23:08:20.000Z", by: "claude-sonnet-5-5", how: "re-derived", kind: "model", level: "disputed", note: "can't tell: no netlist" }] } } } as KnowledgeNode,
  { id: "g-out", kind: "group", title: "Output coupling", function: "output coupling", about: [{ subject: `part:${C2}`, alias: "C2" }, { subject: `part:${R3}`, alias: "R3" }, { subject: `part:${P2}`, alias: "P2" }], text: "C2 takes the signal off without DC; R3 holds the output at ground.", prov: ai("layer 2") } as KnowledgeNode,
  { id: "ch-audio", kind: "chain", title: "Audio: C2 to OUT", chain: "signal", about: [{ subject: `part:${C2}`, alias: "C2" }, { subject: `net:${C2}.1`, alias: "Net-(P2-P1)" }, { subject: `part:${R3}`, alias: "R3" }], text: "The signal through C2 to P2.", path: [{ alias: "C2", part: C2, in: "2", out: "1" }, { alias: "Net-(P2-P1)", net: `${C2}.1` }, { alias: "P2.1", pin: `${P2}.1` }], side: [{ alias: "R3", at: 1, part: R3, pin: "1" }], stages: [{ id: "s1", name: "output coupling", text: "C2 passes the signal; R3 holds 0 V DC.", from: 0, to: 2 }], prov: ai("layer 3") } as KnowledgeNode,
  { id: "eq", kind: "equation", text: "Low-frequency corner of the output coupling.", about: [{ subject: "group:g-out", alias: "Output coupling" }], equation: { latex: "f = \\frac{1}{2\\pi R_3 C_2}", where: { R_3: "R3 (100K)", C_2: "C2 (680nF)" }, assumptions: ["nothing loads P2.1 beyond R3"], model: "ideal" }, prov: ai("layer 1") } as KnowledgeNode,
  { id: "pr1", kind: "probe", about: [{ subject: `net:${C2}.1`, alias: "Net-(P2-P1)" }], text: "Corner at P2.1.", probe: { quantity: "-3 dB frequency", unit: "Hz", condition: "C2 into R3", source: { run: "ce282257-0000-0000-0000-000000000000", measure: "f3db" } }, prov: ai("layer 4") } as KnowledgeNode,
  { id: "pr2", kind: "probe", about: [{ subject: `net:${C2}.1`, alias: "Net-(P2-P1)" }], text: "Powered DC at P2.1.", probe: { quantity: "DC voltage", unit: "V", condition: "Powered" }, prov: ai("layer 4") } as KnowledgeNode,
  { id: "fmea:R3.short", kind: "failure-mode", about: [{ subject: `part:${R3}`, alias: "R3" }, { subject: "chain:ch-audio" }], mode: "resistor.short", stages: [{ chain: "ch-audio", name: "Audio: output coupling", stage: "s1" }], severity: 7, effectText: "OUT shorted to ground: no output.", detect: "Power off, P2.1 to GND reads near 0.", text: "R3: Shorted across", prov: ai("layer 5") } as KnowledgeNode,
  { id: "fmea:R3.open", kind: "failure-mode", about: [{ subject: `part:${R3}`, alias: "R3" }], mode: "resistor.open", text: "R3: open", prov: ai("layer 5") } as KnowledgeNode,
  { id: "n1", kind: "note", text: "Missing: no B+ value, so no powered reading.", prov: ai("layer 4") } as KnowledgeNode,
  { id: "t1", kind: "talk", page: `part:${R3}`, title: "Is R3 really 100K?", text: "The BOM says 100K; worth a check.", record: "role-r3", prov: { by: "Ben", at: "2026-12-16T01:00:00.000Z" } } as KnowledgeNode,
  { id: "t1r", kind: "talk-reply", page: `part:${R3}`, topic: "t1", text: "It is 100K on the schematic.", prov: ai("reply") } as KnowledgeNode,
];

const source = (extra: Partial<WikiSource> = {}): WikiSource => ({
  dir: "projects/demo/coupler",
  name: "coupler",
  kind: "project",
  nodes,
  history: [
    { record: "role-r3", recordKind: "role", change: "written", by: "claude-opus-5-5", at: "2026-12-15T22:57:20.000Z", why: "layer 1", after: nodes[1]!, id: "h1" },
    { record: "role-r3", recordKind: "role", change: "edited", by: "Ben", at: "2026-12-16T02:00:00.000Z", why: "clearer", after: { ...nodes[1]!, text: "Holds the output at 0 V DC." }, id: "h2" },
  ],
  netlist: {
    parts: [
      { ref: "C2", value: "680nF", libId: "demo:C", ids: [C2], pins: [{ pin: "1", name: "", net: "Net-(P2-P1)" }, { pin: "2", name: "", net: "Net-(U1A-K)" }] },
      { ref: "R3", value: "100K", libId: "demo:R", footprint: "R_Axial", ids: [R3], pins: [{ pin: "1", name: "", net: "Net-(P2-P1)" }, { pin: "2", name: "", net: "GND" }] },
      { ref: "P2", value: "OUT", libId: "demo:CONN_2", ids: [P2], pins: [{ pin: "1", name: "P1", net: "Net-(P2-P1)" }, { pin: "2", name: "PM", net: "GND" }], datasheet: "https://example.invalid/conn.pdf" },
    ],
    nets: [{ name: "Net-(P2-P1)", power: false, pins: ["C2.1", "R3.1", "P2.1"] }, { name: "Net-(U1A-K)", power: false, pins: ["C2.2"] }, { name: "GND", power: true, pins: ["R3.2", "P2.2"] }],
  },
  runs: { "ce282257-0000-0000-0000-000000000000": "2026-12-15_22-53-15-6" },
  live: { pr1: { value: "2.342", run: "2026-12-15_22-53-15-6" } },
  ...extra,
});

/** All the text of a page's blocks, links as their words. */
const words = (xs: WikiInline[]) => xs.map((x) => (typeof x === "string" ? x : x.text)).join("");
const textOf = (blocks: WikiBlock[]): string =>
  blocks.map((b) => ("h" in b ? `# ${b.h}` : "p" in b ? words(b.p) : "list" in b ? b.list.map(words).join(" / ") : "table" in b ? b.table.rows.map((r) => r.map(words).join(" | ")).join(" / ") : "math" in b ? b.math : "items" in b ? b.items.map((i) => i.title).join(", ") : "")).join("\n");
const links = (blocks: WikiBlock[]): string[] => blocks.flatMap((b) => ("p" in b ? b.p : "list" in b ? b.list.flat() : "table" in b ? b.table.rows.flat(2) : [])).flatMap((x) => (typeof x === "string" ? [] : [x.to]));

describe("the Knowledge wiki (Q0043)", () => {
  it("lists the indexes the cell has, with counts; Home first", () => {
    const ix = wikiIndex(source());
    const nav = wikiNav(ix);
    expect(nav[0]).toEqual({ key: "home", label: "Home" });
    const count = Object.fromEntries(nav.map((n) => [n.key, n.count]));
    expect(count).toMatchObject({ parts: 3, nets: 2, groups: 1, chains: 1, equations: 1, probes: 2, fmea: 2, notes: 1 });
    // A mechanical layer the cell doesn't have isn't listed.
    expect(nav.map((n) => n.key)).not.toContain("features");
  });

  it("Home: purpose, how it works, limits from the overview; an infobox by code; Contents", () => {
    const home = wikiPage(wikiIndex(source()), "home");
    const t = textOf(home.blocks);
    expect(t).toContain("# Purpose");
    expect(t).toContain("Couples the stage's output to P2 without DC.");
    expect(t).toContain("# How it works");
    expect(t).toContain("# Limits and assumptions");
    expect(t).toContain("Missing: no B+ value");
    expect(t).toContain("# Contents");
    // Prose links the parts and nets it names.
    expect(links(home.blocks)).toEqual(expect.arrayContaining([`part:${C2}`, "net:Net-(P2-P1)"]));
    const rows = home.infobox!.rows;
    expect(rows).toContainEqual({ label: "Parts", value: ["3"] });
    // Inputs aren't in the overview: "not given", never made up.
    expect(rows).toContainEqual({ label: "Inputs", value: ["not given"], missing: true });
    // A figure only from a probe with a reading (live from its run).
    expect(rows).toContainEqual({ label: "-3 dB frequency", value: ["2.342 Hz"] });
    expect(home.infobox!.pills.map((p) => p.label)).toEqual(["Schematic", "Open run ce282257"]);
  });

  it("a part's page: its role as prose, its probes, failure modes in words, see also; infobox with In Qixi", () => {
    const ix = wikiIndex(source());
    const r3 = wikiPage(ix, `part:${R3}`);
    expect(r3.title).toBe("R3");
    expect(words(r3.lede!)).toBe("100K resistor in Output coupling, on Audio: C2 to OUT (stage 1).");
    const t = textOf(r3.blocks);
    expect(t).toContain("Output reference resistor");
    expect(t).toContain("# Failure modes");
    expect(t).toContain("If R3 is shorted: OUT shorted to ground: no output.");
    expect(t).toContain("The other 1 mode (open) is simulated but not judged yet.");
    expect(t).toContain("# See also");
    const ib = r3.infobox!;
    expect(ib.rows).toContainEqual({ label: "Value", value: ["100K"] });
    // R3 has no Datasheet field: the row says none, and there is no Datasheet pill.
    expect(ib.rows).toContainEqual({ label: "Datasheet", value: ["none"], missing: true });
    expect(ib.pills.map((p) => p.label)).toEqual(["Show on schematic"]);
    expect(ib.pills[0]!.do).toEqual({ act: "show", refs: ["R3"], ids: [R3] });
    // P2 has one: its pill is there.
    expect(wikiPage(ix, `part:${P2}`).infobox!.pills.map((p) => p.label)).toContain("Datasheet");
    // History, Talk and Page information see the records about R3 (backlinks).
    expect(r3.records).toEqual(expect.arrayContaining(["role-r3", "g-out", "ch-audio", "fmea:R3.short", "fmea:R3.open"]));
  });

  it("a net, a group, a chain and an equation have pages; links resolve", () => {
    const ix = wikiIndex(source());
    const net = wikiPage(ix, "net:Net-(P2-P1)");
    expect(net.infobox!.rows.find((r) => "label" in r && r.label === "Pins")).toBeTruthy();
    expect(textOf(net.blocks)).toContain("2.342 Hz");
    const chain = wikiPage(ix, "chain:ch-audio");
    expect(textOf(chain.blocks)).toContain("# 1. Output coupling");
    expect(chain.infobox!.pills.map((p) => p.label)).toEqual(["Show on schematic", "Walk through"]);
    const eq = wikiPage(ix, "equation:eq");
    expect(eq.blocks.some((b) => "math" in b)).toBe(true);
    // The list says that the line is TeX, so a window can draw it there too.
    expect(wikiPage(ix, "equations").blocks.flatMap((b) => ("items" in b ? b.items : []))).toMatchObject([{ line: "f = \\frac{1}{2\\pi R_3 C_2}", math: true }]);
    // Values read from the schematic, not the record's copy.
    expect(textOf(eq.blocks)).toContain("= 100K");
    const g = wikiPage(ix, "group:g-out");
    expect(textOf(g.blocks)).toContain("C2 takes the signal");
    // Every link on every page goes to a page that exists (or acts).
    for (const key of ["home", `part:${R3}`, "chain:ch-audio", "group:g-out", "net:Net-(P2-P1)"]) {
      for (const to of links(wikiPage(ix, key).blocks)) {
        if (/^(run|datasheet|wiki):/.test(to)) continue;
        expect(wikiPage(ix, to).title, `${key} → ${to}`).not.toBe("coupler");
      }
    }
  });

  it("a group's page says what each member is for, the net of a one-pin part, and the group's own notes", () => {
    const src = JSON.parse(JSON.stringify(source())) as ReturnType<typeof source>;
    const out = src.netlist!.nets[0]!;
    src.netlist!.parts.push({ ids: ["tp-1"], ref: "TP10", value: "LOOP-EX1", pins: [{ pin: "1", net: out.name }] } as never, { ids: ["tp-2"], ref: "TP2", value: "LOOP-EX1", pins: [] } as never);
    const add = (n: object) => (src.nodes as object[]).push(n);
    add({ id: "g-tp", kind: "group", title: "Test points", about: [{ subject: "part:tp-1", alias: "TP10" }, { subject: "part:tp-2", alias: "TP2" }] });
    add({ id: "r-tp", kind: "role", text: "The clean wave.", about: [{ subject: "part:tp-1", alias: "TP10" }] });
    add({ id: "n-tp", kind: "note", text: "Ground clips are short.", about: [{ subject: "group:g-tp", alias: "Test points" }] });
    const ix = wikiIndex(src), page = wikiPage(ix, "group:g-tp");
    const table = page.blocks.find((b) => "table" in b) as { table: { head: string[]; rows: unknown[][] } };
    expect(table.table.head).toEqual(["Member", "Net", "What it does"]);
    expect(JSON.stringify(table.table.rows[0])).toContain("TP2"); // TP2 before TP10
    expect(JSON.stringify(table.table.rows[0])).toContain("No role is written yet.");
    expect(JSON.stringify(table.table.rows[1])).toContain(out.name);
    expect(JSON.stringify(table.table.rows[1])).toContain("The clean wave.");
    expect(JSON.stringify(page.blocks)).toContain("Ground clips are short.");
  });

  it("indexes: descriptive ones as items (List or Tiles), probes and FMEA as tables", () => {
    const ix = wikiIndex(source());
    const parts = indexItems(ix, "parts");
    expect(parts.map((p) => p.title)).toEqual(["C2 · 680nF", "P2 · OUT", "R3 · 100K"]);
    expect(parts.find((p) => p.title.startsWith("R3"))).toMatchObject({ line: "Output reference resistor from P2.1 to ground: holds C2's output side at 0 V DC.", facts: "Output coupling · 2 failure modes" });
    expect(wikiPage(ix, "parts").index).toEqual({ mode: "items" });
    const probes = wikiPage(ix, "probes");
    expect(probes.index).toEqual({ mode: "table" });
    const table = probes.blocks.find((b) => "table" in b) as Extract<WikiBlock, { table: unknown }>;
    expect(table.table.head).toEqual(["Where", "Condition", "Reading", "From"]);
    expect(table.table.rows.map((r) => words(r[2]!))).toEqual(["2.342 Hz", "Missing: no value from its source yet"]);
    const fmea = wikiPage(ix, "fmea").blocks.find((b) => "table" in b) as Extract<WikiBlock, { table: unknown }>;
    // Judged rows first.
    expect(words(fmea.table.rows[0]![4]!)).toBe("7");
  });

  it("probes: live from the run, out of date when the run is older than the design, Missing without a source", () => {
    const ix = wikiIndex(source({ live: { pr1: { value: "2.342", outOfDate: true } } }));
    expect(probeReading(ix, ix.byId.get("pr1")!)).toMatchObject({ reading: "2.342 Hz", outOfDate: true, missing: false });
    const noRun = wikiIndex(source({ live: {}, runs: {} }));
    expect(probeReading(noRun, noRun.byId.get("pr1")!)).toMatchObject({ missing: true, reading: "Missing: run ce282257 isn't in this cell" });
    expect(probeReading(ix, ix.byId.get("pr2")!).reading).toBe("Missing: no value from its source yet");
  });

  it("Talk: topics and replies on the page, and verdicts posted by themselves", () => {
    const ix = wikiIndex(source());
    const posts = wikiTalk(ix, wikiPage(ix, `part:${R3}`));
    const topic = posts.find((p) => p.id === "t1")!;
    expect(topic).toMatchObject({ by: "Ben", model: false, title: "Is R3 really 100K?", about: { id: "role-r3" }, resolved: false });
    expect(topic.replies.map((r) => r.text)).toEqual(["It is 100K on the schematic."]);
    const auto = posts.find((p) => p.auto)!;
    expect(auto).toMatchObject({ by: "claude-sonnet-5-5", model: true, auto: "posted by Verify with another model", resolved: false });
    expect(auto.text).toContain("can't tell");
    // A reply that resolves closes it.
    const resolved = wikiIndex(source({ nodes: [...nodes, { id: "r2", kind: "talk-reply", page: `part:${R3}`, topic: auto.id, text: "Checked: it is right.", resolves: true, prov: { by: "Ben", at: "2026-12-16T03:00:00.000Z" } } as KnowledgeNode] }));
    expect(wikiTalk(resolved, wikiPage(resolved, `part:${R3}`)).find((p) => p.auto)!.resolved).toBe(true);
  });

  it("History: every change to the page's records, newest first, with the versions; Page information sums it up", () => {
    const ix = wikiIndex(source());
    const page = wikiPage(ix, `part:${R3}`);
    const h = wikiHistory(ix, page);
    expect(h[0]).toMatchObject({ id: "h2", by: "Ben", model: false, change: "edited" });
    expect(h.some((r) => r.change === "disputed" && r.by === "claude-sonnet-5-5")).toBe(true);
    expect(h.find((r) => r.id === "h1")!.after).toBeTruthy();
    const info = wikiInfo(ix, page);
    const role = info.records.find((r) => r.id === "role-r3")!;
    expect(role).toMatchObject({ writtenBy: "claude-opus-5-5", lastBy: "Ben", changes: 2, verification: "disputed by claude-sonnet-5-5 (a model)" });
    expect(info.summary).toMatch(/^5 records, all AI-written \(claude-opus-5-5\), 0 verified by a person, 1 disputed\.$/);
  });

  it("a placed library part shows the library's experience, read live; a library part's home has it under Experience", () => {
    const exp = { id: "x1", kind: "experience", text: "Its leads break if bent at the body.", seen: "unit SN-12", prov: { by: "Ben", at: "2026-12-10T00:00:00.000Z" } } as KnowledgeNode;
    const ix = wikiIndex(source({ experience: { "demo:R": { dir: "libraries/demo/R", name: "R", nodes: [exp] } } }));
    const r3 = wikiPage(ix, `part:${R3}`);
    expect(textOf(r3.blocks)).toContain("# Known from experience");
    expect(textOf(r3.blocks)).toContain("Its leads break if bent at the body. (seen unit SN-12, Ben, 2026-12-10)");
    expect(r3.infobox!.pills.map((p) => p.label)).toContain("Library page");
    const lib = wikiIndex({ dir: "libraries/demo/R", name: "R", kind: "library", readme: { description: "A resistor", manufacturer: "Acme", mpn: "R-1" }, nodes: [exp] });
    const home = wikiPage(lib, "home");
    expect(textOf(home.blocks)).toContain("# Experience");
    expect(textOf(home.blocks)).toContain("Its leads break if bent at the body.");
    expect(home.infobox!.rows).toContainEqual({ label: "Maker", value: ["Acme"] });
    expect(home.infobox!.rows).toContainEqual({ label: "Datasheet", value: ["not given"], missing: true });
    expect(wikiNav(lib).map((n) => n.key)).toContain("experience");
  });

  it("a mechanical cell: features, bodies, design intent, measurements; Show in 3D, Open sketch", () => {
    const mech = wikiIndex({
      dir: "projects/cube-pyramid/cube-pyramid", name: "cube-pyramid", kind: "project",
      nodes: [
        { id: "i1", kind: "intent", about: [{ subject: "feature:pad-4", alias: "Cube 10 mm" }], title: "Cube 10 mm: top cube is red", text: "Top cube (10 mm) is red", words: "top smallest cube red", saidBy: "Ben" } as KnowledgeNode,
        { id: "m1", kind: "measurement", about: [{ subject: "feature:pad-1" }], text: "3.40 mm between the leads", between: ["lead 1", "lead 2"] } as KnowledgeNode,
      ],
      model: { bodies: [{ id: "b", title: "Body", features: ["pad-1", "pad-4"] }], features: [{ id: "pad-1", title: "Cube 40 mm", feature: "pad", body: "b", sketch: "sk1", params: { length: 40 } }, { id: "pad-4", title: "Cube 10 mm", feature: "pad", body: "b" }], sketches: [{ id: "sk1", title: "Sketch" }] },
    });
    expect(wikiNav(mech).map((n) => n.key)).toEqual(["home", "features", "bodies", "measurements", "intent"]);
    const f = wikiPage(mech, "feature:pad-4");
    expect(textOf(f.blocks)).toContain("# Design intent");
    expect(textOf(f.blocks)).toContain("Top cube (10 mm) is red");
    expect(f.infobox!.pills[0]!.do).toEqual({ act: "show3d", subject: "feature:pad-4" });
    const f1 = wikiPage(mech, "feature:pad-1");
    expect(f1.infobox!.rows).toContainEqual({ label: "length", value: ["40"] });
    expect(f1.infobox!.pills.map((p) => p.label)).toContain("Open sketch");
    expect(textOf(f1.blocks)).toContain("# What depends on it");
    expect(textOf(wikiPage(mech, "intent:i1").blocks)).toContain("“top smallest cube red” (Ben)");
  });

  it("search finds pages by their words; the export writes linked Markdown pages", () => {
    const ix = wikiIndex(source());
    expect(wikiSearch(ix, "output coupling").map((h) => h.key)).toContain("group:g-out");
    expect(wikiSearch(ix, "R3")[0]!.key).toBe(`part:${R3}`);
    const files = wikiExport(ix);
    expect(Object.keys(files)).toEqual(expect.arrayContaining(["index.md", "parts.md", "part/R3.md", "group/Output-coupling.md", "chain/Audio-C2-to-OUT.md"]));
    expect(files["part/R3.md"]).toContain("[Output coupling](../group/Output-coupling.md)");
    expect(files["index.md"]).toContain("# coupler");
  });

  it("a page is a lookup: well under 50 ms on a 3,000-record cell (Q0043's measure)", () => {
    const many: KnowledgeNode[] = [...nodes];
    const parts: WikiSource["netlist"] = { parts: [], nets: [] };
    for (let i = 0; i < 500; i++) {
      const id = `00000000-0000-0000-0000-${String(i).padStart(12, "0")}`;
      parts.parts.push({ ref: `R${100 + i}`, value: "1k", libId: "demo:R", ids: [id], pins: [{ pin: "1", name: "", net: `N${i}` }, { pin: "2", name: "", net: "GND" }] });
      parts.nets.push({ name: `N${i}`, power: false, pins: [`R${100 + i}.1`] });
      many.push({ id: `role-${i}`, kind: "role", about: [{ subject: `part:${id}`, alias: `R${100 + i}` }], text: `Made-up test record ${i}: a resistor on N${i}.` } as KnowledgeNode);
      for (const m of ["open", "short", "drift", "cold"]) many.push({ id: `fmea:R${100 + i}.${m}`, kind: "failure-mode", about: [{ subject: `part:${id}`, alias: `R${100 + i}` }], mode: `resistor.${m}`, text: `made-up ${m}` } as KnowledgeNode);
      many.push({ id: `note-${i}`, kind: "note", about: [{ subject: `net:${id}.1`, alias: `N${i}` }], text: `Made-up note ${i}.` } as KnowledgeNode);
    }
    expect(many.length).toBeGreaterThan(3000);
    const ix = wikiIndex(source({ nodes: many, netlist: { parts: [...source().netlist!.parts, ...parts.parts], nets: [...source().netlist!.nets, ...parts.nets] } }));
    const keys = ["home", "parts", "fmea", `part:${R3}`, "part:00000000-0000-0000-0000-000000000250", "net:N250", "chain:ch-audio"];
    for (const k of keys) wikiPage(ix, k); // warm
    for (const k of keys) {
      const t0 = Date.now();
      wikiPage(ix, k);
      expect(Date.now() - t0, k).toBeLessThan(50);
    }
  });
});

describe("verdicts: a person's has no kind, a model's says so (batch 38 b9 fix)", () => {
  const node = (history: unknown[]) => ({ id: "f1", kind: "role", text: "x", prov: { ver: { history } } }) as unknown as KnowledgeNode;
  it("a person's dispute after a model's verify settles the record as the person's", () => {
    // As packages/core/src/provenance.ts writes them: the person's with no kind, the model's with kind "model".
    const n = node([{ level: "verified", by: "second-model", kind: "model", at: "2026-12-16T01:00:00Z" }, { level: "disputed", by: "Ben", at: "2026-12-16T01:05:00Z" }]);
    expect(verdictsOf(n).map((v) => v.who)).toEqual(["model", "person"]);
    expect(levelOf(n)).toEqual({ level: "disputed", by: "Ben", who: "person" });
  });
});

describe("what the card had is on the page (Qixi Q0047, fixK9)", () => {
  const UA = "00000000-0000-0000-0000-00000000u1-a";
  const UB = "00000000-0000-0000-0000-00000000u1-b";
  const rowText = (p: ReturnType<typeof wikiPage>) => (p.infobox?.rows ?? []).map((r) => ("section" in r ? `## ${r.section}` : `${r.label}: ${words(r.value)}`));
  const twin = () => source({
    nodes: [
      ...nodes,
      { id: "role-u1b", kind: "role", about: [{ subject: `part:${UB}`, alias: "U1" }], text: "The second triode drives the output.", prov: ai("unit B") } as KnowledgeNode,
      { id: "pin-u1b", kind: "note", about: [{ subject: `pin:${UB}.6`, alias: "U1.6" }], text: "Pin 6 is the second plate.", prov: ai("pin") } as KnowledgeNode,
    ],
    netlist: { parts: [{ ref: "U1", value: "ECC83", libId: "demo:ECC83", ids: [UA, UB], pins: [{ pin: "1", name: "A", net: "" }, { pin: "6", name: "A", net: "" }], made: { by: "Ben", at: "2026-12-01T10:00:00Z", why: "the preamp", changedBy: "claude-opus-5-5", changedAt: "2026-12-02T11:00:00Z", verification: "verified by Ben" } }], nets: [] },
  });

  it("a fact on any unit or its pins is on the part's one page, whichever unit's uuid opens it", () => {
    const ix = wikiIndex(twin());
    for (const key of [`part:${UA}`, `part:${UB}`]) {
      const page = wikiPage(ix, key);
      expect(page.key).toBe(`part:${UA}`);
      expect(page.records).toEqual(expect.arrayContaining(["role-u1b", "pin-u1b"]));
      expect(textOf(page.blocks)).toContain("The second triode drives the output.");
    }
  });

  it("a part's own history (made, why, changed, verified) is in its infobox", () => {
    const page = wikiPage(wikiIndex(twin()), `part:${UA}`);
    expect(rowText(page)).toEqual(expect.arrayContaining(["## History", "Made by: Ben, 2026-12-01 10:00", "Why: the preamp", "Changed by: claude-opus-5-5, 2026-12-02 11:00", "Verification: verified by Ben"]));
  });

  it("a feature's reasons, decisions and who made it; a face's maker", () => {
    const model = {
      features: [{ id: "f1", title: "Pocket", feature: "pocket", body: "b1", made: { by: "claude-opus-5-5", at: "2026-12-03T09:00:00Z", verification: "unverified" }, reasons: [{ text: "to save material", by: "claude-opus-5-5", at: "2026-12-03T09:00:00Z", action: "add", proposed: true }] }],
      faces: [{ id: "ref-1", name: "Floor", body: "b1", feature: "f1", made: { by: "Ben" } }],
      bodies: [{ id: "b1", title: "Base", features: ["f1"] }],
    };
    const ix = wikiIndex(source({ model, nodes: [...nodes, { id: "d1", kind: "decision", about: [{ subject: "feature:f1" }], text: "A pocket, not a shell: the lid sits on the rim.", prov: { by: "Ben" } } as KnowledgeNode] }));
    const f = wikiPage(ix, "feature:f1");
    const t = textOf(f.blocks);
    expect(t).toContain("# Reasons with its changes");
    expect(t).toContain("Made: to save material (claude-opus-5-5, 2026-12-03, proposed)");
    expect(t).toContain("# Decisions and notes");
    expect(t).toContain("A pocket, not a shell");
    expect(rowText(f)).toEqual(expect.arrayContaining(["## History", "Made by: claude-opus-5-5, 2026-12-03 09:00", "Verification: unverified"]));
    expect(rowText(wikiPage(ix, "face:ref-1"))).toEqual(expect.arrayContaining(["Made by: Ben"]));
  });

  it("an old record's one-level verification says whether a model or a person gave it", () => {
    const n = (by: string) => ({ id: "x", kind: "role", text: "x", prov: { verification: { level: "verified", by } } }) as unknown as KnowledgeNode;
    expect(levelOf(n("Ben"))).toEqual({ level: "verified", by: "Ben", who: "person" });
    expect(levelOf(n("claude-sonnet-5-5"))).toEqual({ level: "verified", by: "claude-sonnet-5-5", who: "model" });
  });
});
