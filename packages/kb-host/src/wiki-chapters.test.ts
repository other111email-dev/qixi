/** The Datasheet window's page and a library part's Knowledge (Qixi Q0597), on made-up parts: nothing here is a real part's. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { inDatasheet, type PartCircuit, partCircuit, showsTarget, usedInProblem, wikiIndex, wikiMarkdown, wikiNav, wikiPage, wikiSearch, type WikiBlock, type WikiPage, type WikiSource } from "@zhinu/kb";

const fixture = (f: string) => readFileSync(join(import.meta.dirname, "../../../fixtures/registers", f), "utf8");
const lines = (...xs: object[]) => `${xs.map((x) => JSON.stringify(x)).join("\n")}\n`;
const by = { kind: "agent", id: "m", at: "2027-01-01T00:00:00.000Z" };
const claim = (id: string, quantity: string, more: object) => ({ kind: "claim", id, by, from: { page: 7, source: "s1" }, quantity, ...more });
const datasheet = (...more: object[]) => lines(
  { kind: "datasheet", schemaVersion: 5, id: "datasheet:QX-AMP", aliases: ["QX-AMP"], packages: ["SO-3"], part: { mpn: "QX-AMP", manufacturer: "Made Up Semiconductor", description: "An amplifier that doesn't exist" }, partClass: "opamp", sources: [{ id: "s1", name: "qx-amp.pdf", url: "https://example.invalid/qx-amp.pdf" }] },
  { kind: "claim", id: "p1", by, from: { page: 2, source: "s1" }, quantity: "pin", pin: { name: "~{WP}/OUT", description: "Output", type: "output", numbers: { "SO-3": "1" } } },
  claim("c1", "supply_voltage", { at: { rating: "absolute maximum" }, max: "44", unit: "V", printed: { name: "Supply voltage", symbol: "VS", unit: "V" } }),
  claim("c2", "supply_voltage", { at: { rating: "recommended" }, min: "5", max: "33", unit: "V", printed: { name: "Supply voltage", symbol: "VS", unit: "V" } }),
  { kind: "issue", id: "i1", about: ["c2"], at: by.at, by, status: "open", type: "contradicts", text: "The table and the figure disagree." },
  ...more,
);
const part = (chapters: WikiSource["chapters"], nodes: WikiSource["nodes"] = []): WikiSource => ({ dir: "libraries/made-up/QX-AMP", name: "QX-AMP", kind: "library", readme: { manufacturer: "Made Up Semiconductor", mpn: "QX-AMP" }, nodes, ...(chapters ? { chapters } : {}) });
const heads = (p: WikiPage) => p.blocks.flatMap((b) => ("h" in b ? [b.h] : []));
const labels = (src: WikiSource, page?: string) => wikiNav(wikiIndex(src), page).map((n) => n.label);
const empty = (b: WikiBlock) => ("table" in b && !b.table.rows.length) || ("values" in b && !b.values.rows.length);

describe("the Datasheet window", () => {
  it("has the datasheet's own parts, no Home and no errata, and a way to Knowledge", () => {
    const src = part({ datasheet: datasheet(), errata: fixture("errata.jsonl") }), ix = wikiIndex(src), page = wikiPage(ix, "datasheet");
    expect(heads(page)).toEqual(expect.arrayContaining(["Pin configuration", "Absolute maximum ratings", "Recommended operating conditions", "Where the datasheet disagrees"]));
    const nav = labels(src, "datasheet");
    expect(nav).toContain("Pin configuration");
    expect(nav.at(-1)).toBe("Knowledge");
    for (const not of ["Home", "Experience", "Manufacturer errata"]) expect(nav).not.toContain(not);
    expect(page.blocks.filter(empty)).toEqual([]);
    expect(JSON.stringify(page.blocks)).toContain("W\u0305P\u0305/OUT"); // the bar over the whole name
  });
  it("shows key values of its kind with their page, and only those the datasheet has", () => {
    const rows = wikiPage(wikiIndex(part({ datasheet: datasheet() })), "datasheet").infobox!.rows;
    expect(JSON.stringify(rows.find((r) => "label" in r && r.label === "Supply"))).toMatch(/5 to 33 V.*p\. 7/);
    expect(JSON.stringify(rows)).not.toContain("44");
    expect(rows.some((r) => "label" in r && r.label === "Bandwidth")).toBe(false);
  });
  it("marks what is about the reading, so that a document for customers can leave it out", () => {
    const page = wikiPage(wikiIndex(part({ datasheet: datasheet() })), "datasheet");
    const disagrees = page.blocks.find((b) => "h" in b && b.h === "Where the datasheet disagrees");
    expect(disagrees).toMatchObject({ inside: true });
    expect(page.infobox!.rows.find((r) => "section" in r && r.section === "Reading")).toMatchObject({ inside: true });
    expect(page.blocks.find((b) => "h" in b && b.h === "Pin configuration")).not.toHaveProperty("inside");
  });
  it("draws registers bit by bit, says what nobody read, and sends an erratum's mark to Knowledge", () => {
    const src = part({ registers: fixture("registers.jsonl"), errata: fixture("errata.jsonl") }), ix = wikiIndex(src), page = wikiPage(ix, "datasheet");
    const regs = page.blocks.flatMap((b) => ("register" in b ? [b.register] : []));
    const cfg = regs.find((r) => r.name === "CFG")!;
    for (const r of regs) for (const row of r.strip) expect([8, 16]).toContain(row.reduce((n, b) => n + b.span, 0));
    expect(cfg.fields.find((f) => f.name === "EN")!.sets[0]!.values).toEqual([{ value: "0", text: "stopped" }, { value: "1", text: "runs" }]);
    expect(JSON.stringify(cfg)).toContain('"to":"errata#e1"');
    expect(wikiNav(ix, "datasheet").filter((n) => n.absent === "not read").map((n) => n.label)).toContain("Pin configuration");
    expect(JSON.stringify(page)).not.toMatch(/%s|~\d/);
    expect(inDatasheet("datasheet#registers")).toBe(true);
    expect(inDatasheet("errata#e1")).toBe(false);
  });
  it("shows the circuits that say they are about the part, and says what came out of a simulation", () => {
    const readme = { id: "qx-amp-gain", title: "Gain of two", description: "Twice the signal.", shows: ["made-up-qx-amp"], drawing: "application", from: { source: "s1", page: 9, figure: "Figure 3" } };
    const mine = partCircuit(readme, "made-up-qx-amp", "libraries/circuits/qx-amp-gain")!;
    expect(mine).toMatchObject({ cell: "qx-amp-gain", title: "Gain of two", drawing: "application" });
    expect(partCircuit(readme, "another", "x")).toBeUndefined();
    expect(partCircuit({ ...readme, drawing: "photo" }, "made-up-qx-amp", "x")).toBeUndefined();
    const block = { ...mine, cell: "qx-amp-inside", title: "Inside", drawing: "block-diagram" as const, picture: { light: "<svg/>", dark: "<svg/>" } };
    const show = (circuits: PartCircuit[]) => { const ix = wikiIndex(part({ datasheet: datasheet(), circuits })), page = wikiPage(ix, "datasheet"); return { page, text: wikiMarkdown(ix, page) }; };
    const { page, text } = show([mine, block]), under = (h: string) => { const i = page.blocks.findIndex((b) => "h" in b && b.h === h), rest = page.blocks.slice(i + 1); return rest.slice(0, rest.findIndex((b) => "h" in b)).flatMap((b) => ("circuits" in b ? b.circuits : [])); };
    expect(under("Application information").map((c) => c.cell)).toEqual(["qx-amp-gain"]);
    expect(under("Features and description").map((c) => c.cell)).toEqual(["qx-amp-inside"]);
    expect(JSON.stringify(under("Application information")[0]!.from)).toMatch(/Figure 3.*p\. 9/);
    expect(text).toContain("Gain of two (cell qx-amp-gain): Twice the signal. Not simulated.");
    expect(text).not.toContain("<svg");
    expect(show([{ ...mine, simulated: "1 V in gives 2 V out." }]).text).toContain("Simulated: 1 V in gives 2 V out.");
  });
  it("knows where a block of a diagram leads", () => {
    expect(showsTarget("made-up-qx-amp/datasheet#pins")).toEqual({ cell: "made-up-qx-amp", page: "datasheet#pins" });
    for (const no of [undefined, "", "pins", "https://example.invalid/datasheet", "a/b/datasheet#x", "a/home"]) expect(showsTarget(no)).toBeUndefined();
  });
  it("keeps a usual chapter that is missing, and tells not read from not given and left out", () => {
    const absent = (src: string) => Object.fromEntries(wikiNav(wikiIndex(part({ datasheet: src })), "datasheet").filter((n) => n.absent).map((n) => [n.label, n.absent]));
    expect(absent(datasheet())["Ordering information"]).toBe("not read");
    const line = (id: string, more: object) => ({ kind: "inventory", id, by, what: "page", name: id, from: { source: "s1", page: 1 }, ...more });
    const whole = datasheet().replace('"id":"s1"', '"id":"s1","pages":3').replace('"pages":3,"pages"', '"pages"');
    const pages = (JSON.parse(whole.split("\n")[0]!) as { sources: { pages: number }[] }).sources[0]!.pages;
    const all = `${whole}${lines(line("all", { taken: "no", why: "nothing else", pages: Array.from({ length: pages }, (_, i) => i + 1) }), line("reels", { taken: "skipped", why: "reels", chapter: "package", pages: [2, 3] }))}`;
    expect(absent(all)).toMatchObject({ "Ordering information": "not given", "Package and packaging": "left out" });
    const text = wikiMarkdown(wikiIndex(part({ datasheet: all })), wikiPage(wikiIndex(part({ datasheet: all })), "datasheet"));
    expect(text).toMatch(/## Not given by the maker[\s\S]*Ordering information/);
    expect(text).toMatch(/Not read on purpose: reels/);
    expect(absent(all)).not.toHaveProperty("Serial interface"); // not usual for an op amp: never mentioned
  });
  it("shows what doesn't fit yet, what a value belongs to, and a value the maker doesn't give", () => {
    const src = datasheet(claim("c8", "erase_time", { max: "3", unit: "ms", of: ["reg:TIM.CFG"] }), claim("c9", "slew_rate", { value: "not stated" }), { kind: "misfit", id: "m1", by, title: "A made-up fact", text: "It glows.", lacks: "other", from: { source: "s1", page: 3 } });
    const ix = wikiIndex(part({ datasheet: src, registers: fixture("registers.jsonl") })), text = wikiMarkdown(ix, wikiPage(ix, "datasheet"));
    expect(text).toContain("It glows.");
    expect(text).not.toContain("not stated");
    expect(JSON.stringify(wikiPage(ix, "datasheet").blocks)).toContain('{"to":"#TIM.CFG","text":"TIM.CFG"}');
  });
  it("is a plain word where nobody read the datasheet, and a broken file doesn't take the page down", () => {
    expect(wikiPage(wikiIndex(part(undefined)), "datasheet").missing).toBe(true);
    expect(labels(part(undefined))).not.toContain("Datasheet");
    expect(() => wikiPage(wikiIndex(part({ datasheet: "{not json\n" })), "datasheet")).not.toThrow();
  });
  it("gives agents the same as text", () => {
    const ix = wikiIndex(part({ datasheet: datasheet(), registers: fixture("registers.jsonl") })), text = wikiMarkdown(ix, wikiPage(ix, "datasheet"));
    expect(text).toContain("## Register map");
    expect(text).toContain("Supply voltage");
  });
});

describe("a library part's Knowledge", () => {
  it("keeps its empty chapters with one honest line, and tells not looked from found none", () => {
    const home = (nodes: WikiSource["nodes"] = []) => wikiMarkdown(wikiIndex(part({ datasheet: datasheet() }, nodes)), wikiPage(wikiIndex(part({ datasheet: datasheet() }, nodes)), "home"));
    for (const h of ["Applications", "Open-source designs", "Known issues", "Manufacturer errata", "Experience"]) expect(home()).toContain(`## ${h}`);
    expect(home()).toContain("Nobody has looked yet.");
    const looked = home([{ id: "ov", kind: "overview", text: "x", purpose: "Nothing real.", how: "It is made up.", looked: { errata: "2027-01-01" }, prov: { by: "m", at: by.at } } as never]);
    expect(looked).toContain("The maker has published none (looked on 2027-01-01).");
    expect(looked).toContain("It is made up.");
  });
  it("shows a trouble with its source and how sure it is, apart from the maker's errata", () => {
    const report = { kind: "erratum", id: "t1", about: ["part"], holdsFor: "unknown", when: "Two stand side by side", text: "They hum.", workaround: { helps: "yes", text: "Move one." }, source: [{ report: "A made-up forum, 2026", url: "https://example.invalid/t/1", sure: "opinion", opened: "2027-01-01" }] };
    const ix = wikiIndex(part({ errata: `${fixture("errata.jsonl").trimEnd()}\n${JSON.stringify(report)}\n` }));
    const nav = wikiNav(ix);
    expect(nav.find((n) => n.label === "Manufacturer errata")?.count).toBe(3);
    const text = wikiMarkdown(ix, wikiPage(ix, "home"));
    expect(text.slice(text.indexOf("## Known issues"), text.indexOf("## Manufacturer errata"))).toMatch(/They hum\.[\s\S]*Move one\./);
  });
  it("searches each window on its own", () => {
    const ix = wikiIndex(part({ datasheet: datasheet(), registers: fixture("registers.jsonl"), errata: fixture("errata.jsonl") }));
    const sheet = wikiSearch(ix, "supply", 30, "datasheet");
    expect(sheet.length).toBeGreaterThan(0);
    for (const h of sheet) expect(inDatasheet(h.key)).toBe(true);
    for (const h of wikiSearch(ix, "supply", 30, "home")) expect(inDatasheet(h.key)).toBe(false);
  });
  const sha = "0123456789abcdef0123456789abcdef01234567";
  const use = (more: object = {}) => ({ id: "u1", kind: "used-in", project: "A made-up synthesizer", url: "https://example.invalid/a/b", what: "A synthesizer", opened: "2027-01-01", prov: { by: "m", at: by.at }, ...more });
  it("lists the projects that use it, here and in a project's cell, and says when no schematic was seen", () => {
    const text = (kind: "library" | "project", node: object) => { const ix = wikiIndex({ ...part(undefined, [node as never]), kind }); return wikiMarkdown(ix, wikiPage(ix, "home")); };
    for (const kind of ["library", "project"] as const) {
      expect(text(kind, use({ role: "Buffers a voltage", schematic: `https://example.invalid/a/b/blob/${sha}/x.kicad_sch` }))).toMatch(/## Open-source designs[\s\S]*A made-up synthesizer[\s\S]*Buffers a voltage/);
      expect(text(kind, use())).toContain("Not seen in a schematic.");
    }
    expect(text("library", use({ schematic: "https://example.invalid/a/b/blob/main/x.kicad_sch" }))).toContain("not to a branch");
  });
  it("takes such a record only with its address, its day and a schematic fixed to a commit", () => {
    expect(usedInProblem(use())).toBeUndefined();
    for (const wrong of [{ url: "a/b" }, { opened: "yesterday" }, { schematic: "https://example.invalid/a/b/blob/HEAD/x" }, { role: "" }, { what: undefined }]) expect(usedInProblem(use(wrong))).toBeTruthy();
  });
});
