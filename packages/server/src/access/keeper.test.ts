/** What whoever owns a knowledge base may do inside it, and that none of it leads out (Qixi Q0140): each method, on a live session behind a front. */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AccessLevel, connectSession, type Methods, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket as WS } from "ws";
import { FRONT_KEY_HEADER, GateBehindFront, type KbMember } from "../behind-front.ts";
import { serve } from "../index.ts";
import { checkKeeper, KEEPER, linksOut, staysInside } from "./keeper.ts";
import { METHOD_ACCESS } from "./methods.ts";
import { DEFAULT_LIMITS } from "./server-mode.ts";
import { AccessStore } from "./store.ts";

const REPO = join(import.meta.dirname, "../../../.."), top = realpathSync(mkdtempSync(join(tmpdir(), "qixi-keeper-")));
const kb = join(top, "kbs/abc"), other = join(top, "kbs/other"), config = join(top, "config");
process.env.ZHINU_KB = kb;
process.env.ZHINU_CONFIG_DIR = join(config, "kbs/abc");
process.env.ZHINU_FEATURES = "all";

/** What each is asked with: the shape its handler reads, so that a path put in any place of it gets as far as it can. */
const pic = { mediaType: "image/jpeg", data: "/9j/4AAQSkZJRg==" };
const SAMPLES: Record<string, Record<string, unknown>> = {
  "files.delete": { root: "kb", paths: ["projects/board-1"], why: "w" }, "files.trash": { all: true }, "files.restore": { id: "x" }, "files.decideDelete": { id: "x", decision: "accepted" },
  "layout.remove": { why: "w" }, "schematic.remove": { why: "w" }, "sim.runs.remove": { dir: "runs/x" }, "sim.runs.clean": { keep: 3 },
  "cell.move": { cell: "cards/a", project: "board-1", folder: "sub", dryRun: true },
  "features.set": { id: "faults", on: true }, "features.decide": { id: "faults", allow: true }, "kb.conflicts.resolve": { file: "projects/x.md", id: "1", take: "before" },
  "libraries.create": { name: "Ours", title: "Ours" }, "libraries.decide": { library: "Ours", cell: "R", keep: true }, "libraries.addPart": { library: "Ours", name: "R", key: "k", symbol: "Device:R", part: "R1", footprint: "R:R" },
  "libraries.saveSymbol": { library: "Ours", cell: "R", symbol: { libId: "Ours:R", pins: [] } }, "libraries.editCell": { library: "Ours", cell: "R", board: "off", plugsInto: { connector: "x", mate: { library: "Ours", cell: "J" } } }, "libraries.inferSources": { check: true },
  "partsPolicy.set": { order: ["x"] }, "masks.set": { id: "m", on: true, scope: "kb" }, "masks.none": { scope: "kb" }, "masks.put": { mask: { id: "m", title: "M", rules: [{ match: { cell: "R" } }] } },
  "masks.inventory.set": { mask: "drawer", match: { mpn: "X" }, count: 3 }, "masks.inventory.import": { mask: "drawer", text: "MPN,Count\nX,1", name: "a.csv" },
  "models3d.add": { footprint: "R:R", cell: "Ours/R", name: "a.step", base64: "QUJD" }, "models3d.check": { footprint: "R:R", model: "m" }, "models3d.choose": { footprint: "R:R", model: "m", reason: "r", mpn: "X" },
  "models3d.generate": { footprint: "R:R", value: "1k", mpn: "X" }, "models3d.verify": { footprint: "R:R", model: "m", level: "verified", note: "n" }, "sim.model.review": { id: "m", level: "verified" },
  "datasheet.read": { base64: "JVBERi0=", name: "a.pdf", mpn: "X", manufacturer: "M", makerUrl: "https://example.com/a.pdf" }, "datasheet.family.propose": { mpn: "X", library: "Ours", cell: { name: "F" } },
  "datasheet.edit": { mpn: "X", ops: [{ op: "x", path: "a" }] }, "datasheet.symbol.propose": { mpn: "X", package: "P", name: "S" }, "datasheet.symbol.make": { name: "S", pins: [{ number: "1", name: "A" }] }, "datasheet.symbol.decide": { name: "S", keep: true },
  "datasheet.footprint.propose": { mpn: "X", drawing: "d", name: "F" }, "datasheet.footprint.crossCheck": { name: "F", others: [{ path: "a" }] }, "datasheet.footprint.decide": { name: "F", keep: true },
  "datasheet.claim.add": { path: "libraries/Ours/R", mpn: "X", claim: { id: "c", quantity: "v", value: "1" } }, "datasheet.claim.edit": { path: "libraries/Ours/R", mpn: "X", id: "c", set: { value: "1" } },
  "datasheet.figure.add": { path: "libraries/Ours/R", mpn: "X", figure: { id: "f", title: "t", x: { quantity: "a" }, y: { quantity: "b" }, csv: "a,b\n1,2" } }, "datasheet.issue.raise": { path: "libraries/Ours/R", mpn: "X", issue: { id: "i", type: "missing", about: ["c"], text: "t" } },
  "datasheet.groups.set": { path: "libraries/Ours/R", mpn: "X", variants: "v", groups: [{ id: "g", variants: ["a"] }] }, "datasheet.source.add": { path: "libraries/Ours/R", mpn: "X", source: { name: "n", kept: "a.pdf", url: "https://example.com" } },
  "layout.technology.save": { id: "ours", from: "jlc-2", name: "Ours", replace: true }, "layout.technology.propose": { id: "ours", changes: [{ op: "set", rule: "r", min: 1, why: "w", source: "s" }] }, "layout.technology.decide": { id: "ours", proposal: "p", keep: true },
  "layout.technology.review": { id: "ours", rule: "r", order: "o", result: "passed" }, "layout.technology.update": { id: "ours" }, "layout.technology.importKicad": { id: "ours", name: "Ours", base: "b", dru: { text: "(version 1)\n", name: "a.kicad_dru" } }, "layout.technology.refresh": { id: "ours", source: "s", text: "Minimum 0.1 mm\n" },
  "units.create": { serial: "S1", type: "board", item: "board-1", title: "t" }, "units.log": { serial: "S1", event: { kind: "note", text: "t", files: ["a"] } }, "units.install": { parent: "S1", slot: "A1", child: "S2" }, "units.remove": { parent: "S1", slot: "A1" },
  "units.applyRework": { from: "S1", id: "e", to: ["S2"] }, "units.scan": { raw: "S1" }, "units.traveler": { serial: "S1" }, "units.config": { set: { prefix: "S" } }, "units.photo": { serial: "S1", image: pic, caption: "c" },
  "bringup.run.start": { serial: "S1" }, "bringup.run.record": { serial: "S1", id: "r", step: "s", values: [{ check: 0, value: 1, source: "x" }] },
  "diagnosis.start": { serial: "S1", run: "r" }, "diagnosis.observe": { serial: "S1", id: "d", observations: [{ observable: "x", state: "s", value: 1, source: "x" }] }, "diagnosis.rank": { serial: "S1", id: "d" }, "diagnosis.next": { serial: "S1", id: "d" }, "diagnosis.ruleOut": { serial: "S1", id: "d", row: "r", why: "w" }, "diagnosis.confirm": { serial: "S1", id: "d", row: "r", repaired: true },
  "niulang.library.add": { item: "screw-m3x8", library: "Ours", cell: "Screw" },
};
/** The same with one text in it replaced, for each text a handler could take for a place. */
function* each(x: unknown, by: string, key = ""): Generator<unknown> {
  if (typeof x === "string") return void (["why", "note", "title", "reason", "caption"].includes(key) || (yield by));
  if (Array.isArray(x)) for (const [i, y] of x.entries()) for (const z of each(y, by, key)) yield x.with(i, z);
  else if (x && typeof x === "object") for (const [k, v] of Object.entries(x)) for (const z of each(v, by, k)) yield { ...x, [k]: z };
}

