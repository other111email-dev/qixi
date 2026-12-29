import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { JLC_2LAYER, readTechnologyFile, SHIPPED_TECHNOLOGY_FILES, type Technology, TECHNOLOGIES, type TechnologyFile, type TechRule, writeTechnologyFile, SHIPPED_OTHER_TECHNOLOGY_FILES } from "@zhinu/board";
import { clockAmpBoard, JLC_CAPABILITIES_2026_12_01 as PAGE } from "@zhinu/board/testing";
import { KB_MIGRATIONS_DIR, newKbFiles, readTechnologyReadme } from "@zhinu/kb";
import { druWithTechnology, technologyKicadRules } from "@zhinu/kicad-io";
import type { Actor } from "@zhinu/core";
import { ensureTechnologies, OLD_TECH_DIR, SEED_RECORD, seedsOnItsOwn, setPdkInstall, shippedState, techContentHash, technologiesLine, technologyHandlers, workspaceTechnologies } from "./technology-host.ts";
import { rulesCheckedLine } from "./fab-package.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", model: "claude-opus-5-5", onBehalfOf: "Ben" } as Actor;

function setup(mode: "direct" | "propose" = "propose") {
  const ws = mkdtempSync(join(tmpdir(), "zhinu-tech-"));
  const h = technologyHandlers({ workspace: () => ws, direct: () => mode === "direct", changed: () => {}, today: () => "2026-12-01", fetchText: async () => PAGE });
  const as = (actor: Actor) => ({ actor });
  return { ws, h, as };
}

