/** Make it real (D0540) through the command API: the steps follow the cell's files, and nothing is written by asking. */
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, REAL_ID } from "@zhinu/core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";

const tmp = [mkdtempSync(join(tmpdir(), "zhinu-ws-")), mkdtempSync(join(tmpdir(), "zhinu-cfg-")), mkdtempSync(join(tmpdir(), "zhinu-cache-"))];
const WS = tmp[0]!;
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = tmp[1];
process.env.ZHINU_CACHE_DIR = tmp[2];
process.env.ZHINU_FEATURES = "layout";
process.env.ARDUINO_PACKAGES = join(WS, "none");
const ben: Actor = { kind: "human", id: "Ben" };

let url = "", close: () => void;
beforeAll(async () => {
  const http = await serve(0, {});
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => {
  close();
  for (const d of tmp) rmSync(d, { recursive: true, force: true });
});

it("follows the cell from its breadboard to the case", { timeout: 120_000 }, async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  try {
    const { designId } = await s.call("examples.add", { id: "blink" });
    await s.call("cell.open", { id: designId });
    const views = join(WS, "projects/blink/blink/views");
    const now = async () => Object.fromEntries((await s.call("real.get", {})).steps.map((x) => [x.key, x]));

    let r = await now();
    expect(r).toMatchObject({ breadboard: { state: "next", says: "Not laid out yet" }, board: { state: "later", open: "startBoard" }, case: { state: "later" } });
    const w = await s.call("wiring.get", {});
    expect(w.kept).toBe(false); // asking laid nothing out
    await s.call("wiring.write", { wiring: w.wiring });
    r = await now();
    expect(r).toMatchObject({ breadboard: { state: "done" }, footprints: { state: "next", open: "part" } });
    expect(r["footprints"]!.says).toMatch(/^No footprint: A1, D1, R1/);

    // A board with what can go on it; the parts without a footprint are said to be missing from it.
    await s.call("layout.start", { from: "schematic" });
    r = await now();
    expect(r).toMatchObject({ footprints: { state: "next" }, board: { state: "later" }, check: { says: "Not run since Qixi started" } });
    expect(r["board"]!.says).toMatch(/^Not on the board: .*D1/); // placeholders without pads aren't the parts
    expect(r["tracks"]!.state).toBe("later");
    await s.call("layout.drc.run", {});
    expect((await now())["check"]!.says).not.toMatch(/Not run|changed since/);

    // Files older than the board, then newer.
    const jlc = join(views, "schematic/derived/exports/jlc"), zip = join(jlc, "blink-gerbers.zip");
    mkdirSync(jlc, { recursive: true });
    writeFileSync(zip, "");
    utimesSync(zip, 1, 1);
    expect((await now())["files"]!.says).toMatch(/^Older than the board/);
    const later = Date.now() / 1000 + 60;
    utimesSync(zip, later, later);
    expect((await now())["files"]).toMatchObject({ state: "done" });

    // An assembly that holds only this cell is no case; one with another part is.
    const box = join(WS, "projects/blink/box");
    mkdirSync(join(box, "views/assembly"), { recursive: true });
    writeFileSync(join(box, "README.md"), "---\nid: box\nkind: cell\nschemaVersion: 3\ntitle: Box\n---\n\nA box.\n");
    const line = (cell: string) => JSON.stringify({ id: `asm-box.${cell}`, kind: "instance", cell, name: cell });
    const asm = join(box, "views/assembly/assembly.jsonl");
    writeFileSync(asm, `${line("blink")}\nnot json\n`);
    expect((await now())["case"]!.state).toBe("later");
    writeFileSync(asm, `${line("blink")}\n${line("lid")}\n`);
    expect((await now())["case"]).toMatchObject({ state: "done", item: "box", says: "In Box with 1 other part" });

    expect(await s.call("view.play", { walkthrough: REAL_ID, step: 99 })).toBeTruthy();
    expect((await s.call("real.get", {})).text).toMatch(/2\. Footprints: next/);
  } finally {
    s.close();
  }
});