let http: Server, port = 0, gate: GateBehindFront;
const store = new AccessStore(config), cookie: Record<string, string> = {}, open: SessionClient[] = [], members: KbMember[] = [];
async function page(person: string, headers: Record<string, string> = { cookie: cookie[person]! }, kind: "human" | "agent" = "human"): Promise<SessionClient> {
  const all = { host: "q.example.com", ...(headers["authorization"] ? {} : { origin: "https://q.example.com" }), "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https", [FRONT_KEY_HEADER]: "k", ...headers };
  const Socket = class extends WS { constructor(url: string) { super(url, { headers: all }); } } as never;
  const c = await connectSession(`ws://127.0.0.1:${port}/rpc`, kind === "human" ? { kind, id: person } : { kind, id: "p", model: "m", provider: "p" }, Socket, 20_000);
  open.push(c);
  return c;
}
const why = (p: Promise<unknown>) => p.then(() => "", (e: Error) => e.message || "refused");
const call = (c: SessionClient, m: string, p: unknown) => why(c.call(m as keyof Methods, p as never));
const REFUSED = /server admin/;
/** Those this session has; Niulang's come with its add-on (apps/qixi) and are asked of the guard itself. */
const HERE = Object.entries(SAMPLES).filter(([m]) => !m.startsWith("niulang."));
/** Everything beside the knowledge base, with what is in it. */
const outside = () => {
  const all: Record<string, string> = {};
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const at = join(d, e.name);
      if (at === kb || at === config) continue;
      if (e.isDirectory()) walk(at);
      else all[at] = readFileSync(at, "utf8");
    }
  };
  walk(top);
  return all;
};
let kim: SessionClient, ed: SessionClient, ada: SessionClient;