describe("technology host (D0410–D0413)", () => {
  it("lists the shipped technologies with when their rules were last checked", async () => {
    const { h } = setup();
    const l = (await h["layout.technology.list"]({}, { actor: ben })).technologies;
    expect(l.map((t) => [t.id, t.where])).toEqual(TECHNOLOGIES.map((t) => [t.id, "shipped"]));
    expect(l[0]!.checked.line).toBe("JLC rules last checked 2026-12-01 (0 days ago).");
  });

  it("refresh on JLC's page proposes nothing when unchanged and moves the checked date into a workspace copy", async () => {
    const { ws, h, as } = setup();
    const r = await h["layout.technology.refresh"]({ id: "jlc-2layer-1.6mm" }, as(agent));
    expect(r.proposals).toEqual([]);
    expect(r.findings.every((f) => f.status === "same")).toBe(true);
    expect(r.path).toBe("technologies/jlc-2layer-1.6mm/technology.json");
    const copy = workspaceTechnologies(ws).find((t) => t.id === "jlc-2layer-1.6mm")!;
    expect(copy.rules.map(({ cite: _c, ...x }) => x)).toEqual(JLC_2LAYER.rules.map(({ cite: _c, ...x }) => x));
    expect((await h["layout.technology.list"]({}, as(ben))).technologies[0]).toMatchObject({ where: "kb", replacesShipped: true });
  });

  it("an edited copy gets a proposal from the refresh (open for an agent in Manual), and a person keeps it", async () => {
    const { ws, h, as } = setup("propose");
    await h["layout.technology.save"]({ from: "jlc-2layer-1.6mm", id: "my-jlc", name: "My JLC" }, as(ben));
    const path = join(ws, "technologies/my-jlc/technology.json");
    writeFileSync(path, readFileSync(path, "utf8").replace('"min": "0.1 mm"', '"min": "0.125 mm"'));
    expect(workspaceTechnologies(ws).find((t) => t.id === "my-jlc")!.rules[0]!.min).toBe(125_000);
    const r = await h["layout.technology.refresh"]({ id: "my-jlc", text: PAGE }, as(agent));
    expect(r.proposals).toEqual([expect.objectContaining({ op: "set", rule: "track-width", min: 100_000, status: "open", origin: "ai", by: "claude-opus-5-5", quote: "1- and 2-layer: 0.10 / 0.10 mm (4 / 4 mil)" })]);
    expect(workspaceTechnologies(ws).find((t) => t.id === "my-jlc")!.rules[0]!.min).toBe(125_000);
    await expect((async () => h["layout.technology.decide"]({ id: "my-jlc", proposal: r.proposals[0]!.id, keep: true }, as(agent)))()).rejects.toThrow(/Only a person/);
    const d = await h["layout.technology.decide"]({ id: "my-jlc", proposal: r.proposals[0]!.id, keep: true }, as(ben));
    expect(d.proposal).toMatchObject({ status: "kept", decidedBy: "Ben" });
    expect(workspaceTechnologies(ws).find((t) => t.id === "my-jlc")!.rules[0]!.min).toBe(100_000);
  });

  it("an agent's proposals from a fab page are kept at once in Auto, labelled AI, unverified; quotes required", async () => {
    const { ws, h, as } = setup("direct");
    await expect((async () => h["layout.technology.propose"]({ id: "jlc-4layer-1.6mm", changes: [{ op: "set", rule: "plated-slot", min: 300_000, why: "page says 0.3" }] }, as(agent)))()).rejects.toThrow(/quote the line/);
    const r = await h["layout.technology.propose"]({ id: "jlc-4layer-1.6mm", changes: [{ op: "set", rule: "plated-slot", min: 300_000, quote: "Multi-layer: 0.30mm", source: "jlc-capabilities", why: "a made-up page line giving 0.3 mm (the shipped file has the real 0.35 mm)" }] }, as(agent));
    expect(r).toMatchObject({ kept: 1, open: 0 });
    expect(r.proposals[0]!.note).toMatch(/AI, unverified/);
    const t = workspaceTechnologies(ws).find((x) => x.id === "jlc-4layer-1.6mm")!;
    expect(t.rules.find((x) => x.id === "plated-slot")).toMatchObject({ min: 300_000, cite: expect.objectContaining({ quote: "Multi-layer: 0.30mm" }) });
    // In Manual the same stays open.
    const s2 = setup("propose");
    const r2 = await s2.h["layout.technology.propose"]({ id: "jlc-4layer-1.6mm", changes: [{ op: "set", rule: "plated-slot", min: 300_000, quote: "Multi-layer: 0.30mm", why: "x" }] }, s2.as(agent));
    expect(r2).toMatchObject({ kept: 0, open: 1 });
    expect(workspaceTechnologies(s2.ws).find((x) => x.id === "jlc-4layer-1.6mm")!.rules.find((x) => x.id === "plated-slot")!.min).toBe(350_000);
    // An agent in Manual can't write the whole file instead.
    await expect((async () => s2.h["layout.technology.save"]({ text: r2.text, replace: true }, s2.as(agent)))()).rejects.toThrow(/propose rule changes/);
  });

  it("records a fab's review of an order against a rule, people only", async () => {
    const { ws, h, as } = setup();
    await expect((async () => h["layout.technology.review"]({ id: "jlc-2layer-1.6mm", rule: "track-width", order: "Y1", result: "passed" }, as(agent)))()).rejects.toThrow(/Only a person/);
    const r = await h["layout.technology.review"]({ id: "jlc-2layer-1.6mm", rule: "track-width", order: "Y20261201-1", result: "passed", at: 100_000, note: "made as drawn" }, as(ben));
    expect(r.reviews).toBe(1);
    const file = readTechnologyFile(readFileSync(join(ws, r.path), "utf8"));
    expect(file.technology.rules[0]!.reviews).toEqual([{ by: "Ben", date: "2026-12-01", order: "Y20261201-1", result: "passed", at: 100_000, note: "made as drawn" }]);
  });

  it("imports KiCad rules into a workspace technology", async () => {
    const { ws, h, as } = setup();
    const k = technologyKicadRules(JLC_2LAYER);
    const r = await h["layout.technology.importKicad"]({ id: "jlc-from-kicad", name: "JLC from KiCad", dru: { text: druWithTechnology(undefined, k.dru), name: "jlc.kicad_dru" }, pro: { text: JSON.stringify({ board: { design_settings: { rules: k.setup } } }), name: "jlc.kicad_pro" } }, as(agent));
    expect(r.notCarried).toEqual([]);
    expect(r.technology).toMatchObject({ where: "kb", kind: "pcb", copper: 2 });
    expect(workspaceTechnologies(ws).find((t) => t.id === "jlc-from-kicad")!.rules.find((x) => x.id === "pad-to-silk")!.min).toBe(150_000);
  });

  it("fab notes: JLC rules last checked, a refresh suggested after 90 days, and a board copy that differs said", () => {
    const db = clockAmpBoard();
    expect(db.technology.id).toBe(JLC_2LAYER.id);
    expect(rulesCheckedLine(db, TECHNOLOGIES, "2026-12-03")).toBe("JLC rules last checked 2026-12-01 (2 days ago).");
    expect(rulesCheckedLine(db, TECHNOLOGIES, "2027-04-01")).toMatch(/\(121 days ago\): over 90 days, a refresh check is suggested/);
    const edited = TECHNOLOGIES.map((t) => (t.id === JLC_2LAYER.id ? { ...t, rules: t.rules.map((r) => (r.id === "track-width" ? { ...r, min: 90_000 } : r)) } : t));
    expect(rulesCheckedLine(db, edited, "2026-12-03")).toMatch(/board's own copy .* differs from the technology file/);
  });
});

/** A new knowledge base in a temp folder (its _kb/ starter files). */
function newKb(): string {
  const ws = mkdtempSync(join(tmpdir(), "zhinu-tech-kb-"));
  for (const [p, t] of Object.entries(newKbFiles("Tech test"))) {
    mkdirSync(join(ws, p, ".."), { recursive: true });
    writeFileSync(join(ws, p), t);
  }
  return ws;
}
const handlers = (ws: string) => technologyHandlers({ workspace: () => ws, direct: () => true, changed: () => {}, today: () => "2026-12-02", fetchText: async () => PAGE });
const migrations = (ws: string) => (existsSync(join(ws, KB_MIGRATIONS_DIR)) ? readdirSync(join(ws, KB_MIGRATIONS_DIR)).filter((f) => f.startsWith("technologies-")) : []);

describe("technologies/ in the knowledge base (D0449)", () => {
  it("the shipped files' versions and content hashes are pinned: changing one means bumping its version here and in the file", () => {
    // A seeded copy says it was copied from (version, hash). Change a shipped file's rules → bump its `version` and update this table.
    const pinned: Record<string, [number, string]> = {
      "jlc-2layer-1.6mm": [1, "b7608aa33b8997e5b8107a5b345176485b503ba3b6a264d315f5721922892ebe"],
      "jlc-2layer-1.6mm-2oz": [1, "8aa5f0073b3df2c8c9e01956392bf6c33d40ae9b5a643fc8a92da650871c8dda"],
      "jlc-4layer-1.6mm": [1, "e4416555b6a79b7d411cc783b5eab39260e423d90e76f0b91f040ac0abfcc330"],
      "jlc-6layer-1.6mm": [1, "0bd0277780d428c746bcacf2b19766e93f7579850c9c17592eb644f2d72cb7cf"],
      "gf180mcu": [2, "cc21e05949a3022a4e33c2ae8bb78575ab459a544401b0e8b415fd08c4544e84"],
    };
    expect(Object.fromEntries(SHIPPED_TECHNOLOGY_FILES.map((f) => [f.technology.id, [f.version, techContentHash(f.technology)]]))).toEqual(pinned);
  });

  it("the content hash is of the technology, not the file's text: key order and bookkeeping (checked dates, reviews) don't change it; a rule does", () => {
    const f = SHIPPED_TECHNOLOGY_FILES[0]!;
    const raw = JSON.parse(writeTechnologyFile(f)) as Record<string, unknown>;
    const reordered = Object.fromEntries(Object.entries(raw).reverse());
    expect(techContentHash(readTechnologyFile(reordered).technology)).toBe(techContentHash(f.technology));
    const t = f.technology;
    const bookkept = { ...t, sources: t.sources!.map((x) => ({ ...x, checked: "2030-01-01" })), rules: t.rules.map((r, i) => (i === 0 ? { ...r, cite: { ...r.cite!, read: "2030-01-01" }, reviews: [{ by: "Ben", date: "2030-01-01", order: "Y1", result: "passed" as const }] } : r)) };
    expect(techContentHash(bookkept)).toBe(techContentHash(t));
    expect(techContentHash({ ...t, rules: t.rules.map((r, i) => (i === 0 ? { ...r, min: (r.min ?? 0) + 1 } : r)) })).not.toBe(techContentHash(t));
  });

  it("a knowledge base is seeded once (recorded in _kb/), with versions, content hashes and a README; removing copies or the folder doesn't bring them back", async () => {
    const ws = newKb();
    const r = ensureTechnologies(ws, { now: () => "2026-12-02T21:00:00.000Z" });
    expect(r).toMatchObject({ created: true, seeded: [...TECHNOLOGIES.map((t) => t.id), ...SHIPPED_OTHER_TECHNOLOGY_FILES.map((r) => String(r.id))], moved: [], kept: [], failed: [] });
    expect(readdirSync(join(ws, "technologies")).sort()).toEqual([...TECHNOLOGIES.map((t) => t.id), ...SHIPPED_OTHER_TECHNOLOGY_FILES.map((r) => String(r.id)), "README.md"].sort());
    expect(JSON.parse(readFileSync(join(ws, SEED_RECORD), "utf8"))).toMatchObject({ kind: "technologies-seeded", copied: expect.arrayContaining(SHIPPED_TECHNOLOGY_FILES.map((f) => ({ technology: f.technology.id, version: f.version, sha256: techContentHash(f.technology) }))) });
    for (const f of SHIPPED_TECHNOLOGY_FILES) {
      const copy = readTechnologyFile(readFileSync(join(ws, "technologies", f.technology.id, "technology.json"), "utf8"));
      expect(copy.technology).toEqual(f.technology);
      expect(copy.shipped).toEqual({ id: f.technology.id, version: f.version, sha256: techContentHash(f.technology), copied: "2026-12-02T21:00:00.000Z" });
    }
    const l = (await handlers(ws)["layout.technology.list"]({}, { actor: ben })).technologies;
    expect(l.map((t) => [t.id, t.where, t.shipped])).toEqual(TECHNOLOGIES.map((t) => [t.id, "kb", { id: t.id, version: SHIPPED_TECHNOLOGY_FILES.find((f) => f.technology.id === t.id)!.version, edited: false }]));
    rmSync(join(ws, "technologies", "gf180mcu"), { recursive: true });
    expect(ensureTechnologies(ws)).toEqual({ created: false, seeded: [], moved: [], kept: [], failed: [] });
    rmSync(join(ws, "technologies"), { recursive: true });
    expect(ensureTechnologies(ws).seeded).toEqual([]);
    expect(existsSync(join(ws, "technologies"))).toBe(false);
  });

  it("the session seeds on its own only when Layout is on by a setting someone made, not by a source checkout or found data (D0127)", () => {
    expect(["kb", "user", "env", "checkout", "detected", "default"].filter(seedsOnItsOwn)).toEqual(["kb", "user", "env"]);
  });

  it("outside a knowledge base nothing is made; a folder that becomes one later is seeded then", () => {
    const ws = mkdtempSync(join(tmpdir(), "zhinu-tech-plain-"));
    expect(ensureTechnologies(ws)).toEqual({ created: false, seeded: [], moved: [], kept: [], failed: [] });
    expect(existsSync(join(ws, "technologies"))).toBe(false);
    for (const [p, t] of Object.entries(newKbFiles("Later"))) (mkdirSync(join(ws, p, ".."), { recursive: true }), writeFileSync(join(ws, p), t));
    expect(ensureTechnologies(ws).seeded).toHaveLength(TECHNOLOGIES.length + SHIPPED_OTHER_TECHNOLOGY_FILES.length); // five PCB / IC and JLCCNC sheet metal (Q0010)
  });

  it("a review or a refresh that only moves dates leaves a seeded copy unedited; a rule change marks it edited; Zhinü's file changing shows as differs", async () => {
    const ws = newKb();
    const h = handlers(ws);
    await h["layout.technology.review"]({ id: "jlc-2layer-1.6mm", rule: "track-width", order: "Y1", result: "passed" }, { actor: ben });
    await h["layout.technology.refresh"]({ id: "jlc-2layer-1.6mm" }, { actor: ben });
    const shippedOf = async (id: string) => (await h["layout.technology.list"]({}, { actor: ben })).technologies.find((t) => t.id === id)!.shipped;
    expect(await shippedOf("jlc-2layer-1.6mm")).toEqual({ id: "jlc-2layer-1.6mm", version: 1, edited: false });
    await h["layout.technology.propose"]({ id: "jlc-2layer-1.6mm", changes: [{ op: "set", rule: "track-width", min: 125_000, why: "our shop" }] }, { actor: ben });
    expect(await shippedOf("jlc-2layer-1.6mm")).toEqual({ id: "jlc-2layer-1.6mm", version: 1, edited: true });
    // A copy whose recorded hash isn't Zhinü's current file (Zhinü changed it since, with or without a version bump).
    const f = readTechnologyFile(readFileSync(join(ws, "technologies/jlc-4layer-1.6mm/technology.json"), "utf8"));
    expect(shippedState({ ...f, shipped: { ...f.shipped!, sha256: "0".repeat(64) } })).toEqual({ id: "jlc-4layer-1.6mm", version: 1, edited: true, differs: true });
  });

  it("save over a seeded copy keeps where it came from; saved under another id it doesn't carry it", async () => {
    const ws = newKb();
    ensureTechnologies(ws);
    const h = handlers(ws);
    const text = (await h["layout.technology.get"]({ id: "jlc-6layer-1.6mm" }, { actor: ben })).text;
    const bare = JSON.stringify((({ shipped: _s, version: _v, ...x }) => x)(JSON.parse(text) as Record<string, unknown>));
    await h["layout.technology.save"]({ text: bare, replace: true }, { actor: ben });
    const same = readTechnologyFile(readFileSync(join(ws, "technologies/jlc-6layer-1.6mm/technology.json"), "utf8"));
    expect(same).toMatchObject({ version: 1, shipped: { id: "jlc-6layer-1.6mm", version: 1 } });
    const r = await h["layout.technology.save"]({ text, id: "our-6layer" }, { actor: ben });
    expect(readTechnologyFile(readFileSync(join(ws, r.path), "utf8")).shipped).toBeUndefined();
    expect(r.technology.shipped).toBeUndefined();
  });

  it("an old common/technologies/ is still read and moved on the first write with one record; a clash stays and adds no records on later calls", async () => {
    const ws = newKb();
    const mine = { ...SHIPPED_TECHNOLOGY_FILES[0]!, technology: { ...JLC_2LAYER, id: "my-shop", name: "My shop" } };
    mkdirSync(join(ws, OLD_TECH_DIR), { recursive: true });
    writeFileSync(join(ws, OLD_TECH_DIR, "my-shop.tech.json"), writeTechnologyFile(mine));
    expect(workspaceTechnologies(ws).find((t) => t.id === "my-shop")?.name).toBe("My shop");
    const h = handlers(ws);
    expect((await h["layout.technology.get"]({ id: "my-shop" }, { actor: ben })).path).toBe("common/technologies/my-shop.tech.json");
    await h["layout.technology.save"]({ from: "my-shop", id: "my-shop-2", name: "My shop 2" }, { actor: ben });
    expect(existsSync(join(ws, "technologies/my-shop/technology.json"))).toBe(true);
    expect(existsSync(join(ws, "common"))).toBe(false);
    expect(readdirSync(join(ws, "technologies")).filter((f) => existsSync(join(ws, "technologies", f, "technology.json")))).toHaveLength(TECHNOLOGIES.length + SHIPPED_OTHER_TECHNOLOGY_FILES.length + 2); // the shipped ones seeded, my-shop moved in, my-shop-2
    expect(migrations(ws)).toHaveLength(1);
    expect(JSON.parse(readFileSync(join(ws, KB_MIGRATIONS_DIR, migrations(ws)[0]!), "utf8"))).toMatchObject({ kind: "technologies-folder", from: "common/technologies", to: "technologies", moved: ["my-shop.tech.json"], kept: [], failed: [] });
    // A file of the same name in both stays in common/ (the new one wins), and repeated calls neither record nor log it.
    mkdirSync(join(ws, OLD_TECH_DIR), { recursive: true });
    writeFileSync(join(ws, OLD_TECH_DIR, "my-shop.tech.json"), writeTechnologyFile({ ...mine, technology: { ...mine.technology, name: "Old copy" } }));
    for (let i = 0; i < 3; i++) {
      const r = ensureTechnologies(ws);
      expect(r).toMatchObject({ moved: [], kept: ["my-shop.tech.json"], failed: [] });
      expect(technologiesLine(r)).toBeUndefined();
    }
    await h["layout.technology.propose"]({ id: "my-shop-2", changes: [{ op: "set", rule: "track-width", min: 125_000, why: "x" }] }, { actor: ben });
    expect(migrations(ws)).toHaveLength(1);
    expect(workspaceTechnologies(ws).find((t) => t.id === "my-shop")?.name).toBe("My shop");
  });

  // A folder's mode doesn't stop a move on Windows: POSIX only (batch 40 q6).
  it.skipIf(process.getuid?.() === 0 || process.platform === "win32")("a file that can't be moved stays where it is, still read, and the record says so", () => {
    const ws = newKb();
    ensureTechnologies(ws);
    mkdirSync(join(ws, OLD_TECH_DIR), { recursive: true });
    writeFileSync(join(ws, OLD_TECH_DIR, "stuck.tech.json"), writeTechnologyFile({ ...SHIPPED_TECHNOLOGY_FILES[0]!, technology: { ...JLC_2LAYER, id: "stuck", name: "Stuck" } }));
    chmodSync(join(ws, OLD_TECH_DIR), 0o555); // the file can't leave the folder
    try {
      const r = ensureTechnologies(ws);
      expect(r.moved).toEqual([]);
      expect(r.failed).toEqual([expect.stringMatching(/^stuck\.tech\.json: /)]);
      expect(r.record).toBeDefined();
      expect(JSON.parse(readFileSync(join(ws, r.record!), "utf8")).failed).toHaveLength(1);
      expect(workspaceTechnologies(ws).find((t) => t.id === "stuck")?.name).toBe("Stuck");
    } finally {
      chmodSync(join(ws, OLD_TECH_DIR), 0o755);
    }
  });
});

describe("a newer shipped version: review it, then take it (D0466, batch 25 c5)", () => {
  /** Zhinü "ships" another version of a file for the length of `f` (every shipped file is v1 today). */
  const shipping = async (id: string, version: number, change: (t: Technology) => Technology, f: () => Promise<void>) => {
    const list = SHIPPED_TECHNOLOGY_FILES as TechnologyFile[];
    const i = list.findIndex((x) => x.technology.id === id);
    const was = list[i]!;
    list[i] = { ...was, version, technology: change(was.technology) };
    try {
      await f();
    } finally {
      list[i] = was;
    }
  };
  const v2 = (t: Technology): Technology => ({
    ...t,
    name: `${t.name} (2027)`,
    rules: [...t.rules.filter((r) => r.id !== t.rules.at(-1)!.id).map((r) => (r.id === "track-width" ? { ...r, min: 80_000 } : r)), { id: "new-rule", check: "width", layer: t.rules[0]!.layer, min: 90_000, why: "new in v2", source: "test" } as TechRule],
  });

  it("the differences rule by rule, nothing written; an agent in Manual can't take it; a person takes it whole, reviews kept, the old copy kept", async () => {
    const ws = newKb();
    ensureTechnologies(ws);
    const h = handlers(ws);
    const id = "jlc-2layer-1.6mm";
    const path = join(ws, "technologies", id, "technology.json");
    await h["layout.technology.review"]({ id, rule: "track-width", order: "Y1", result: "passed" }, { actor: ben });
    const last = JLC_2LAYER.rules.at(-1)!.id;
    // Not a copy of a shipped file: refused in words.
    await expect(Promise.resolve().then(() => h["layout.technology.update"]({ id: "nope" }, { actor: ben }))).rejects.toThrow(/No technology/);
    await h["layout.technology.save"]({ from: id, id: "our-shop" }, { actor: ben });
    await expect(Promise.resolve().then(() => h["layout.technology.update"]({ id: "our-shop" }, { actor: ben }))).rejects.toThrow(/isn't a copy of one of Zhinü's shipped technologies/);
    // Same as shipped: nothing to change.
    expect(await h["layout.technology.update"]({ id }, { actor: ben })).toMatchObject({ from: 1, to: 1, changes: [], taken: false });

    await shipping(id, 2, v2, async () => {
      const listed = (await h["layout.technology.list"]({}, { actor: ben })).technologies.find((t) => t.id === id)!;
      expect(listed.shipped).toEqual({ id, version: 1, edited: false, newer: 2, differs: true });
      const before = readFileSync(path, "utf8");
      const readmePath = join(ws, "technologies", id, "README.md");
      // A person's own line in the README's body stays through a take (batch 40 c3).
      writeFileSync(readmePath, `${readFileSync(readmePath, "utf8").trimEnd()}\n\nOur notes: ask the shop about via tenting.\n`);
      const readmeBefore = readTechnologyReadme(readFileSync(readmePath, "utf8"))!;
      expect(readmeBefore.meta.version).toBe(1);
      const r = await h["layout.technology.update"]({ id }, { actor: ben });
      expect(r).toMatchObject({ id, from: 1, to: 2, edited: false, taken: false });
      expect(r.changes.map((c) => [c.part, c.id, c.change])).toEqual([["rule", last, "removed"], ["rule", "track-width", "changed"], ["rule", "new-rule", "added"], ["setting", "name", "changed"]]);
      expect(r.changes.find((c) => c.id === "track-width")!.text).toMatch(/^rule track-width: min [\d.]+ mm → 0\.08 mm$/);
      expect(r.text).toMatch(/Zhinü ships v2\. Taking it would change: .*Take it with take/);
      expect(readFileSync(path, "utf8")).toBe(before);
      // An agent whose person reviews its changes: refused; it tells the person instead.
      const manual = technologyHandlers({ workspace: () => ws, direct: () => false, changed: () => {}, today: () => "2026-12-03" });
      await expect(Promise.resolve().then(() => manual["layout.technology.update"]({ id, take: true }, { actor: agent }))).rejects.toThrow(/Agent changes: Manual/);
      expect(readFileSync(path, "utf8")).toBe(before);
      // A person takes it: the file is v2, recorded as copied from v2, the order review kept on its rule, the old copy in _kb/local/migrations/ (Qixi Q0005).
      const t = await h["layout.technology.update"]({ id, take: true }, { actor: ben });
      expect(t).toMatchObject({ taken: true, path: `technologies/${id}/technology.json` });
      const now = readTechnologyFile(readFileSync(path, "utf8"));
      expect(now.version).toBe(2);
      expect(now.shipped).toMatchObject({ id, version: 2, sha256: techContentHash(v2(JLC_2LAYER)) });
      expect(now.technology.name).toBe(`${JLC_2LAYER.name} (2027)`);
      expect(now.technology.rules.find((x) => x.id === "track-width")).toMatchObject({ min: 80_000, reviews: [{ by: "Ben", order: "Y1", result: "passed" }] });
      expect(now.technology.rules.some((x) => x.id === last)).toBe(false);
      expect(now.provenance).toMatchObject({ by: "Ben", origin: "human", why: "took Zhinü's shipped v2 (was v1)" });
      const kept = readdirSync(join(ws, KB_MIGRATIONS_DIR)).filter((f) => f.startsWith(`technology-${id}-v1-`));
      expect(kept).toHaveLength(1);
      expect(readFileSync(join(ws, KB_MIGRATIONS_DIR, kept[0]!), "utf8")).toBe(before);
      expect((await h["layout.technology.list"]({}, { actor: ben })).technologies.find((x) => x.id === id)!.shipped).toEqual({ id, version: 2, edited: false });
      // Its README says the same as technology.json (batch 39 trial: it kept v1): version, copiedFrom, provenance, the
      // new name as title and heading (it was still the old one); the person's own line is kept.
      const readme = readTechnologyReadme(readFileSync(readmePath, "utf8"))!;
      expect(readme.meta).toMatchObject({ id, version: 2, copiedFrom: { id, version: 2 }, title: `${JLC_2LAYER.name} (2027)`, provenance: { by: "Ben", origin: "human", why: "took Zhinü's shipped v2 (was v1)" } });
      expect(readme.body).toContain(`# ${JLC_2LAYER.name} (2027)`);
      expect(readme.body).not.toContain(`# ${JLC_2LAYER.name}\n`);
      expect(readme.body).toContain("Our notes: ask the shop about via tenting.");
      expect(readdirSync(join(ws, "technologies", id)).sort()).toEqual(["README.md", "technology.json"]);
    });
  });

  it("a copy edited here is replaced only with replaceEdits; the edit is kept in the old copy", async () => {
    const ws = newKb();
    ensureTechnologies(ws);
    const h = handlers(ws);
    const id = "jlc-4layer-1.6mm";
    await h["layout.technology.propose"]({ id, changes: [{ op: "set", rule: "track-width", min: 125_000, why: "our shop" }] }, { actor: ben });
    await shipping(id, 2, v2, async () => {
      const r = await h["layout.technology.update"]({ id }, { actor: ben });
      expect(r).toMatchObject({ edited: true, from: 1, to: 2 });
      expect(r.text).toMatch(/edited here since/);
      await expect(Promise.resolve().then(() => h["layout.technology.update"]({ id, take: true }, { actor: ben }))).rejects.toThrow(/replaceEdits/);
      const t = await h["layout.technology.update"]({ id, take: true, replaceEdits: true }, { actor: ben });
      expect(t.taken).toBe(true);
      expect(readTechnologyFile(readFileSync(join(ws, "technologies", id, "technology.json"), "utf8")).technology.rules.find((x) => x.id === "track-width")!.min).toBe(80_000);
      const kept = readdirSync(join(ws, KB_MIGRATIONS_DIR)).find((f) => f.startsWith(`technology-${id}-v1-`))!;
      expect(readTechnologyFile(readFileSync(join(ws, KB_MIGRATIONS_DIR, kept), "utf8")).technology.rules.find((x) => x.id === "track-width")!.min).toBe(125_000);
    });
  });
});

describe("technologies as folders (batch 27 e13, Qixi Q0010)", () => {
  it("a PDK pin: where to get it when this machine hasn't it, the path when it has (recorded in _kb/local/ only)", async () => {
    const ws = newKb();
    ensureTechnologies(ws);
    expect(readFileSync(join(ws, "technologies/gf180mcu/README.md"), "utf8")).toMatch(/pin:\n {2}name: gf180mcu_fd_pr\n {2}version: 9f992d5/);
    // Recorded somewhere that has nothing: not installed, says where to get it.
    expect(setPdkInstall(ws, "gf180mcu", join(ws, "nowhere")).pdk).toEqual({ installed: false, where: "gf180mcu_fd_pr @ 9f992d5 from https://github.com/google/globalfoundries-pdk-libs-gf180mcu_fd_pr" });
    let gf = (await handlers(ws)["layout.technology.list"]({}, { actor: ben })).technologies.find((t) => t.id === "gf180mcu")!;
    expect(gf).toMatchObject({ pin: { name: "gf180mcu_fd_pr", version: "9f992d5" }, pdk: { installed: false } });
    // Installed (a folder there): its path, and only in _kb/local/technologies.json.
    mkdirSync(join(ws, "pdk"), { recursive: true });
    expect(setPdkInstall(ws, "gf180mcu", join(ws, "pdk")).pdk).toMatchObject({ installed: true, path: join(ws, "pdk") });
    gf = (await handlers(ws)["layout.technology.list"]({}, { actor: ben })).technologies.find((t) => t.id === "gf180mcu")!;
    expect(gf.pdk).toMatchObject({ installed: true, path: join(ws, "pdk") });
    expect(readFileSync(join(ws, "technologies/gf180mcu/README.md"), "utf8")).not.toContain(ws);
    expect(() => setPdkInstall(ws, "jlc-2layer-1.6mm", ws)).toThrow(/isn't pinned/);
  });

  it("a technology of another kind (sheet-metal) is seeded, loads and lists, and isn't offered to the layout", async () => {
    const ws = newKb();
    ensureTechnologies(ws);
    expect(readdirSync(join(ws, "technologies/jlccnc-sheet-metal")).sort()).toEqual(["README.md", "technology.json"]);
    const l = await handlers(ws)["layout.technology.list"]({}, { actor: ben });
    expect((l.others ?? []).map((t) => [t.id, t.kind]).sort()).toEqual([["jlc3dp-fdm", "additive"], ["jlccnc-cnc-milling", "cnc-milling"], ["jlccnc-sheet-metal", "sheet-metal"], ["prusa-fdm-0.4", "additive"], ["prusa-nextruder-0.4", "additive"]]);
    expect(l.others!.filter((t) => t.id === "jlccnc-sheet-metal")).toEqual([{ id: "jlccnc-sheet-metal", name: "JLCCNC sheet metal (laser cut, bent)", kind: "sheet-metal", where: "kb", version: 1, path: "technologies/jlccnc-sheet-metal/technology.json" }]);
    expect(l.technologies.map((t) => t.id)).not.toContain("jlccnc-sheet-metal");
    expect(workspaceTechnologies(ws).map((t) => t.id)).not.toContain("jlccnc-sheet-metal");
    // A knowledge base seeded before it shipped gets it once; removed, it doesn't come back.
    const old = newKb();
    mkdirSync(join(old, "_kb/local"), { recursive: true });
    writeFileSync(join(old, SEED_RECORD), JSON.stringify({ schemaVersion: 1, kind: "technologies-seeded", copied: TECHNOLOGIES.map((t) => ({ technology: t.id, version: 1, sha256: "x" })) }));
    expect(ensureTechnologies(old).seeded).toEqual(SHIPPED_OTHER_TECHNOLOGY_FILES.map((r) => String(r.id)));
    rmSync(join(old, "technologies/jlccnc-sheet-metal"), { recursive: true });
    expect(ensureTechnologies(old).seeded).toEqual([]);
  });

  it("a shipped id already there when seeding is recorded too, so deleting it later doesn't seed it back (review 6)", () => {
    const ws = newKb();
    mkdirSync(join(ws, "technologies/jlccnc-sheet-metal"), { recursive: true });
    writeFileSync(join(ws, "technologies/jlccnc-sheet-metal/technology.json"), JSON.stringify(SHIPPED_OTHER_TECHNOLOGY_FILES[0]));
    const r = ensureTechnologies(ws);
    expect(r.seeded).not.toContain("jlccnc-sheet-metal");
    expect(JSON.parse(readFileSync(join(ws, SEED_RECORD), "utf8")).copied).toContainEqual(expect.objectContaining({ technology: "jlccnc-sheet-metal", present: true }));
    rmSync(join(ws, "technologies/jlccnc-sheet-metal"), { recursive: true });
    expect(ensureTechnologies(ws).seeded).toEqual([]);
    expect(existsSync(join(ws, "technologies/jlccnc-sheet-metal"))).toBe(false);
  });

  it("a write goes to the folder; an older <id>.tech.json goes to the backups (never read under the folder's)", async () => {
    const ws = newKb();
    mkdirSync(join(ws, "technologies"), { recursive: true });
    writeFileSync(join(ws, "technologies/my-shop.tech.json"), writeTechnologyFile({ technology: { ...JLC_2LAYER, id: "my-shop", name: "My shop" }, proposals: [] }));
    expect(workspaceTechnologies(ws).find((t) => t.id === "my-shop")?.name).toBe("My shop");
    const r = await handlers(ws)["layout.technology.propose"]({ id: "my-shop", changes: [{ op: "set", rule: "track-width", min: 125_000, why: "x" }] }, { actor: ben });
    expect(r.path).toBe("technologies/my-shop/technology.json");
    expect(existsSync(join(ws, "technologies/my-shop.tech.json"))).toBe(false);
    expect(readdirSync(join(ws, "_kb/local/backups/technologies")).some((f) => f.startsWith("my-shop.tech.json-"))).toBe(true);
    expect(readFileSync(join(ws, "technologies/my-shop/README.md"), "utf8")).toMatch(/^---\nid: my-shop\nkind: pcb\ntitle: My shop\n/);
  });
});
