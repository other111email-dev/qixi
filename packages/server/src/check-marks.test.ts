/**
 * A check's marks (Ben, 2027-01-01: "make sure error messages like those … are cleared by ai when resolved"): each
 * connection of an agent is an agent of its own, so the next one couldn't take the last one's marks away.
 */
import { mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, pinLocation } from "@zhinu/core";
import { runTool, SessionLink } from "@zhinu/agent";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
process.env.ZHINU_FEATURES = "core";

const ben: Actor = { kind: "human", id: "Ben" };
const agent = (id: string): Actor => ({ kind: "agent", id, model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" });
let url = "", close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(import.meta.dirname, "../../../fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

it("a mark goes when its problem is gone, whoever fixed it; the next run replaces another connection's; notes stay", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  const links = ["claude-code-1", "claude-code-2"].map((id) => new SessionLink(() => connectSession(url, agent(id), WebSocket as never)));
  try {
    await s.call("cell.create", { name: "marks" });
    await s.call("libraries.place", { library: "generic", cell: "R", at: { x: 50.8, y: 50.8 } });
    await s.call("libraries.place", { library: "generic", cell: "C", at: { x: 101.6, y: 50.8 } });
    const overlays = async () => Object.values((await s.call("state.get", {}))!.project.overlays);
    const marks = async () => (await overlays()).filter((o) => o.group === "erc").map((o) => o.text ?? "").sort();
    const check = async (i: number) => { const r = await runTool("check_cell", {}, links[i]!); expect(r.isError, r.text).toBeFalsy(); };
    await check(0);
    const first = await marks();
    expect(first.filter((t) => /R1\.2|C1\.2/.test(t))).toHaveLength(2);
    await (await links[0]!.get()).call("dispatch", { commands: [{ type: "overlay.add", args: { kind: "comment", text: "A note of my own", anchor: { type: "symbol", id: Object.values((await s.call("state.get", {}))!.project.sheets)[0]!.symbols[0]!.uuid } } }] });

    await check(1);
    expect(await marks()).toEqual(first); // not twice

    const p = (await s.call("state.get", {}))!.project;
    await s.call("dispatch", { commands: [{ type: "wire.add", args: { sheet: p.rootFile, a: pinLocation(p, "R1", "2")!.at, b: pinLocation(p, "C1", "2")!.at } }] });
    await expect.poll(marks, { timeout: 8000 }).toEqual(first.filter((t) => !/R1\.2|C1\.2/.test(t)));
    expect((await marks()).length).toBeGreaterThan(0); // R1.1 and C1.1 are still open
    expect((await overlays()).some((o) => o.text === "A note of my own")).toBe(true);

    // Renumbered, the problem is still there, and so is its mark. One of two alike goes alone.
    const c1 = Object.values((await s.call("state.get", {}))!.project.sheets)[0]!.symbols.find((x) => x.fields["Reference"] === "C1")!;
    await s.call("dispatch", { commands: [{ type: "symbol.setField", args: { uuid: c1.uuid, name: "Reference", value: "C9" } }] });
    await new Promise((r) => setTimeout(r, 2500));
    expect(await marks()).toHaveLength(2);
  } finally { s.close(); for (const l of links) l.close(); }
}, 30_000);
