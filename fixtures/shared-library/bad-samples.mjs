// Planted bad parts, one per refusal (CC0-1.0): each changes a copy of tools/sample (one made-up part) in memory, never on disk.
// The expected rule is what checkLibrary must give. Used by tools/test.mjs, and by Qixi's own tests of its copy.
const enc = new TextEncoder(), dec = new TextDecoder();
const P = "LDR-EX1", ENTRY = `${P}/views/models/fitted/entry.json`, LIB = `${P}/views/models/fitted/fitted.lib`;
const SYM = `${P}/views/symbol/symbol.json`, FP = `${P}/views/layout/footprint.json`, DS = `${P}/views/datasheet/datasheet.jsonl`;
const STEP = `${P}/views/3d/imported/${P}-3d.step`, R = `${P}/README.md`;

const file = (path, content, more = {}) => {
  const b = typeof content === "string" ? enc.encode(content) : content;
  return { path, type: "file", size: b.length, read: () => b, ...more };
};
const add = (path, content = "x", more) => (l) => [...l, file(path, content, more)];
const edit = (path, fn) => (l) => {
  let hit = false;
  const out = l.map((e) => {
    if (e.path !== path) return e;
    const was = dec.decode(e.read()), now = fn(was);
    hit = now !== was;
    return file(path, now);
  });
  if (!hit) throw new Error(`the sample changes nothing in ${path}`);
  return out;
};
const json = (path, fn) => edit(path, (t) => {
  const o = JSON.parse(t);
  fn(o);
  return JSON.stringify(o, null, 2);
});
export const header = (fn) => edit(DS, (t) => {
  const [a, ...rest] = t.split("\n"), o = JSON.parse(a);
  fn(o);
  return [JSON.stringify(o), ...rest].join("\n");
});
/** The first claim of the datasheet changed. */
const claim = (fn) => edit(DS, (t) => {
  const lines = t.split("\n"), i = lines.findIndex((l) => l.includes('"kind":"claim"') || l.includes('"kind": "claim"')), o = JSON.parse(lines[i]);
  fn(o);
  lines[i] = JSON.stringify(o);
  return lines.join("\n");
});
/** One more line in the datasheet. */
const more = (line) => edit(DS, (t) => `${t}${line}\n`);
/** One record of the datasheet changed. */
export const record = (id, fn) => edit(DS, (t) => t.split("\n").map((l) => {
  if (!l || JSON.parse(l).id !== id) return l;
  const o = JSON.parse(l);
  fn(o);
  return JSON.stringify(o);
}).join("\n"));
const TABLE = "p1-ratings", OUTLINE = "p2-outline", timing = (row) => (l) => add(`${P}/views/datasheet/data/t.csv`, `time,from,from edge,from level,to,to edge,to level,records\n${row}\n`)(edit(DS, (t) => `${t}{"kind":"table","id":"t","title":"Times","layout":"timing","data":"data/t.csv","from":{"source":"s1","page":1}}\n`)(l));
const size = (fn) => edit(`${P}/views/datasheet/data/outline.csv`, fn);
const model = (line) => edit(LIB, (t) => t.replace(".ends LDREX1", `${line}\n.ends LDREX1`));
const all = (from, to) => (l) => l.map((e) => (e.type === "file" && !e.path.endsWith(".step") ? file(e.path, dec.decode(e.read()).replaceAll(from, to)) : e));
const front = (line) => edit(R, (t) => t.replace("\nprovenance:", `\n${line}\nprovenance:`));
const deep = (n) => "[".repeat(n) + "]".repeat(n);
const check0 = (fn) => json(ENTRY, (o) => fn(o.checks[0]));

