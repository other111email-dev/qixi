/**
 * Fab files and pours (batch 47, item 4): no fab file is written with a pour's old copper, or without its copper,
 * in silence. The app's call, the agent's tools (`write_fab_files`, `write_jlc_fab_package`) and the CLI refuse with
 * the same words, opening the layout says it, and after a refill all of them write. A layout whose pours nobody
 * filled here (a KiCad board just read in) is written with a warning: it can't be told.
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTool, type ToolContext } from "@zhinu/agent";
import { topCell } from "@zhinu/board";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { runFab } from "../../cli/src/fab.ts";
import { serve } from "./index.ts";
import { readLayoutPathPours } from "./layout-store.ts";
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "layout,fab";
writeFileSync(join(process.env.ZHINU_CONFIG_DIR, "roles.json"), JSON.stringify({ people: {} }));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "test-agent", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" };

const fixtures = mkdtempSync(join(tmpdir(), "zhinu-fx-"));
for (const name of ["one", "two", "three", "four", "five", "six", "seven"]) {
  mkdirSync(join(fixtures, name));
  copyFileSync(join(REPO, "fixtures/kicad/rc_filter/rc_filter.kicad_sch"), join(fixtures, name, `${name}.kicad_sch`));
  copyFileSync(join(REPO, "fixtures/board/tiny/tiny.kicad_pcb"), join(fixtures, name, `${name}.kicad_pcb`));
}

let url = "";
let close: () => void;
const start = async () => {
  const http = await serve(0, { fixtures });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
};
beforeAll(start);
afterAll(() => close());

const connect = (a: Actor) => connectSession(url, a, WebSocket as never);
const toolCtx = (c: SessionClient): ToolContext => ({ call: ((m: string, p: unknown) => c.call(m as never, p as never)) as ToolContext["call"], project: async () => null as never });
const mm = (v: number) => Math.round(v * 1e6);
const findView = (dir: string, cell: string): string => {
  for (const e of readdirSync(dir, { withFileTypes: true, recursive: true }) as unknown as { name: string; parentPath: string }[]) {
    if (e.name === "layout.jsonl" && e.parentPath.includes(cell)) return e.parentPath;
  }
  throw new Error(`no layout.jsonl of ${cell} in ${dir}`);
};

/** Every way fab files are written: what each said, and whether it wrote. */
async function everyWay(human: SessionClient, bot: SessionClient, cell: string) {
  const view = findView(process.env.ZHINU_KB!, cell);
  const out = mkdtempSync(join(tmpdir(), "zhinu-fab-out-"));
  const says = async (f: () => Promise<unknown>) => {
    try {
      const r = await f();
      return { wrote: true, text: typeof r === "string" ? r : JSON.stringify(r) };
    } catch (e) {
      return { wrote: false, text: (e as Error).message };
    }
  };
  const byTool = async (name: string) => {
    const r = await runTool(name, {}, toolCtx(bot));
    return { wrote: !r.isError, text: r.text };
  };
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    return {
      app: await says(() => human.call("layout.fab.write", { dir: join(out, "app") })),
      jlc: await says(() => human.call("fab.jlc", {})),
      write_fab_files: await byTool("write_fab_files"),
      write_jlc_fab_package: await byTool("write_jlc_fab_package"),
      cli: await says(async () => {
        await runFab(["write", view, join(out, "cli")], {});
        return log.mock.calls.flat().join("\n");
      }),
      files: existsSync(join(out, "app")) || existsSync(join(out, "cli")),
    };
  } finally {
    log.mockRestore();
    rmSync(out, { recursive: true, force: true });
  }
}
const WAYS = ["app", "jlc", "write_fab_files", "write_jlc_fab_package", "cli"] as const;