beforeAll(async () => {
  cpSync(join(REPO, "fixtures/cards/kb"), kb, { recursive: true });
  for (const d of [other, process.env.ZHINU_CONFIG_DIR!]) mkdirSync(d, { recursive: true });
  writeFileSync(join(other, "secret.md"), "theirs");
  for (const [person, level] of [["Ada", "owner"], ["Kim", "editor"], ["Ed", "editor"], ["Vi", "viewer"]] as [string, AccessLevel][]) {
    cookie[person] = `__Host-qixi_device=${store.redeem(store.invite({ person, level, by: "t" }).code, "t")!.token}`;
    members.push({ id: store.personId(person)!, level: person === "Ada" ? "owner" : level, ...(person === "Kim" ? { keeps: true as const } : {}) });
  }
  gate = new GateBehindFront({ server: { origin: "https://q.example.com", host: "q.example.com", limits: DEFAULT_LIMITS }, signInDir: config, key: "k", prefix: "/k/abc" });
  gate.setMembers(members);
  http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") }, { gate });
  port = (http.address() as AddressInfo).port;
  [kim, ed, ada] = [await page("Kim"), await page("Ed"), await page("Ada")];
}, 60_000);
afterAll(() => {
  for (const c of open) c.close();
  http?.close();
  gate?.close();
  rmSync(top, { recursive: true, force: true });
});

