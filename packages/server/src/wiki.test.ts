/**
 * The Knowledge wiki through the command API (Qixi Q0043, batch 38 b6): `knowledge.wiki` pages of the open cell, of a
 * closed one and of a library part; Talk posts (written as talk records in the cell's talk.jsonl); History and Restore;
 * Page information; a placed library part's experience; the Markdown export; links never followed.
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { type Actor, connectSession } from "@zhinu/core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-wiki-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "wiki-agent", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };
const ws = process.env.ZHINU_KB!;

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

it("the open cell's wiki: home from its overview, indexes, a part's page with backlinks, Talk, History, Restore, Page information", async () => {
  const human = await connectSession(url, ben, WebSocket as never);
  const bot = await connectSession(url, agent, WebSocket as never);
  await human.call("cell.open", { id: "fixture/rc_filter" });
  const { anchors } = await bot.call("query.resolve", { target: "R1" });
  const r1 = (anchors[0] as { id: string }).id;
  await bot.call("dispatch", { commands: { type: "knowledge.add", args: { target: { type: "symbol", id: r1 }, kind: "role", text: "Series resistor of the RC low-pass." } } });
  await bot.call("knowledge.record", { kind: "overview", about: [], text: "An RC low-pass filter.", fields: { purpose: "An RC low-pass filter: R1 into C1.", how: "R1 feeds C1; the output is across C1." } });

  const home = await human.call("knowledge.wiki", {});
  expect(home.open).toBe(true);
  expect(home.dir).toBe("projects/rc_filter.cell");
  expect(home.page.key).toBe("home");
  expect(home.nav.map((n) => n.key)).toEqual(expect.arrayContaining(["home", "parts", "nets", "probes", "fmea"]));
  const prose = JSON.stringify(home.page.blocks);
  expect(prose).toContain('"An RC low-pass filter: "');
  // R1 in the prose is a link to its page.
  expect(prose).toContain(`"to":"part:${r1}"`);
  expect(home.ms).toBeLessThan(50);

  const parts = await human.call("knowledge.wiki", { page: "parts" });
  expect(parts.page.index).toEqual({ mode: "items" });
  const r1Item = (parts.page.blocks.find((b) => "items" in b) as { items: { to: string; title: string; line?: string }[] }).items.find((i) => i.title.startsWith("R1"))!;
  expect(r1Item.line).toBe("Series resistor of the RC low-pass.");

  const page = await human.call("knowledge.wiki", { page: r1Item.to });
  expect(page.page.title).toBe("R1");
  expect(page.page.infobox!.pills.map((p) => p.label)).toContain("Show on schematic");
  expect(page.page.records.length).toBe(1);

  // Talk: a person posts a topic, an agent replies; both are talk records of the cell (b7's talk.jsonl).
  const t = await human.call("knowledge.talk", { page: r1Item.to, text: "Should R1 be 1% here?", title: "Tolerance" });
  await bot.call("knowledge.talk", { page: r1Item.to, text: "The design doesn't say; the BOM gives no tolerance.", topic: t.id });
  const talk = await human.call("knowledge.wiki", { page: r1Item.to, tab: "talk" });
  const topic = talk.talk!.find((x) => x.id === t.id)!;
  expect(topic).toMatchObject({ by: "Ben", model: false, title: "Tolerance" });
  expect(topic.replies[0]).toMatchObject({ by: "test-model", model: true });
  const talkFile = readFileSync(join(ws, "projects/rc_filter.cell/knowledge/talk.jsonl"), "utf8");
  expect(talkFile).toContain("Should R1 be 1% here?");

  // History: the role's versions; a person's edit, then Restore brings the agent's version back as a new change.
  // A person's edit of the role (through the same command: a whole record in their name), then back to the agent's.
  const first = (await human.call("knowledge.wiki", { page: r1Item.to, tab: "history" })).history!.find((h) => h.change === "written" && h.after)!;
  await human.call("dispatch", { commands: [{ type: "knowledge.node.restore", args: { node: { ...(first.after as Record<string, unknown>), text: "Series resistor (Ben's words)." } } }] as never, why: "a person's edit" });
  expect(JSON.stringify((await human.call("knowledge.wiki", { page: r1Item.to })).page.blocks)).toContain("Series resistor (Ben's words).");
  const hist = await human.call("knowledge.wiki", { page: r1Item.to, tab: "history" });
  const written = hist.history!.find((h) => h.change === "written" && h.id);
  expect(written, JSON.stringify(hist.history)).toBeTruthy();
  const restored = await human.call("knowledge.restore", { history: written!.id! });
  expect(restored.message).toMatch(/Restored .* a new change in Ben's name/);
  const after = await human.call("knowledge.wiki", { page: r1Item.to, tab: "history" });
  expect(after.history!.length).toBeGreaterThan(hist.history!.length);
  expect(JSON.stringify((await human.call("knowledge.wiki", { page: r1Item.to })).page.blocks)).toContain("Series resistor of the RC low-pass.");

  const info = await human.call("knowledge.wiki", { page: r1Item.to, tab: "info" });
  expect(info.info!.records[0]).toMatchObject({ kind: "role" });
  expect(info.info!.summary).toMatch(/^1 record, all AI-written/);

  // Search, and the Markdown export (a rebuildable cache in knowledge/derived/wiki/).
  expect((await human.call("knowledge.wiki", { search: "series" })).hits!.map((h) => h.key)).toContain(r1Item.to);
  const exp = await human.call("knowledge.wikiExport", {});
  expect(exp.files).toBeGreaterThan(3);
  expect(readFileSync(join(ws, exp.dir, "index.md"), "utf8")).toContain("# rc\\_filter");
  human.close();
  bot.close();
});

it("a library part's wiki (by its cell id), its experience on a placed part's page, and talk written into a closed cell", async () => {
  const human = await connectSession(url, ben, WebSocket as never);
  await human.call("cell.open", { id: "fixture/rc_filter" });
  const parts = await human.call("knowledge.wiki", { page: "parts" });
  const items = (parts.page.blocks.find((b) => "items" in b) as { items: { to: string; title: string }[] }).items;
  // The library part behind R1 (its library id `<library>:<cell>`), with an experience record a person wrote.
  const r1 = (await human.call("query.resolve", { target: "R1" })).anchors[0] as { id: string };
  const lib = (await human.call("state.get", {}))!.project.sheets;
  const libId = Object.values(lib).flatMap((s) => s.symbols).find((s) => s.uuid === r1.id)!.libId;
  const [library, name] = libId.split(":") as [string, string];
  const dir = join(ws, "libraries", library, name);
  mkdirSync(join(dir, "knowledge"), { recursive: true });
  writeFileSync(join(dir, "README.md"), `---\nname: ${name}\ndescription: A test resistor\nmanufacturer: Acme\n---\n`);
  writeFileSync(join(dir, "knowledge", "notes.jsonl"), `${JSON.stringify({ kind: "knowledge", schemaVersion: 1 })}\n${JSON.stringify({ id: "exp1", kind: "experience", text: "Runs warm at full load.", seen: "unit SN-1", prov: { by: "Ben", at: "2026-12-10T00:00:00.000Z" } })}\n`);

  const libHome = await human.call("knowledge.wiki", { cell: `lib:${library}/${name}` });
  expect(libHome.kind).toBe("library");
  expect(libHome.open).toBe(false);
  expect(JSON.stringify(libHome.page.blocks)).toContain("Runs warm at full load.");
  expect(libHome.page.infobox!.rows).toContainEqual({ label: "Maker", value: ["Acme"] });

  // Read live on the project's page for R1 (never copied into the project).
  const r1Page = await human.call("knowledge.wiki", { page: items.find((i) => i.title.startsWith("R1"))!.to });
  expect(JSON.stringify(r1Page.page.blocks)).toContain("Known from experience");
  expect(existsSync(join(ws, "projects/rc_filter.cell/knowledge/notes.jsonl")) && readFileSync(join(ws, "projects/rc_filter.cell/knowledge/notes.jsonl"), "utf8").includes("Runs warm")).toBe(false);

  // Talk on a cell that isn't open goes straight to its talk.jsonl, in the poster's name.
  await human.call("knowledge.talk", { cell: `lib:${library}/${name}`, page: "home", text: "Which load was that?" });
  expect(readFileSync(join(dir, "knowledge", "talk.jsonl"), "utf8")).toContain("Which load was that?");
  expect((await human.call("knowledge.wiki", { cell: `lib:${library}/${name}`, tab: "talk" })).talk![0]).toMatchObject({ by: "Ben", text: "Which load was that?" });
  human.close();
});

it("a part's Datasheet window (Qixi Q0597): its registers and the maker's errata, each in its own window, and an edit of the file shows", async () => {
  const human = await connectSession(url, ben, WebSocket as never), fixture = (f: string) => readFileSync(join(import.meta.dirname, "../../../fixtures/registers", f), "utf8");
  const cell = "lib:made-up/QX32-DEMO", dir = join(ws, "libraries/made-up/QX32-DEMO.cell");
  mkdirSync(join(dir, "views/datasheet"), { recursive: true });
  mkdirSync(join(dir, "knowledge"), { recursive: true });
  writeFileSync(join(dir, "README.md"), "---\nname: QX32-DEMO\nmanufacturer: Made Up Semiconductor\n---\n");
  expect((await human.call("knowledge.wiki", { cell, page: "datasheet" })).page.missing).toBe(true);
  writeFileSync(join(dir, "views/datasheet/registers.jsonl"), fixture("registers.jsonl"));
  writeFileSync(join(dir, "knowledge/errata.jsonl"), fixture("errata.jsonl"));
  const sheet = await human.call("knowledge.wiki", { cell, page: "datasheet#registers" });
  expect(sheet.page.blocks.some((b) => "register" in b && b.register.name === "CFG")).toBe(true);
  expect(sheet.nav!.map((n) => n.label)).toContain("Knowledge");
  expect(sheet.nav!.map((n) => n.label)).not.toContain("Manufacturer errata");
  const errata = await human.call("knowledge.wiki", { cell, page: "errata" });
  expect(JSON.stringify(errata.page.blocks)).toContain("The bit reads 0 for one clock after it was set.");
  expect(errata.nav!.map((n) => n.label)).toContain("Manufacturer errata");
  const hits = (await human.call("knowledge.wiki", { cell, page: "datasheet", search: "runs" })).hits!;
  expect(hits.every((h) => h.key.startsWith("datasheet"))).toBe(true);
  human.close();
});

it("a part's example circuit (Qixi Q0596): drawn in its Datasheet window from the cell that says it shows the part, and copied as a cell of one's own", async () => {
  const human = await connectSession(url, ben, WebSocket as never), cell = "lib:made-up/QX-GAIN";
  mkdirSync(join(ws, "libraries/made-up/QX-GAIN.cell/views/datasheet"), { recursive: true });
  writeFileSync(join(ws, "libraries/made-up/QX-GAIN.cell/README.md"), "---\nid: made-up-qx-gain\nname: QX-GAIN\nmanufacturer: Made Up Semiconductor\n---\n");
  writeFileSync(join(ws, "libraries/made-up/QX-GAIN.cell/views/datasheet/registers.jsonl"), readFileSync(join(REPO, "fixtures/registers/registers.jsonl"), "utf8"));
  const { designId } = await human.call("cell.create", { name: "gain drawing" });
  await human.call("cell.open", { id: designId });
  await human.call("libraries.place", { library: "generic", cell: "R", at: { x: 50.8, y: 50.8 }, why: "test" });
  await human.call("cell.open", { id: "fixture/rc_filter" }); // saved when left
  const home = join(ws, "libraries/circuits/qx-gain-example.cell");
  cpSync(join(ws, (await human.call("knowledge.wiki", { cell: designId })).dir), home, { recursive: true });
  mkdirSync(join(home, "views/simulation/runs/r1"), { recursive: true });
  writeFileSync(join(home, "views/simulation/step.cir"), "* a made-up test\n.tran 1u 1m\n");
  writeFileSync(join(home, "views/simulation/runs/r1/run.json"), "{}");
  writeFileSync(join(home, "README.md"), "---\nid: qx-gain-example\nkind: cell\ntitle: Gain of two\nshows:\n  - made-up-qx-gain\ndrawing: application\n---\n");
  const circuits = (await human.call("knowledge.wiki", { cell, page: "datasheet" })).page.blocks.flatMap((b) => ("circuits" in b ? b.circuits : []));
  expect(circuits).toMatchObject([{ cell: "qx-gain-example", title: "Gain of two", drawing: "application" }]);
  expect(circuits[0]!.picture!.light).toMatch(/^<svg/);
  expect(circuits[0]!.picture!.dark).not.toBe(circuits[0]!.picture!.light);
  const copy = (await human.call("cell.copy", { cell: "qx-gain-example", project: "gain-drawing" })).designId, at = (await human.call("knowledge.wiki", { cell: copy })).dir, mine = join(ws, at);
  expect(at).toMatch(/^projects\/gain-drawing\/[^/]+\.cell$/);
  expect(readFileSync(join(mine, "README.md"), "utf8")).toContain("copiedFrom: qx-gain-example");
  expect(readFileSync(join(mine, "views/simulation/step.cir"), "utf8")).toContain("a made-up test");
  expect(existsSync(join(mine, "views/simulation/runs"))).toBe(false); // the runs are the circuit's own
  await human.call("cell.open", { id: copy });
  expect(Object.values((await human.call("state.get", {}))!.project.sheets).flatMap((x) => x.symbols)).toHaveLength(1);
  await expect(human.call("cell.copy", { cell: "nothing-like-it" })).rejects.toThrow(/No cell/);
  rmSync(join(home, "views/simulation"), { recursive: true });
  symlinkSync(mkdtempSync(join(tmpdir(), "zhinu-outside-")), join(home, "views/simulation"));
  await expect(human.call("cell.copy", { cell: "qx-gain-example" })).rejects.toThrow(/link/);
  human.close();
});

it("batch 38 trial: a family placed on a generic symbol shows its library part's experience; a bench naming the part by cell id is listed", async () => {
  const human = await connectSession(url, ben, WebSocket as never);
  // A family like GL55-GL56: a library cell that implements the generic R, so it's placed on Zhinu_Generic:R with a binding.
  await human.call("libraries.create", { name: "trialparts", title: "trial parts" });
  const r = (await human.call("libraries.cell", { library: "generic", cell: "R" })).cell;
  await human.call("libraries.putCell", { library: "trialparts", cell: { ...r, name: "LDR-X", role: "family", implements: [{ library: "generic", cell: "R" }], keywords: ["LDR"], description: "LDR-X (test data)", symbol: { ...r.symbol, libId: "TRIAL:LDR-X" }, views: {} } as never });
  const id = (await human.call("libraries.cell", { library: "trialparts", cell: "LDR-X" })).cell.id!;
  const { designId } = await human.call("cell.create", { name: "trial-ldr" });
  await human.call("cell.open", { id: designId });
  const placed = await human.call("libraries.place", { library: "trialparts", cell: "LDR-X", at: { x: 50.8, y: 50.8 }, why: "test" });
  const sym = Object.values((await human.call("state.get", {}))!.project.sheets).flatMap((s) => s.symbols).find((s) => s.uuid === placed.uuid)!;
  expect(sym.libId).not.toBe("trialparts:LDR-X"); // the generic symbol: the libId alone doesn't find the library part
  const libDir = join(ws, "libraries", "trialparts", "LDR-X.cell");
  mkdirSync(join(libDir, "knowledge"), { recursive: true });
  writeFileSync(join(libDir, "knowledge", "notes.jsonl"), `${JSON.stringify({ kind: "knowledge", schemaVersion: 1 })}\n${JSON.stringify({ id: "exp-ldr", kind: "experience", text: "Leads crack if bent at the body.", prov: { by: "Ben", at: "2026-12-16T00:00:00.000Z" } })}\n`);
  const page = await human.call("knowledge.wiki", { page: `part:${placed.uuid}` });
  const blocks = JSON.stringify(page.page.blocks);
  expect(blocks).toContain("Known from experience");
  expect(blocks).toContain("Leads crack if bent at the body.");
  // A bench names the part by its cell id (as migration v21 writes `tests:`); the part's home lists it.
  mkdirSync(join(ws, "libraries", "testbenches", "ldr-trial"), { recursive: true });
  writeFileSync(join(ws, "libraries", "testbenches", "ldr-trial", "README.md"), `---\nid: ldr-trial\nkind: cell\ntests:\n  - ${id}\nslot:\n  - R1\n---\n`);
  const home = await human.call("knowledge.wiki", { cell: "lib:trialparts/LDR-X" });
  expect(home.page.infobox!.rows.find((x) => "label" in x && x.label === "Benches"), JSON.stringify(home.page.infobox!.rows)).toBeTruthy();
  // By its plain name too, and a part listed from another library (links.json) has the same experience.
  writeFileSync(join(ws, "libraries", "testbenches", "ldr-trial", "README.md"), "---\nid: ldr-trial\nkind: cell\ntests:\n  - LDR-X\n---\n");
  expect((await human.call("knowledge.wiki", { cell: "lib:trialparts/LDR-X" })).page.infobox!.rows.some((x) => "label" in x && x.label === "Benches")).toBe(true);
  mkdirSync(join(ws, "libraries/holds"), { recursive: true });
  renameSync(libDir, join(ws, "libraries/holds/LDR-X.cell"));
  writeFileSync(join(ws, "libraries/trialparts/links.json"), JSON.stringify({ schemaVersion: 1, kind: "library-links", cells: [{ name: "LDR-X", id, library: "holds" }] }));
  expect(JSON.stringify((await human.call("knowledge.wiki", { page: `part:${placed.uuid}` })).page.blocks)).toContain("Leads crack if bent at the body.");
  human.close();
});

it("names outside the knowledge base or through a link are refused", async () => {
  const human = await connectSession(url, ben, WebSocket as never);
  await expect(human.call("knowledge.wiki", { dir: "../etc" })).rejects.toThrow(/not a cell folder/);
  const outside = mkdtempSync(join(tmpdir(), "zhinu-outside-"));
  mkdirSync(join(ws, "projects", "linked"), { recursive: true });
  symlinkSync(outside, join(ws, "projects", "linked", "cell"));
  await expect(human.call("knowledge.wiki", { dir: "projects/linked/cell.cell" })).rejects.toThrow(/link/);
  await expect(human.call("knowledge.talk", { dir: "projects/linked/cell.cell", page: "home", text: "x" })).rejects.toThrow(/link/);
  expect(existsSync(join(outside, "knowledge"))).toBe(false);
  human.close();
});

it("fixK6: crafted names, links on the way, agents' restores, Talk never rewritten, nothing stale, export only into derived/wiki", async () => {
  const human = await connectSession(url, ben, WebSocket as never);
  const bot = await connectSession(url, agent, WebSocket as never);
  await human.call("cell.open", { id: "fixture/rc_filter" });

  // Names: `.`/`..` (the knowledge base's top or above), absolute, drive letters, backslashes and _kb are no cell.
  for (const dir of [".", "projects/../..", "/etc", "C:\\Windows", "projects\\..\\..", "_kb"]) {
    await expect(human.call("knowledge.wiki", { dir }), dir).rejects.toThrow(/not a cell folder/);
  }
  for (const cell of ["lib:../../etc/passwd", "lib:..\\x/y", "lib:./x", "lib:a\\b/c"]) {
    await expect(human.call("knowledge.talk", { cell, page: "home", text: "x" }), cell).rejects.toThrow(/not a library cell|not a cell folder/);
  }

  // A link on the way (a folder above the cell), not only the cell itself: nothing read or written there.
  const outside = mkdtempSync(join(tmpdir(), "zhinu-outside-"));
  mkdirSync(join(outside, "cell", "knowledge"), { recursive: true });
  symlinkSync(outside, join(ws, "projects", "via-link"));
  await expect(human.call("knowledge.wiki", { dir: "projects/via-link/cell.cell" })).rejects.toThrow(/link/);
  await expect(human.call("knowledge.talk", { dir: "projects/via-link/cell.cell", page: "home", text: "x" })).rejects.toThrow(/link/);
  await expect(human.call("knowledge.wikiExport", { dir: "projects/via-link/cell.cell" })).rejects.toThrow(/link/);
  expect(existsSync(join(outside, "cell", "knowledge", "talk.jsonl"))).toBe(false);
  expect(existsSync(join(outside, "cell", "knowledge", "derived"))).toBe(false);

  // An agent can't send knowledge.node.restore itself (it would replace any record with its own words).
  await expect(bot.call("dispatch", { commands: [{ type: "knowledge.node.restore", args: { node: { id: "x1", kind: "note", text: "made up" } } }] as never })).rejects.toThrow(/knowledge\.restore/);

  // Talk is never rewritten, not even by a person's restore.
  const post = await human.call("knowledge.talk", { page: "home", text: "Original words" });
  await expect(human.call("dispatch", { commands: [{ type: "knowledge.node.restore", args: { node: { id: post.id, kind: "talk", text: "Forged words", page: "home" } } }] as never })).rejects.toThrow(/Talk/);
  expect((await human.call("knowledge.wiki", { tab: "talk" })).talk!.find((t) => t.id === post.id)!.text).toBe("Original words");

  // An agent's restore (through History) is the agent's change: the record's provenance names it, not the old author.
  const parts = await human.call("knowledge.wiki", { page: "parts" });
  const r1To = (parts.page.blocks.find((b) => "items" in b) as { items: { to: string; title: string }[] }).items.find((i) => i.title.startsWith("R1"))!.to;
  const line = (await human.call("knowledge.wiki", { page: r1To, tab: "history" })).history!.find((h) => h.id && h.after)!;
  const res = await bot.call("knowledge.restore", { history: line.id! });
  expect(res.message).toContain("test-model's name");
  const prov = (await human.call("state.get", {}))!.project.provenance[line.record]!;
  expect(prov.modifiedBy).toMatchObject({ kind: "agent", model: "test-model" });

  // Nothing stale: a placed part's library knowledge edited in place (any of its files) shows on the next page.
  const r1 = (await human.call("query.resolve", { target: "R1" })).anchors[0] as { id: string };
  const libId = Object.values((await human.call("state.get", {}))!.project.sheets).flatMap((s) => s.symbols).find((s) => s.uuid === r1.id)!.libId;
  const [library, name] = libId.split(":") as [string, string];
  const libK = join(ws, "libraries", library, name, "knowledge");
  mkdirSync(libK, { recursive: true });
  const exp = (text: string) => `${JSON.stringify({ kind: "knowledge", schemaVersion: 1 })}\n${JSON.stringify({ id: "exp-b", kind: "experience", text, prov: { by: "Ben", at: "2026-12-11T00:00:00.000Z" } })}\n`;
  writeFileSync(join(libK, "behaviour.jsonl"), exp("Hums at first."));
  expect(JSON.stringify((await human.call("knowledge.wiki", { page: r1To })).page.blocks)).toContain("Hums at first.");
  writeFileSync(join(libK, "behaviour.jsonl"), exp("Hums at first, then quiet."));
  expect(JSON.stringify((await human.call("knowledge.wiki", { page: r1To })).page.blocks)).toContain("Hums at first, then quiet.");

  // The export never follows a link at derived/wiki (it would have been emptied and written through).
  const cellK = join(ws, "projects/rc_filter.cell/knowledge");
  const elsewhere = mkdtempSync(join(tmpdir(), "zhinu-elsewhere-"));
  writeFileSync(join(elsewhere, "keep.txt"), "mine");
  mkdirSync(join(cellK, "derived"), { recursive: true });
  rmSync(join(cellK, "derived", "wiki"), { recursive: true, force: true });
  symlinkSync(elsewhere, join(cellK, "derived", "wiki"));
  await expect(human.call("knowledge.wikiExport", {})).rejects.toThrow(/link/);
  expect(readFileSync(join(elsewhere, "keep.txt"), "utf8")).toBe("mine");
  rmSync(join(cellK, "derived", "wiki"));
  human.close();
  bot.close();
});