async function open(cell: string) {
  const human = await connect(ben), bot = await connect(agent);
  await human.call("cell.open", { id: `fixture/${cell}` });
  await human.call("layout.start", { from: "board" });
  await bot.call("cell.open", { id: `fixture/${cell}` });
  return { human, bot, done: () => (human.close(), bot.close()) };
}
const track = (y: number) => ({ op: "add_shape" as const, shape: { layer: "In1.Cu", net: "VCC", purpose: "track" as const, geom: { type: "path" as const, points: [{ x: mm(105), y: mm(y) }, { x: mm(120), y: mm(y) }], width: mm(0.25) } } });

describe("fab files never carry a pour's old copper in silence", () => {
  it("copper moved after the last fill: every way refuses in the same words, the layout says it on opening, a refill settles it", { timeout: 120_000 }, async () => {
    const { human, bot, done } = await open("one");
    await human.call("layout.pour.fill", {});
    expect((await human.call("layout.get", {})).pours).toBeUndefined();
    const fine = await everyWay(human, bot, "one");
    for (const w of WAYS) expect(fine[w], w).toMatchObject({ wrote: true });
    for (const w of WAYS) expect(fine[w].text, w).not.toMatch(/Refill/);

    await human.call("layout.edit", { ops: [track(110) as never] });
    const old = await everyWay(human, bot, "one");
    for (const w of WAYS) {
      expect(old[w], w).toMatchObject({ wrote: false });
      expect(old[w].text, w).toMatch(/Zone 1 \(GND\) on In1\.Cu.*older than the layout/s);
      expect(old[w].text, w).toMatch(/Refill/);
    }
    expect(old.files).toBe(false);
    expect((await human.call("layout.get", {})).pours).toMatch(/Zone 1 \(GND\).*older than the layout/);
    expect((await runTool("get_layout_parts", {}, toolCtx(bot))).text).toMatch(/Zone 1 \(GND\).*older than the layout/);

    // Undo brings back the layout the pour was filled for; Redo makes it old again.
    await human.call("layout.undo", {});
    expect((await human.call("layout.get", {})).pours).toBeUndefined();
    await human.call("layout.redo", {});
    expect((await human.call("layout.get", {})).pours).toBeTruthy();

    await human.call("layout.pour.fill", {});
    const again = await everyWay(human, bot, "one");
    for (const w of WAYS) expect(again[w], `${w}: ${again[w].text}`).toMatchObject({ wrote: true });
    done();
  });

  it("a pour drawn and never filled: refused, not written without copper", { timeout: 120_000 }, async () => {
    const { human, bot, done } = await open("two");
    await human.call("layout.pour.fill", {});
    await human.call("layout.edit", { ops: [{ op: "add_zone", zone: { net: "GND", layers: ["B.Cu"], fills: [], outline: [{ x: mm(101), y: mm(101) }, { x: mm(129), y: mm(101) }, { x: mm(129), y: mm(129) }, { x: mm(101), y: mm(129) }] } }] });
    const r = await everyWay(human, bot, "two");
    for (const w of WAYS) {
      expect(r[w], w).toMatchObject({ wrote: false });
      expect(r[w].text, w).toMatch(/Zone 2 \(GND\) on B\.Cu.*no copper/s);
    }
    // Filled alone, it has copper; the other pour hasn't been looked at since the change.
    await human.call("layout.pour.fill", { zones: [1] });
    await expect(human.call("layout.fab.write", {})).rejects.toThrow(/Zone 1 \(GND\) on In1\.Cu.*older/s);
    // Files with none of a pour's layers don't depend on it.
    expect((await human.call("layout.fab.write", { layers: ["Edge.Cuts"] })).files.length).toBeGreaterThan(0);
    await human.call("layout.pour.fill", {});
    const all = await everyWay(human, bot, "two");
    for (const w of WAYS) expect(all[w], `${w}: ${all[w].text}`).toMatchObject({ wrote: true });
    done();
  });

  it("is still known after the server starts again, and after the file changed outside Zhinü", { timeout: 120_000 }, async () => {
    const { human, done } = await open("three");
    await human.call("layout.pour.fill", {});
    const view = findView(process.env.ZHINU_KB!, "three");
    await human.call("layout.edit", { ops: [track(112) as never] });
    done();
    close();
    await start();
    const c = await connect(ben);
    await c.call("cell.open", { id: "fixture/three" });
    expect((await c.call("layout.get", {})).pours).toMatch(/older than the layout/);
    await expect(c.call("layout.fab.write", {})).rejects.toThrow(/older than the layout/);
    await c.call("layout.pour.fill", {});
    await c.call("layout.fab.write", {});
    c.close();
    close();
    // As a git pull would: a track more in the file, the fills of before beside it.
    const f = join(view, "layout.jsonl"), lines = readFileSync(f, "utf8").split("\n");
    const t = lines.find((l) => l.includes('"purpose":"track"'))!;
    writeFileSync(f, [...lines.filter((l) => l !== t)].join("\n"));
    await start();
    const d = await connect(ben);
    await d.call("cell.open", { id: "fixture/three" });
    await expect(d.call("layout.fab.write", {})).rejects.toThrow(/older than the layout/);
    d.close();
  });

  it("a KiCad board's own fills: written, with a line that it can't be told; changed here since, refused", { timeout: 120_000 }, async () => {
    const human = await connect(ben), bot = await connect(agent);
    await human.call("cell.open", { id: "fixture/four" });
    await bot.call("cell.open", { id: "fixture/four" });
    // From the .kicad_pcb itself.
    const pcb = await human.call("layout.fab.write", {});
    expect(pcb.from).toBe("kicad_pcb");
    expect(pcb.warnings.join(" ")).toMatch(/Zone 1 \(GND\).*can't be told/);
    expect((await runTool("write_jlc_fab_package", {}, toolCtx(bot))).text).toMatch(/Zone 1 \(GND\).*can't be told/);
    // Started from it here, nothing changed yet.
    await human.call("layout.start", { from: "board" });
    expect((await human.call("layout.get", {})).pours).toMatch(/can't be told/);
    const same = await everyWay(human, bot, "four");
    for (const w of WAYS) expect(same[w].text, w).toMatch(/can't be told/);
    for (const w of WAYS) expect(same[w], w).toMatchObject({ wrote: true });
    const top = topCell((await human.call("layout.get", {})).layout!);
    // Text and bill-of-materials fields aren't copper.
    await human.call("layout.edit", { ops: [{ op: "add_shape", shape: { layer: "F.SilkS", purpose: "drawing", geom: { type: "path", points: [{ x: mm(103), y: mm(103) }, { x: mm(106), y: mm(103) }], width: mm(0.15) } } } as never] });
    expect(top.zones).toHaveLength(1);
    expect((await human.call("layout.get", {})).pours).toMatch(/can't be told/);
    await human.call("layout.edit", { ops: [track(114) as never] });
    await expect(human.call("layout.fab.write", {})).rejects.toThrow(/older than the layout/);
    human.close();
    bot.close();
  });

  it("two pours that touch, filled one after the other: the lower one is old when the higher one comes out different", { timeout: 120_000 }, async () => {
    const { human, done } = await open("five");
    const box = (a: number, b: number) => [{ x: mm(a), y: mm(a) }, { x: mm(b), y: mm(a) }, { x: mm(b), y: mm(b) }, { x: mm(a), y: mm(b) }];
    const zone = (net: string, a: number, b: number, priority: number) => ({ op: "add_zone" as const, zone: { net, layers: ["B.Cu"], fills: [], outline: box(a, b), priority } });
    // VCC inside GND, cut in two by a GND track.
    const r = await human.call("layout.edit", { ops: [zone("GND", 101, 129, 0), zone("VCC", 108, 122, 1), { op: "add_shape", shape: { layer: "B.Cu", net: "GND", purpose: "track", geom: { type: "path", points: [{ x: mm(104), y: mm(115) }, { x: mm(126), y: mm(115) }], width: mm(0.5) } } }] as never });
    await human.call("layout.pour.fill", {});
    expect((await human.call("layout.get", {})).pours).toBeUndefined();
    await human.call("layout.edit", { ops: [{ op: "remove_shape", id: r.shapeIds![0]! }] });
    // The lower one first: it grows to the edge of the higher one's old copper.
    await human.call("layout.pour.fill", { zones: [0, 1] });
    expect((await human.call("layout.get", {})).pours).toMatch(/^Zone 3 \(VCC\) on B\.Cu is older/);
    // The higher one now covers where the track was, and with it the lower one's copper there.
    await human.call("layout.pour.fill", { zones: [2] });
    const said = (await human.call("layout.get", {})).pours;
    expect(said).toMatch(/Zone 2 \(GND\) on B\.Cu is older than the layout/);
    expect(said).not.toMatch(/Zone [13] /);
    await expect(human.call("layout.fab.write", {})).rejects.toThrow(/Zone 2 \(GND\)/);
    await human.call("layout.pour.fill", {});
    expect((await human.call("layout.get", {})).pours).toBeUndefined();
    await human.call("layout.fab.write", {});
    done();
  });

  it("the fills' cache gone (a clone): filled while reading without the knowledge's rules, and said so until a refill", { timeout: 120_000 }, async () => {
    const { human, done } = await open("six");
    await human.call("layout.pour.fill", {});
    done();
    close();
    rmSync(join(findView(process.env.ZHINU_KB!, "six"), "derived", "fills.json"));
    await start();
    const c = await connect(ben);
    await c.call("cell.open", { id: "fixture/six" });
    const words = /Zone 1 \(GND\) on In1\.Cu was filled while the layout was read, with the technology's rules only/;
    expect((await c.call("layout.get", {})).pours).toMatch(words);
    expect((await c.call("layout.fab.write", {})).warnings.join(" ")).toMatch(words);
    // As kept on disk, for the next reading.
    expect(Object.values(readLayoutPathPours(findView(process.env.ZHINU_KB!, "six")).pours)).toEqual(["read"]);
    await c.call("layout.pour.fill", {});
    expect((await c.call("layout.get", {})).pours).toBeUndefined();
    c.close();
  });

  it("a layout started from fab files: its copper has no outline to fill again, so it is written with a note, unless it is gone", { timeout: 120_000 }, async () => {
    const from = await open("seven");
    await from.human.call("layout.pour.fill", {});
    const dir = mkdtempSync(join(tmpdir(), "zhinu-fab-in-"));
    await from.human.call("layout.fab.write", { dir });
    from.done();
    const c = await connect(ben);
    await c.call("cell.create", { name: "fromfab" });
    await c.call("layout.attach", { files: readdirSync(dir).map((name) => ({ name, base64: readFileSync(join(dir, name)).toString("base64") })) });
    rmSync(dir, { recursive: true, force: true });
    await c.call("layout.start", { from: "board" });
    const zones = topCell((await c.call("layout.get", {})).layout!).zones!;
    expect(zones.length).toBeGreaterThan(0);
    expect(zones.every((z) => z.id && z.fills.length && !z.outline)).toBe(true);
    expect((await c.call("layout.get", {})).pours).toBeUndefined();
    expect((await c.call("layout.fab.write", {})).warnings.join(" ")).toMatch(/came without its outline: its copper is written as it was read in/);
    await c.call("layout.edit", { ops: [track(110) as never] });
    expect((await c.call("layout.get", {})).pours).toMatch(/came without its outline.*something changed since/);
    expect((await c.call("layout.fab.write", {})).warnings.join(" ")).toMatch(/something changed since it was read in: run the design check/);
    c.close();
    close();
    // Its copper is only in the cache: without it, nothing may be made as if it were whole.
    rmSync(join(findView(process.env.ZHINU_KB!, "fromfab"), "derived", "fills.json"));
    await start();
    const d = await connect(ben);
    await d.call("cell.open", { id: "my/fromfab" });
    await expect(d.call("layout.fab.write", {})).rejects.toThrow(/has no copper and no outline to fill/);
    d.close();
  });
});