/** [name, rule, change] */
export const BAD_SAMPLES = [
  // Commands and files through the simulation
  ["a .control block", "simulation", model(".control\nshell echo hi\n.endc")],
  ["a command in a *# comment", "simulation", model("*#shell echo hi")],
  ["a command in a ## comment", "simulation", model("##shell echo hi")],
  ["a byte order mark before a command", "text", model("\uFEFF##shell echo hi")],
  ["a command after .end", "simulation", edit(LIB, (t) => `${t}.end\n*#shell echo hi\n`)],
  ["*ng_script", "simulation", edit(LIB, (t) => `*ng_script\n${t}`)],
  ["a lone carriage return hiding a line", "text", model("* note\r.include x")],
  [".include", "simulation", model(".include ../../../secret.lib")],
  [".lib", "simulation", model(".lib /etc/passwd typ")],
  [".inc continued", "simulation", model(".inc\n+ other.lib")],
  ["backquotes", "simulation", model(".param q=`echo 1`")],
  ["a code model that reads a file", "simulation", model(".model t table2d(offset=0)")],
  ["a code model that starts a program", "simulation", model('.model\n+ p d_process(clk_delay=1n)')],
  ["a file parameter", "simulation", model(".model s sine(file=1)")],
  ["compiled code (N element)", "simulation", model("N1 a b thing")],
  ["an unknown card", "simulation", model(".csparam x=1")],
  ["a command in a check's bench", "simulation", check0((c) => (c.bench += "\n.control\nshell echo hi\n.endc"))],
  ["a second line in a check's analysis", "simulation", check0((c) => (c.analysis = "tran 1n 10u\nshell ls"))],
  ["a second line in a check's vector", "simulation", check0((c) => (c.measure.vector = "v(a)\nshell ls"))],
  ["a redirect in a check's vector", "simulation", check0((c) => (c.measure.vector = "v(a) > out"))],
  ["a model type hidden behind a comma", "simulation", model(".model t,d_process d(clk_delay=1n)")],
  ["a part of someone else's circuit", "simulation", edit(LIB, (t) => `${t}R999 0 vdd 1m\n`)],
  ["a variable for someone else's circuit", "simulation", edit(LIB, (t) => `.param vcc=1\n${t}`)],
  ["settings for the whole simulation", "simulation", model(".options reltol=1")],
  ["a second .subckt that could replace another model", "simulation", edit(LIB, (t) => `${t}.subckt NE555 a b\nR1 a b 1\n.ends\n`)],
  ["a port that ngspice ties to node 0", "simulation", edit(LIB, (t) => t.replace(/^(\.subckt\s+\S+\s+)\S+/im, "$1GND"))],
  ["a helper another model could also have", "simulation", model(".subckt amp a b\nR1 a b 1\n.ends")],
  // Paths, links, programs, sizes
  ["a path that leaves the folder", "path", add("../evil.json")],
  ["an absolute path", "path", add("/tmp/evil.json")],
  ["a Windows path", "path", add(`${P}\\evil.json`)],
  ["a symbolic link", "link", (l) => [...l, { path: `${P}/views/models/fitted/other.lib`, type: "link", size: 10, read: () => enc.encode("/etc/passwd") }]],
  ["a device or pipe", "link", (l) => [...l, { path: `${P}/pipe`, type: "other", size: 0, read: () => enc.encode("") }]],
  ["an executable file", "program", (l) => l.map((e) => (e.path === LIB ? { ...e, executable: true } : e))],
  ["a script", "program", add(`${P}/setup.sh`)],
  ["a Windows program", "program", add(`${P}/views/models/fitted/x.dll`)],
  ["compiled model code", "program", add(`${P}/views/models/fitted/x.osdi`)],
  ["an archive", "archive", add(`${P}/part.zip`)],
  ["a view of one's own", "layout", add(`${P}/views/thermal/thermal.jsonl`)],
  ["where to buy it, as a view", "layout", add(`${P}/views/sourcing/sourcing.json`)],
  ["another file beside the datasheet's", "layout", add(`${P}/views/datasheet/notes.jsonl`)],
  ["registers, before the library takes them", "layout", add(`${P}/views/datasheet/registers.jsonl`)],
  ["what people found out, before the library takes it", "layout", add(`${P}/knowledge/errata.jsonl`)],
  ["an unknown file", "layout", add(`${P}/notes.txt`)],
  ["a chat", "layout", add(`${P}/chat/index.jsonl`)],
  ["a hidden file", "name", add(`${P}/.gitattributes`)],
  ["a Windows device name", "name", add(`${P}/views/datasheet/data/con.csv`)],
  ["two names that differ in capitals", "name", add(`${P}/readme.md`)],
  ["a part's file where a folder is", "name", (l) => [...l, file("README.md/README.md", "x")]],
  ["a spreadsheet formula after a space", "program", add(`${P}/views/datasheet/data/x.csv`, 'a,b\n" =1+1",2\n')],
  ["a spreadsheet formula with a plus", "program", add(`${P}/views/datasheet/data/x.csv`, "a,b\n+cmd|' /C calc'!A0,2\n")],
  ["JSON nested without end", "size", edit(`${P}/views/3d/3d.jsonl`, (t) => `${t}{"a":${deep(100_000)}}\n`)],
  ["a 3D record reading another file", "outside", edit(`${P}/views/3d/3d.jsonl`, (t) => `${t}{"kind":"feature","feature":"imported","step":"projects/secret/case.step"}\n`)],
  ["a STEP file that names another file", "outside", edit(STEP, (t) => t.replace("DATA;", "DATA;\n#999999=DOCUMENT_FILE/**/('x','','',#1,'','');"))],
  ["an oversized model", "size", edit(LIB, (t) => t + "* x\n".repeat(20_000))],
  ["an oversized 3D model", "size", (l) => l.map((e) => (e.path === STEP ? { ...e, size: 50_000_000 } : e))],
  ["too many files", "size", (l) => [...l, ...Array.from({ length: 220 }, (_, i) => file(`${P}/views/datasheet/data/t${i}.csv`, "a\n1\n"))]],
  ["bytes that aren't text", "text", add(`${P}/views/datasheet/data/x.csv`, new Uint8Array([0xff, 0xfe, 0]))],
  ["text direction tricks", "text", edit(R, (t) => `${t}\u202Etxt\n`)],
  ["a spreadsheet formula", "program", add(`${P}/views/datasheet/data/x.csv`, "a,b\n=1+1,2\n")],
  ["an unknown generator", "program", json(FP, (o) => (o.generator = { id: "my.program", version: 1 }))],
  // Other people's work
  ["a maker's PDF", "maker-pdf", add(`${P}/views/datasheet/source/ldr-ex1.pdf`)],
  ["a datasheet record naming a kept PDF", "maker-pdf", header((o) => (o.sources[0].file = "source/ldr-ex1.pdf"))],
  ["a vendor's model", "vendor", json(ENTRY, (o) => (o.source.kind = "vendor"))],
  ["a vendor's copyright line", "simulation", model("* Copyright 2020 Some Vendor")],
  ["a vendor's STEP file", "vendor", edit(STEP, (t) => t.replace("HEADER;", "HEADER;\n/* Copyright Some Vendor */"))],
  ["a KiCad footprint file", "kicad-file", add(`${P}/views/layout/R_LDR.kicad_mod`)],
  ["a footprint with a drawing in it", "format", json(FP, (o) => (o.byPackage["13mm"].pads = [{ number: "1" }]))],
  ["a KiCad symbol library file", "kicad-file", add(`${P}/views/symbol/x.kicad_sym`)],
  ["a KiCad symbol by name", "kicad-symbol", json(SYM, (o) => (o.symbol.libId = "Device:R_Photo"))],
  ["a KiCad 3D model by its header", "kicad-model", edit(STEP, (t) => t.replace("Qixi test sample", "kicad StepUp"))],
  ["a graphic whose size isn't a number", "format", json(SYM, (o) => o.symbol.graphics.push({ kind: "circle", center: { x: 0, y: 0 }, radius: "1" }))],
  ["a graphic of an unknown kind", "format", json(SYM, (o) => o.symbol.graphics.push({ kind: "image", data: "x" }))],
  // Private things
  ["a home folder path", "private", edit(R, (t) => `${t}\nSee /home/someone/parts\n`)],
  ["a Windows user path", "private", edit(R, (t) => `${t}\nSee C:\\Users\\someone\\parts\n`)],
  ["an email address", "private", edit(R, (t) => `${t}\nAsk someone@example.com\n`)],
  ["an access key", "private", edit(R, (t) => `${t}\nghp_${"a".repeat(30)}\n`)],
  ["a file: address", "private", json(ENTRY, (o) => (o.source.datasheet = "file:///x.pdf"))],
  ["a path with a variable", "private", json(ENTRY, (o) => (o.method += " ${HOME}/x"))],
  // Links
  ["a picture in the README", "link", edit(R, (t) => `${t}\n![x](https://example.com/x.png)\n`)],
  ["HTML in the README", "link", edit(R, (t) => `${t}\n<script>x</script>\n`)],
  ["a link that runs something", "link", edit(R, (t) => `${t}\n[x](javascript:alert(1))\n`)],
  ["a datasheet number that is an object", "format", claim((c) => (c.min = { x: 1 }))],
  ["a datasheet number that isn't text", "format", claim((c) => (c.max = 5))],
  ["a condition that is a list", "format", claim((c) => (c.at = { temperature: ["25"] }))],
  ["a page that isn't a number", "place", claim((c) => (c.from.page = { x: 1 }))],
  ["a maker that is a list", "format", edit(R, (t) => t.replace("manufacturer: Example Optics (made up)", "manufacturer:\n    - Example"))],
  ["a datasheet address that isn't one", "link", header((o) => (o.sources[0].url = "javascript:alert(1)"))],
  ["a link by reference", "link", edit(R, (t) => `${t}\n[x][y]\n\n[y]: javascript:alert(1)\n`)],
  ["a script address in the front matter", "link", edit(R, (t) => t.replace("  distributors: {}", '  distributors:\n    lcsc: "javascript:alert(1)"'))],
  ["HTML in the library's own page", "link", edit("README.md", (t) => `${t}\n<script>x</script>\n`)],
  // Labels, sources and results
  ["claims a person's check of one number", "label", edit(DS, (t) => `${t}{"kind":"issue","id":"x","verification":{"level":"verified"}}\n`)],
  ["claims a person's check in a 3D record", "label", edit(`${P}/views/3d/3d.jsonl`, (t) => `${t}{"kind":"feature","prov":{"ver":{"level":"verified","history":[{"by":"Ben"}]}}}\n`)],
  ["a check that expects infinity", "format", edit(ENTRY, (t) => t.replace(/"expect": [\d.]+/, '"expect": 1e999'))],
  ["a tolerance that isn't a number", "simulation", check0((c) => (c.points[0].rel = "1e9"))],
  ["results for other expected values", "results", json(ENTRY, (o) => (o.validation.checks[0].points[0].expect = 1))],
  ["claims a person's check", "label", edit(R, (t) => t.replace("level: unverified", "level: verified"))],
  ["carries a review", "label", json(ENTRY, (o) => (o.review = { level: "verified", by: "someone" }))],
  ["says failing checks pass", "label", json(ENTRY, (o) => (o.validation.pass = true))],
  ["is the default although checks fail", "label", json(ENTRY, (o) => (o.default = true))],
  ["hides failing checks from Known gaps", "gaps", edit(R, (t) => t.replace(/fail/g, "differ"))],
  ["no Known gaps", "gaps", edit(R, (t) => t.replace("## Known gaps", "## Notes"))],
  ["AI work without a model", "provenance", json(ENTRY, (o) => delete o.provenance.model)],
  ["no maker", "source", edit(R, (t) => t.replace(/  manufacturer: .*\n/, "  note: x\n"))],
  ["a number without its place", "source", json(ENTRY, (o) => delete o.numbers[0].where)],
  ["a number from nowhere", "source", json(ENTRY, (o) => (o.numbers[0].from = "known"))],
  ["a check point without its place", "source", json(ENTRY, (o) => delete o.checks[0].points[0].where)],
  ["a claim without its source", "place", claim((c) => (c.from.source = "s9"))],
  ["a source without its checksum", "source", header((o) => delete o.sources[0].sha256)],
  ["a changed model with old results", "results", edit(LIB, (t) => t.replace("pr10=12k", "pr10=16k"))],
  ["results that Qixi can't read", "results", json(ENTRY, (o) => delete o.validation.checks[0].points[0].allowed)],
  ["no results", "results", json(ENTRY, (o) => delete o.validation)],
  // The page's words and ours (Qixi's Q0579)
  ["a name outside Qixi's list", "word", claim((c) => (c.quantity = "vmax_dc"))],
  ["a number with no name at all", "word", claim((c) => { for (const k of ["quantity", "label", "column"]) delete c[k]; })],
  ["a condition outside Qixi's list", "word", claim((c) => (c.at = { Ev: "0 lx" }))],
  ["a unit in the page's spelling", "unit", claim((c) => (c.unit = "VDC"))],
  ["a thermal resistance per degree Celsius", "unit", claim((c) => (c.unit = "Cel/W"))],
  ["a condition in the page's units", "unit", claim((c) => (c.at = { ambient_temperature: "25 °C" }))],
  ["a unit a thousand times the printed one", "unit", claim((c) => (c.unit = "V", c.printed.unit = "mV"))],
  ["printed words nobody matched", "provenance", claim((c) => delete c.matched)],
  ["matched by nobody in particular", "provenance", claim((c) => delete c.matched.id)],
  ["an empty printed word", "format", claim((c) => (c.printed.symbol = ""))],
  ["printed words of another kind", "format", claim((c) => (c.printed.page = "3"))],
  ["a class that says nothing", "class", header((o) => (o.partClass = "other"))],
  ["a category that isn't one", "category", edit(R, (t) => t.replace("  - sensor\n", "  - resistors\n"))],
  ["a category twice", "category", edit(R, (t) => t.replace("  - sensor\n", "  - sensor\n  - sensor\n"))],
  ["a class of another part", "class", header((o) => (o.partClass = "opamp"))],
  ["RoHS in words of its own", "word", edit(DS, (t) => `${t}{"kind":"claim","id":"x1","quantity":"rohs","value":"probably","from":{"source":"s1","page":1}}\n`)],
  ["a page nothing is said about", "inventory", header((o) => (o.sources[0].pages = 999))],
  ["a source without its number of pages", "inventory", header((o) => delete o.sources[0].pages)],
  ["taken in part, without a reason", "inventory", edit(DS, (t) => `${t}{"kind":"inventory","id":"x1","what":"table","name":"T","taken":"part","records":["ordering"],"from":{"source":"s1","page":1}}\n`)],
  ["taken, with a record that isn't there", "inventory", edit(DS, (t) => `${t}{"kind":"inventory","id":"x1","what":"table","name":"T","taken":"yes","records":["nowhere"],"from":{"source":"s1","page":1}}\n`)],
  ["a table that doesn't say what stands over its rows", "inventory", record(TABLE, (o) => delete o.heads)],
  ["a column's condition that its rows don't have", "inventory", record(TABLE, (o) => (o.heads = [{ says: "Ta = 25", at: { ambient_temperature: "25 Cel" } }]))],
  ["a row with another condition than its column", "inventory", record(TABLE, (o) => (o.heads = [{ says: "Ta = 70", at: { ambient_temperature: "70 Cel" }, records: ["family.pmax"] }]))],
  ["words above a group that its rows don't have", "inventory", record(TABLE, (o) => (o.heads = [{ says: "VI = VIH or VIL", records: ["family.pmax"] }]))],
  ["a head over a row that isn't the table's", "inventory", record(TABLE, (o) => (o.heads = [{ says: "x", at: { ambient_temperature: "25 Cel" }, records: ["storage"] }]))],
  ["a drawing without a count", "inventory", record(OUTLINE, (o) => delete o.count)],
  ["a dimension fewer than on the page", "inventory", record(OUTLINE, (o) => (o.count = { ...o.count, rows: o.count.rows + 1, why: undefined }))],
  ["a count that is words", "format", record(OUTLINE, (o) => (o.count = { rows: "six" }))],
  ["a limit in words", "limit", record("solder.temperature", (o) => (o.max = "about 280"))],
  ["a limit as the page writes a product", "limit", record("solder.temperature", (o) => (o.max = "0.7 x VCC"))],
  ["a formula without its unit", "limit", record("solder.time", (o) => { o.max = "0.7*VCC"; delete o.unit; })],
  ["a note about a row that isn't there", "format", record("gamma.tolerance", (o) => (o.about = ["nowhere"]))],
  ["a time without a signal", "format", timing("tPLZ,,rise,50 %,Qn,rise,10 %,")],
  ["a time at an edge that isn't one", "format", timing("tPLZ,OE,up,50 %,Qn,rise,10 %,")],
  ["a time that names no record of this sheet", "format", timing("tPLZ,OE,rise,50 %,Qn,rise,10 %,nowhere")],
  ["a label without a name from the list, and nothing that says so", "word", record("storage", (o) => { delete o.quantity; o.label = "Something new"; })],
  ["what doesn't fit, without what the format lacks", "format", record("gamma.band", (o) => delete o.lacks)],
  ["what doesn't fit, without the fact", "format", record("gamma.band", (o) => (o.text = " "))],
  ["what doesn't fit, as the whole page", "vendor", record("gamma.band", (o) => (o.text = "word ".repeat(500)))],
  ["what doesn't fit, about a row that isn't there", "format", record("gamma.band", (o) => (o.about = ["nowhere"]))],
  ["what doesn't fit, in no line of the inventory", "inventory", record(TABLE, (o) => (o.records = o.records.filter((x) => x !== "gamma.band")))],
  ["a page kept in a file that isn't there", "inventory", record(TABLE, (o) => (o.kept = ["registers.jsonl"]))],
  ["a page kept somewhere of one's own", "format", record(TABLE, (o) => (o.kept = ["my notes"]))],
  ["a claim of a command, without a registers file", "format", claim((o) => (o.of = ["cmd:read"]))],
  ["a claim of something without its kind", "format", claim((o) => (o.of = ["read"]))],
  // What isn't the datasheet's: closed lists of kinds and fields, and a place in the maker's document (Qixi's Q0583)
  ["a kind of record of one's own", "record", more('{"kind":"remark","id":"x1","text":"x","from":{"source":"s1","page":1}}')],
  ["gossip", "record", more('{"kind":"gossip"}')],
  ["a trouble somebody had, in the datasheet", "record", more('{"kind":"trouble","id":"x1","text":"It gets hot","url":"https://example.com/topic/1"}')],
  ["a field of one's own", "record", claim((c) => (c.seenOn = "my board"))],
  ["a field of one's own inside another", "record", claim((c) => (c.from.forum = "x"))],
  ["a field of one's own in the header", "record", header((o) => (o.popularity = "high"))],
  ["a field of one's own in a source", "record", header((o) => (o.sources[0].trust = "low"))],
  ["a source that says it is something else than the maker's", "record", header((o) => (o.sources[0].role = "distributor page"))],
  ["an estimate among the datasheet's numbers", "record", claim((c) => (c.estimated = true))],
  ["a measurement as a datasheet's number", "record", claim((c) => (c.evidence = [{ kind: "measured", note: "one unit" }]))],
  ["somebody's tick beside a number", "record", claim((c) => (c.checked = { by: "Ann", at: "2027-01-01" }))],
  ["the page's symbol in the old field", "record", claim((c) => (c.symbol = "Pd"))],
  ["an issue that is somebody's trouble", "record", more('{"kind":"issue","id":"x1","type":"trouble","about":["storage"],"text":"x","status":"open","by":{"kind":"agent","id":"a"}}')],
  ["an issue about nothing here", "record", more('{"kind":"issue","id":"x1","type":"contradicts","about":[],"text":"x","status":"open","by":{"kind":"agent","id":"a"}}')],
  ["a table of data nobody names", "record", add(`${P}/views/datasheet/data/prices.csv`, "shop,price\nx,1\n")],
  ["a column of data nobody names", "record", edit(`${P}/views/datasheet/data/family.csv`, (t) => t.trimEnd().split("\n").map((l, i) => `${l},${i ? "good" : "opinion"}`).join("\n"))],
  ["a claim without its page", "place", claim((c) => delete c.from.page)],
  ["a claim without any place", "place", claim((c) => delete c.from)],
  ["a page the document doesn't have", "place", claim((c) => (c.from.page = 99))],
  ["a figure without its page", "place", record("curve", (o) => delete o.from.page)],
  ["\"not stated\", without the document that was looked through", "place", record("rohs", (o) => delete o.from)],
  ["a forum as a source", "place", header((o) => (o.sources[0].url = "https://forum.example.com/t/ldr-ex1/12.pdf"))],
  ["a maker's own forum as a source", "place", header((o) => (o.sources[0].url = "https://e2e.ti.com/support/f/1/t/2"))],
  ["somebody's project as a source", "place", header((o) => (o.sources[0].url = "https://github.com/somebody/board/blob/main/board.pdf"))],
  ["a limit curve of another sort", "format", record("curve", (o) => (o.bound = "typical"))],
  ["a second reading by nobody", "provenance", header((o) => (o.secondReadings = [{ at: "2027-01-01" }]))],
  ["a dimension without its unit", "unit", size((c) => c.replace(",mm,", ",,"))],
  ["a dimension in words", "limit", size((c) => c.replace(",13,", ",about 13,"))],
  ["a tolerance written in another way", "limit", size((c) => c.replace("±0.3", "0.3 max"))],
  ["dimensions in columns of one's own", "format", size((c) => c.replace("nominal", "size"))],
  ["a whole paragraph of the datasheet", "vendor", edit(DS, (t) => `${t}{"kind":"claim","id":"x1","quantity":"function","value":"${"word ".repeat(100)}","from":{"source":"s1","page":1}}\n`)],
  ["points of a curve without how they were read", "source", edit(DS, (t) => t.replace(/"read":\s*"(pixels|vectors|eye)",?\s*/, ""))],
  ["the log of edits", "record", more('{"kind":"edit","id":"e1","at":"2027-01-01","target":"storage","now":{"max":"1"},"by":{"kind":"agent","id":"a"}}')],
  ["the reading program's notes", "record", header((o) => (o.extraction = { at: "2027-01-01", method: "x", notes: [], tables: [] }))],
  ["skipped, without the chapter it would be in", "inventory", more('{"kind":"inventory","id":"x1","what":"table","name":"Reel","taken":"skipped","why":"reels","from":{"source":"s1","page":3}}')],
  ["a chapter on a line that was read", "inventory", more('{"kind":"inventory","id":"x1","what":"table","name":"T","taken":"no","why":"legal text","chapter":"package","from":{"source":"s1","page":3}}')],
  ["pins in words", "limit", claim((c) => (c.at = { ...c.at, pins: "both leads" }))],
  ["measured against something that is no pin", "limit", claim((c) => (c.at = { ...c.at, against: "the supply" }))],
  ["a formula with a name nothing has", "limit", claim((c) => Object.assign(c, { max: "VX + 0.3", unit: "V", quantity: "voltage" }))],
  ["a maximum for a time in words", "limit", more('{"kind":"claim","id":"x1","quantity":"max_power","max":"1","unit":"W","at":{"rating":"absolute maximum","duration":"a short while"},"from":{"source":"s1","page":1}}')],
  ["a maximum as a sentence", "limit", more('{"kind":"claim","id":"x1","quantity":"max_power","value":"50 mW on each side","at":{"rating":"absolute maximum"},"from":{"source":"s1","page":1}}')],
  ["a class of one's own", "class", header((o) => (o.partClass = "light_sensor_resistor"))],
  ["a class's old name", "class", header((o) => (o.partClass = "ldo"))],
  ["a table that doesn't say what it is about", "topic", edit(DS, (t) => `${t}{"kind":"table","id":"tx","title":"Something","data":"data/outline.csv","from":{"source":"s1","page":1}}\n`)],
  ["a topic of one's own", "topic", edit(DS, (t) => `${t}{"kind":"table","id":"tx","title":"Something","topic":"weather","data":"data/outline.csv","from":{"source":"s1","page":1}}\n`)],
  ["a new name proposed without a word on the ones there are", "proposal", record("gamma.band", (o) => Object.assign(o, { lacks: "name", proposed: "dark_resistances" }))],
  ["a new name that is there already", "proposal", record("gamma.band", (o) => Object.assign(o, { lacks: "name", proposed: "dark_resistance", isnt: {} }))],
  ["a new name, and a reason against one that doesn't exist", "proposal", record("gamma.band", (o) => Object.assign(o, { lacks: "name", proposed: "light_memory", isnt: { nonsense: "x" } }))],
  ["what doesn't fit, without what would hold it", "proposal", record("gamma.band", (o) => delete o.proposal)],
  ["a main value of its class that is missing", "compare", record("family.rdark", (o) => (o.quantity = "resistance"))],
  ["an older datasheet format", "format", header((o) => (o.schemaVersion = 5))],
  // Format
  ["a library with another name", "id", all("shared", "parts")],
  ["the library's page with an outside source", "format", edit("README.md", (t) => t.replace("title:", "pin:\n  name: x\n  version: y\ntitle:"))],
  ["a model in the README", "format", front("model:\n  fields:\n    Sim.Library: other.lib")],
  ["an old id of someone else's model", "format", json(ENTRY, (o) => (o.formerIds = ["model:parts-ne555:fitted"]))],
  ["a number YAML readers disagree about", "format", front("board: 1e3")],
  ["no kind of part", "format", edit(R, (t) => t.replace(/partKind: .*\n/, ""))],
  ["a list where a field is", "format", header((o) => o.sources.unshift(null))],
  ["results that aren't there", "format", json(ENTRY, (o) => (o.validation.checks[0] = null))],
  ["another part's id", "id", edit(R, (t) => t.replace("id: shared-ldr-ex1", "id: shared-tps-24-360w"))],
  ["points at a cell that isn't here", "outside", edit(`${P}/views/3d/3d.jsonl`, (t) => t.replace('"cell:shared-ldr-ex1"', '"cell:my-project-board"'))],
  ["broken JSON", "format", edit(SYM, (t) => t.slice(0, -5))],
  ["YAML beyond plain values", "format", edit(R, (t) => t.replace("title: LDR-EX1", "title: &a LDR-EX1"))],
  ["a newer library format", "format", edit("README.md", (t) => t.replace("schemaVersion: 11", "schemaVersion: 99"))],
];
