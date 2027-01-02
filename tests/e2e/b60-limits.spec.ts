/**
 * The limit watcher (D0599) in the Simulation window: a pulse pulls an op-amp's input below ground. The run says it on one line
 * with no button pressed for it, lists what wasn't checked behind a link, and "Run on past it" keeps the whole run. No
 * other window opens. The op-amp's datasheet record is made up. Skipped without ngspice.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, test } from "@playwright/test";
import { type Actor, connectSession, type FolderListing, type SessionClient } from "@zhinu/core";
import { byCell } from "./cell-id.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };

async function kbOf(c: SessionClient): Promise<string> {
  for (let i = 0; i < 200; i++) {
    const l: FolderListing = await c.call("files.list", {});
    if (l.workspace) return l.workspace;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("No knowledge base");
}

const claim = (o: Record<string, unknown>) => ({ kind: "claim", by: { kind: "agent", id: "test", at: "2027-01-01T00:00:00.000Z" }, from: { page: 4, source: "s1", ...(o["pin"] ? {} : { table: "Absolute maximum ratings" }) }, ...o });
const pin = (name: string, number: string, type: string) => claim({ id: `p${number}`, quantity: "pin", pin: { name, numbers: { SOIC: number }, type } });
/** A library part with a made-up record, pins as the LM2904's. */
function seed(kb: string) {
  const dir = join(kb, "libraries/parts/testamp"), file = join(dir, "views/datasheet/datasheet.jsonl");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(join(dir, "README.md"), "---\nid: parts-testamp\nkind: cell\nschemaVersion: 3\ntitle: TESTAMP\nlibrary: parts\nname: TESTAMP\nsourcing:\n  mpn: TESTAMP\n---\nA made-up op-amp.\n");
  const head = { kind: "datasheet", schemaVersion: 4, id: "datasheet:TESTAMP", part: { mpn: "TESTAMP", manufacturer: "made up" }, aliases: [], packages: [], partClass: "opamp", sources: [{ id: "s1", name: "t.pdf", hash: "0" }], title: "TESTAMP", provenance: { origin: "ai", by: "test", date: "2027-01-01", verification: { level: "unverified" } } };
  const rows = [pin("OUT1", "1", "output"), pin("IN1-", "2", "input"), pin("IN1+", "3", "input"), pin("GND", "4", "power_in"), pin("IN2+", "5", "input"), pin("IN2-", "6", "input"), pin("OUT2", "7", "output"), pin("VCC", "8", "power_in"), claim({ id: "vs", quantity: "supply_voltage", max: "32", unit: "V" }), claim({ id: "vi", quantity: "input_voltage", min: "-0.3", max: "32", unit: "V" })];
  writeFileSync(file, [head, ...rows].map((x) => JSON.stringify(x)).join("\n") + "\n");
}

test("a run past a datasheet limit says so in one line; what wasn't checked; on past it", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  try {
    test.skip(!(await c.call("sim.status", {})).available, "ngspice isn't installed");
    seed(await kbOf(c));
    await c.call("cell.open", { id: "fixture/sim_opamp" });
    const project = (await c.call("state.get", {}))!.project;
    const { designId: cell } = await c.call("cell.importProject", { name: `limits_${Date.now().toString(36)}`, project, ref: "limits e2e" });
    await c.call("cell.open", { id: cell });
    const symbols = Object.values((await c.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols);
    const set = async (ref: string, name: string, value: string) => {
      for (const s of symbols.filter((x) => x.annotations[0]?.reference === ref)) await c.call("dispatch", { commands: { type: "symbol.setField", args: { uuid: s.uuid, name, value } } as never });
    };
    await set("U1", "MPN", "TESTAMP");
    await set("V2", "Sim.Type", "PULSE");
    await set("V2", "Sim.Params", "y1=1 y2=-2 td=1m tr=1u tf=1u tw=50u per=10m");
    await c.call("dispatch", { commands: { type: "sim.file.write", args: { name: "tran", text: "Input pulled below ground\n.include ../schematic/derived/circuit.cir\n.tran 1u 2m\n.end\n" } } as never });
    await c.call("sim.setup.edit", { ops: [{ op: "test.set", test: { name: "tran" } }], why: "e2e" });

    await page.goto(`/?design=${encodeURIComponent(cell)}`);
    await expect(page.locator(`.app${byCell("data-design", cell)}`)).toBeVisible({ timeout: 15_000 });
    await page.getByRole("button", { name: "Simulate", exact: true }).click();
    const w = page.locator(".simw");
    await w.getByRole("toolbar", { name: "Run" }).getByRole("button", { name: "Run", exact: true }).click();
    const note = w.getByRole("note", { name: "Datasheet limits" });
    await expect(note).toContainText(/U1 \(.*\) may be damaged: .* under its limit of -(0\.3 V|300 mV) \(datasheet p4\), from 1 ms/, { timeout: 30_000 });
    await expect(page.locator(".plot-panel:visible")).toHaveCount(0);
    await note.getByRole("button", { name: /wasn't checked/ }).click();
    await expect(note).toContainText("The results stop at the first limit passed");
    await expect(note).toContainText("no datasheet record");
    await note.getByRole("button", { name: "Run on past it" }).click();
    await expect(note.getByRole("button", { name: "Run on past it" })).toHaveCount(0, { timeout: 30_000 });
    await expect(note).toContainText("may be damaged");
  } finally {
    c.close();
  }
});
