/**
 * A design's board through the live session (D0071): the KiCad project's own
 * board is found next to its schematic, an attached board replaces it and is
 * saved with the design, technicians can't attach one (D0069), and an agent
 * can ask the person's view to bring the board up.
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { type Actor, connectSession, type Events, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
writeFileSync(join(process.env.ZHINU_CONFIG_DIR, "roles.json"), JSON.stringify({ people: { Tia: "technician" } }));

const REPO = join(import.meta.dirname, "../../..");
const PCB = join(REPO, "fixtures/board/tiny/tiny.kicad_pcb");
const ben: Actor = { kind: "human", id: "Ben" };
const tia: Actor = { kind: "human", id: "Tia" };
const agent: Actor = { kind: "agent", id: "test-agent", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" };

// A KiCad project with a schematic and its board (the schematic is a test design; only the board matters here).
const fixtures = mkdtempSync(join(tmpdir(), "zhinu-fx-"));
mkdirSync(join(fixtures, "tiny"));
copyFileSync(join(REPO, "fixtures/kicad/rc_filter/rc_filter.kicad_sch"), join(fixtures, "tiny/tiny.kicad_sch"));
copyFileSync(PCB, join(fixtures, "tiny/tiny.kicad_pcb"));

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

const connect = (a: Actor) => connectSession(url, a, WebSocket as never);
const next = <E extends keyof Events>(c: SessionClient, e: E) => new Promise<Events[E]>((r) => { const off = c.on(e, (d) => { off(); r(d); }); });

describe("a design's board (D0071)", () => {
  it("uses the KiCad project's board, then an attached one, saved with the design", async () => {
    const human = await connect(ben);
    await human.call("cell.open", { id: "fixture/tiny" });
    const own = await human.call("layout.file", {});
    expect(own).toMatchObject({ designId: "fixture/tiny", from: "kicad", files: ["tiny.kicad_pcb"] });
    expect(own!.board.footprints.map((f) => f.refdes)).toContain("TP1");

    const changed = next(human, "board");
    const attached = await human.call("layout.attach", { files: [{ name: "rev-b.kicad_pcb", base64: readFileSync(PCB).toString("base64") }] });
    expect(await changed).toEqual({ designId: "tiny" }); // the first change made it a cell: its own id (Q0084)
    expect(attached).toMatchObject({ from: "attached", files: ["rev-b.kicad_pcb"] });
    expect(await human.call("layout.file", {})).toMatchObject({ from: "attached" });
    expect(existsSync(join(process.env.ZHINU_KB!, "projects", "tiny", "tiny", "views", "layout", "board", "rev-b.kicad_pcb") /* the cell's layout view (Qixi Q0008) */)).toBe(true);

    await expect(human.call("layout.attach", { files: [{ name: "notes.txt", base64: Buffer.from("hello").toString("base64") }] })).rejects.toThrow(/None of these files is a board/);
    expect(await human.call("layout.file", {})).toMatchObject({ files: ["rev-b.kicad_pcb"] }); // a bad attach leaves the board alone
    human.close();
  });

  it("refuses attaching a board to a technician, who can still see it", async () => {
    const t = await connect(tia);
    await t.call("cell.open", { id: "fixture/tiny" });
    expect(await t.call("layout.file", {})).not.toBeNull();
    await expect(t.call("layout.attach", { files: [{ name: "x.kicad_pcb", base64: readFileSync(PCB).toString("base64") }] })).rejects.toThrow(/Technicians can't/);
    t.close();
  });

  it("lets an agent bring the board up in the person's view", async () => {
    const human = await connect(ben);
    const bot = await connect(agent);
    await human.call("cell.open", { id: "fixture/tiny" });
    const { anchors } = await bot.call("query.resolve", { target: "R1" });
    const seen = next(human, "view");
    expect((await bot.call("view.show", { anchor: anchors[0]!, sections: [], board: "3d" })).delivered).toBeGreaterThanOrEqual(1); // earlier tests' pages may still be closing
    expect(await seen).toMatchObject({ anchor: anchors[0], board: "3d", by: agent });
    human.close();
    bot.close();
  });

  it("lists and reads an opened folder read-only, and refuses paths outside it (D0072)", async () => {
    const human = await connect(ben);
    const dir = join(fixtures, "tiny");
    const listed = await human.call("folder.list", { dir });
    expect(listed.files.map((f) => f.path).sort()).toEqual(["tiny.kicad_pcb", "tiny.kicad_sch"]);
    expect((await human.call("folder.read", { dir, path: "tiny.kicad_sch" })).text).toContain("kicad_sch");
    expect((await human.call("folder.readBytes", { dir, path: "tiny.kicad_pcb" })).base64.length).toBeGreaterThan(100);
    await expect(human.call("folder.read", { dir, path: "../../etc/passwd" })).rejects.toThrow(/Not allowed/);
    await expect(human.call("folder.list", { dir: "relative/path" })).rejects.toThrow(/full path/);
    const browsed = await human.call("folder.browse", { dir: fixtures });
    expect(browsed.dirs).toContain("tiny");
    human.close();
  });
});
