/** A library cell whose part kind this Qixi doesn't know, through the live session: left out with why, the rest stays, its files aren't overwritten. */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, genericLibrary } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { initKb } from "@zhinu/kb-host";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";

const WS = mkdtempSync(join(tmpdir(), "zhinu-kb-"));
initKb(WS, newKbFiles("left out test"));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
const ben: Actor = { kind: "human", id: "Ben" };
const part = (name: string) => ({ ...genericLibrary().cells["R"]!, name, role: "family", description: "Made-up (test data)", source: { kind: "datasheet", ref: "made-up" }, revision: 1, revisions: [] });

let url = "", close: () => void = () => {};
beforeAll(async () => {
  const http = await serve(0, {});
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

it("one cell of an unknown kind is left out, not its library", { timeout: 60_000 }, async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  try {
    await s.call("cell.create", { name: "left" });
    await s.call("libraries.create", { name: "fam", title: "Made-up (test data)" });
    for (const n of ["TR", "TX"]) await s.call("libraries.putCell", { library: "fam", cell: part(n) });
    // TX gets a kind from a newer Qixi: the library stays, TX is named with why, and its files aren't overwritten.
    const readme = join(WS, "libraries/fam/TX.cell/README.md"), odd = readFileSync(readme, "utf8").replace(/^partKind: .*$/m, "partKind: tvs-diode");
    writeFileSync(readme, odd);
    const fam = async () => (await s.call("libraries.list", {})).libraries.find((l) => l.name === "fam")!;
    expect((await fam()).cells).toBe(1); // the first list waits for KiCad's index: seconds
    expect((await fam()).leftOut!["TX"]).toContain('"tvs-diode" isn\'t one this Qixi knows');
    await expect(s.call("libraries.place", { library: "fam", cell: "TX", at: { x: 76.2, y: 50.8 } })).rejects.toThrow(/fam:TX was left out: its part kind/);
    await expect(s.call("libraries.putCell", { library: "fam", cell: part("TX") })).rejects.toThrow(/already has a TX that this Qixi left out/);
    expect(readFileSync(readme, "utf8")).toBe(odd);
    await s.call("libraries.place", { library: "fam", cell: "TR", at: { x: 50.8, y: 50.8 } });
  } finally {
    s.close();
  }
});
