/**
 * The explorer's product root (D0156): files.list names the open design's
 * product folder in the knowledge base and the units whose record is about it,
 * and follows the open design.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession } from "@zhinu/core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";

const WS = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

/** A unit record: with its cell (`<cell>/production/units/<serial>`, v6), or `old`: at the top (`production/units/`, still read). */
const unit = (serial: string, about: string, old = false) => {
  const home = old ? join(WS, "production", "units", serial) : join(WS, about, "production", "units", serial);
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, "record.md"), `---\nid: unit-${serial}\nkind: unit\ntitle: board ${serial}\nserial: ${serial}\ntype: board\nabout:\n  - design: ${about}\n---\n`);
};

it("lists the open design's project and the units about its items, and follows the design (D0156, D0366)", async () => {
  const c = await connectSession(url, ben, WebSocket as never);
  // Knowledge on a design makes the workspace a knowledge base and saves the design in a project of its own (D0108, D0364).
  for (const id of ["fixture/reused_sheet", "fixture/rc_filter"]) {
    await c.call("cell.open", { id });
    const { anchors } = await c.call("query.resolve", { target: "R1" });
    await c.call("dispatch", { commands: { type: "knowledge.add", args: { target: { type: "symbol", id: (anchors[0] as { id: string }).id }, kind: "role", text: "A resistor" } } });
  }
  await c.call("cell.open", { id: "fixture/reused_sheet" });
  await c.call("cell.open", { id: "fixture/rc_filter" });
  unit("RC-2", "projects/rc_filter.cell");
  unit("RC-1", "projects/rc_filter.cell");
  unit("RS-1", "projects/reused_sheet.cell", true);
  let l = await c.call("files.list", {});
  expect(l.design?.dir).toBe(join(WS, "projects", "rc_filter.cell", "views", "schematic"));
  expect(l.product).toEqual({ dir: "projects/rc_filter.cell", name: "rc_filter", units: [{ serial: "RC-1", title: "board RC-1" }, { serial: "RC-2", title: "board RC-2" }] });
  // The root is the project folder, or the cell that stands by itself (Qixi Q0577); its files are the knowledge base's under it.
  expect(l.kb!.files.some((f) => f.path.startsWith("projects/rc_filter.cell/knowledge/"))).toBe(true);
  await c.call("cell.open", { id: "fixture/reused_sheet" });
  l = await c.call("files.list", {});
  expect(l.product?.name).toBe("reused_sheet");
  expect(l.product?.units.map((u) => u.serial)).toEqual(["RS-1"]);
  c.close();
});