describe("an owner of a knowledge base", () => {
  it("has a list of their own, each needing more than an editor's right, and each tried here", () => {
    expect(Object.keys(SAMPLES).sort()).toEqual(Object.keys(KEEPER).sort());
    for (const m of Object.keys(KEEPER)) if (!m.startsWith("niulang.")) expect((METHOD_ACCESS as Record<string, string>)[m], m).toBe("owner");
    expect(kim.hello.access).toMatchObject({ level: "editor", keeps: true });
    expect(ed.hello.access).not.toHaveProperty("keeps");
  });

  it("reaches none of what is the server admin's: every other method that needs one", async () => {
    const closed = Object.entries(METHOD_ACCESS).filter(([m, l]) => l === "owner" && !(m in KEEPER)).map(([m]) => m);
    expect(closed.length).toBeGreaterThan(100);
    for (const m of closed) expect(await call(kim, m, {}), m).toMatch(/owner|admin/i);
    // The machine, by name, should somebody add a line to the list without thinking.
    for (const m of Object.keys(KEEPER)) expect(m).not.toMatch(/^(python|lab|server|access|backups|ai|folder|explorer|code|arduino|port|project)\.|terminal|browse|reveal/i);
  });

  it("each of them is refused to an editor, and gets past the door for an owner", async () => {
    for (const [m, p] of HERE) {
      if (m === "files.delete") continue; // below
      expect(await call(ed, m, p), m).toMatch(/owner|admin/i);
      expect(await call(kim, m, p), m).not.toMatch(REFUSED);
    }
  }, 60_000);

  it("a place outside is refused wherever it stands in what is asked", async () => {
    const before = outside();
    for (const bad of ["../other/secret.md", "projects/../../other/secret.md", "..", join(other, "secret.md"), "~/x", "file:///etc/passwd", "C:\\x\\y", "\\\\host\\x", "a\\..\\..\\b"]) for (const [m, p] of HERE) for (const q of each(p, bad)) {
      expect(await call(kim, m, q), `${m} ${JSON.stringify(q)}`).toMatch(/server admin|Not allowed/);
      }
    expect(outside()).toEqual(before);
    const guard = { kbPath: () => undefined } as never, add = SAMPLES["niulang.library.add"]!;
    expect(() => checkKeeper("niulang.library.add", add, guard, kb)).not.toThrow();
    for (const q of [...each(add, "../x"), { ...add, out: "a" }, { ...add, path: "a" }]) expect(() => checkKeeper("niulang.library.add", q as Record<string, unknown>, guard, kb), JSON.stringify(q)).toThrow(REFUSED);
  }, 60_000);

  it("the handlers don't write outside either, for somebody whom nothing here stops", async () => {
    const before = outside();
    for (const bad of ["../../other/new", "../../../other/new", join(other, "new")]) for (const [m, p] of HERE) for (const q of each(p, bad)) await call(ada, m, q);
    expect(outside()).toEqual(before);
  }, 120_000);

  it("finds a link that leads out, without following it", () => {
    const alone = join(top, "alone");
    mkdirSync(join(alone, "a/b"), { recursive: true });
    for (const [to, found] of [["/", "a/b/l"], ["..", undefined], ["../../..", "a/b/l"], [`${alone}-too`, "a/b/l"], ["../../../alone", undefined]] as const) {
      symlinkSync(to, join(alone, "a/b/l"));
      expect(linksOut(alone), to).toBe(found);
      rmSync(join(alone, "a/b/l"));
    }
    rmSync(alone, { recursive: true });
  });

  it("a link that leads out, or nowhere, stops every one of them; one that stays inside doesn't", async () => {
    const at = join(kb, "projects/board-1/out");
    symlinkSync(join(kb, "projects/cards"), at);
    expect(linksOut(kb)).toBeUndefined();
    rmSync(at);
    for (const to of [other, join(other, "secret.md"), join(other, "notyet"), "../../../other"]) {
      symlinkSync(to, at);
      expect(linksOut(kb)).toBe("projects/board-1/out");
      for (const [m, p] of HERE) expect(await call(kim, m, p), m).toMatch(REFUSED);
      rmSync(at);
    }
    expect(readFileSync(join(other, "secret.md"), "utf8")).toBe("theirs");
  }, 60_000);

  it("deletes a project to the trash and brings it back; not a chat, a hidden file or the knowledge base's own records", async () => {
    for (const path of ["_kb/ownership.md", "projects/board-1/chat/x.jsonl", ".qixi", "outside.md"]) expect(await call(kim, "files.delete", { paths: [path], confirm: true }), path).toMatch(REFUSED);
    mkdirSync(join(kb, "projects/gone"), { recursive: true });
    writeFileSync(join(kb, "projects/gone/README.md"), "---\ntitle: Gone\n---\nx\n");
    expect(await call(ed, "files.delete", { paths: ["projects/gone"], confirm: true })).toMatch(/owner|admin/i);
    const r = await kim.call("files.delete", { paths: ["projects/gone"], confirm: true, name: "gone" });
    expect(r).toMatchObject({ status: "deleted" });
    expect(existsSync(join(kb, "projects/gone"))).toBe(false);
    const { entries } = await kim.call("files.trash", {});
    await kim.call("files.restore", { id: entries[0]!.id });
    expect(existsSync(join(kb, "projects/gone/README.md"))).toBe(true);
  });

  it("makes a library and turns an add-on on; a file of the server's disk, its network and a serial port stay shut", async () => {
    expect(await call(kim, "libraries.create", { name: "Team" })).toBe("");
    expect(existsSync(join(kb, "libraries/Team"))).toBe(true);
    for (const [m, p] of [
      ["datasheet.read", { path: "a.pdf" }], ["datasheet.read", { url: "https://example.com/a.pdf" }], ["datasheet.read", { fileId: "x" }], ["models3d.add", { footprint: "R:R", path: "a.step" }],
      ["layout.technology.refresh", { id: "x" }], ["layout.technology.importKicad", { id: "x", name: "x", pro: { path: "a.kicad_pro" } }], ["units.create", { type: "board", dut: { port: "ttyUSB0" } }], ["units.photo", { serial: "S1", id: "x" }],
    ] as const) expect(await call(kim, m, p), m).toMatch(REFUSED);
    // What an editor's call may not carry, an owner's may not either.
    expect(await call(kim, "libraries.saveSymbol", { library: "Team", cell: "R", symbol: { fields: { "Sim.Library": "/etc/passwd" } } })).toMatch(/admin|owner/i);
  });

  it("stops being one at once, and a program's key never is one", async () => {
    const key = store.addProgram("Kim", "laptop");
    const program = await page("Kim", { authorization: `Bearer ${key.key}` }, "agent");
    expect(program.hello.access).not.toHaveProperty("keeps");
    expect(await call(program, "libraries.create", { name: "ByKey" })).toMatch(/owner|admin/i);
    gate.setMembers(members.map(({ id, level }) => ({ id, level })));
    expect(await call(kim, "libraries.create", { name: "Late" })).toMatch(/owner|admin/i);
    // `keeps` with a viewer's level is a mistake somewhere else: nothing more than looking.
    gate.setMembers(members.map((m) => (m.keeps ? { ...m, level: "viewer" } : m)));
    expect(await call(kim, "libraries.create", { name: "Late" })).toMatch(/owner|admin/i);
    gate.setMembers(members);
    expect(existsSync(join(kb, "libraries/Late"))).toBe(false);
  });
});

it("what a place outside is, and what only looks like one", () => {
  for (const ok of [{ pin: "/RESET" }, { url: "https://example.com/a/../b".replace("/../", "/") }, { range: "0..5" }, { data: pic.data }, { text: "a\n../b" }, { why: "../x" }, { libId: "Device:R" }]) expect(() => staysInside(ok), JSON.stringify(ok)).not.toThrow();
  for (const bad of [{ data: "../x" }, { path: "../x\ny" }, { paths: ["a\n/../../../x"] }, { cell: "..\\x\r" }, { why: ["../x"] }, { a: { b: ["/etc/passwd"] } }, { x: " /etc/x" }, { x: "a\0b" }, { x: "//host/x" }]) expect(() => staysInside(bad), JSON.stringify(bad)).toThrow(REFUSED);
});
