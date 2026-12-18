/**
 * The knowledge base's technologies/ through the live session (D0449): the server starting on a new workspace with
 * the layout add-on on makes it, with the five shipped technologies; Layout lists and uses them; a design's board
 * keeps its own copy of the technology it was started in (D0410's pin), so editing the file later doesn't change it.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TECHNOLOGIES, SHIPPED_OTHER_TECHNOLOGY_FILES, SHIPPED_TECHNOLOGY_FILES } from "@zhinu/board";
import { type Actor, connectSession } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";

const WS = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
process.env.ZHINU_FEATURES = "layout";
const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close?.());

describe("technologies/ on server start (D0449)", () => {
  it("a new knowledge base gets the five shipped technologies; Layout lists and uses them; a board keeps its own copy", { timeout: 60_000 }, async () => {
    expect(readdirSync(join(WS, "technologies")).sort()).toEqual([...TECHNOLOGIES.map((t) => t.id), ...SHIPPED_OTHER_TECHNOLOGY_FILES.map((r) => String(r.id)), "README.md"].sort());
    expect(existsSync(join(WS, "common"))).toBe(false);
    const c = await connectSession(url, ben, WebSocket as never);
    const l = (await c.call("layout.technology.list", {})).technologies;
    const shippedVersion = Object.fromEntries(SHIPPED_TECHNOLOGY_FILES.map((f) => [f.technology.id, f.version]));
    expect(l.every((t) => t.where === "kb" && t.shipped?.version === (shippedVersion[t.id] ?? 1) && !t.shipped.edited)).toBe(true);
    expect((await c.call("layout.technologies", {})).technologies.map((t) => t.id)).toEqual(TECHNOLOGIES.map((t) => t.id));
    // The workspace's file is the one used: rename it there, and a new board gets the new name.
    const path = join(WS, "technologies/jlc-2layer-1.6mm/technology.json");
    const original = readFileSync(path, "utf8");
    writeFileSync(path, original.replace('"name": "JLCPCB 2-layer FR-4, 1.6 mm, 1 oz"', '"name": "Our JLC 2-layer"'));
    await c.call("cell.open", { id: "fixture/rc_filter" });
    await c.call("layout.start", { from: "blank", technology: "jlc-2layer-1.6mm", size: { w: 30, h: 20 } });
    expect((await c.call("layout.get", {})).layout!.technology.name).toBe("Our JLC 2-layer");
    // The board pins its copy (D0410): changing the file again leaves the started board as it was.
    writeFileSync(path, original);
    expect((await c.call("layout.get", {})).layout!.technology.name).toBe("Our JLC 2-layer");
    c.close();
  });

});
