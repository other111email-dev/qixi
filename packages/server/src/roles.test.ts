/**
 * Roles through the live session (D0069): the role comes from roles.json in
 * the config directory, is recorded on every change, and limits what a
 * person and the agents acting for them may do.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
writeFileSync(join(process.env.ZHINU_CONFIG_DIR, "roles.json"), JSON.stringify({ people: { Tia: "technician" } }));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const tia: Actor = { kind: "human", id: "Tia" };
const tiasAgent: Actor = { kind: "agent", id: "chat-t", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Tia" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

const connect = (a: Actor) => connectSession(url, a, WebSocket as never);
const move = (uuid: string) => ({ commands: { type: "symbol.move", args: { uuid, at: { x: 100, y: 100 } } } });

describe("roles in the session (D0069)", () => {
  it("gives people the role from roles.json, engineer by default", async () => {
    const b = await connect(ben);
    const t = await connect(tia);
    const a = await connect(tiasAgent);
    expect(b.hello.role).toBe("engineer");
    expect(t.hello.role).toBe("technician");
    expect(a.hello.role).toBe("technician"); // an agent acts in its person's role
    for (const c of [b, t, a]) c.close();
  });

  it("lets a technician browse and annotate but not edit, and records the role", async () => {
    const t = await connect(tia);
    await t.call("cell.open", { id: "fixture/rc_filter" });
    const st = await t.call("state.get", {});
    const r1 = (await t.call("query.resolve", { target: "R1" })).anchors[0]!;
    expect(st?.project.sheets).toBeDefined();
    expect((await t.call("query.netlist", {})).nets.length).toBeGreaterThan(0);

    const r = await t.call("dispatch", { commands: { type: "comment.add", args: { text: "R1 is scorched on this unit", anchor: r1 } } });
    const after = await t.call("state.get", {});
    expect(after!.project.provenance[r.created[0]!]).toMatchObject({ origin: "human", createdBy: { kind: "human", id: "Tia", role: "technician" } });

    await expect(t.call("dispatch", move((r1 as { id: string }).id))).rejects.toThrow(/^Technicians can't edit the schematic/);
    await expect(t.call("undo", {})).rejects.toThrow(/Technicians can't/);
    await expect(t.call("cell.create", { name: "mine" })).rejects.toThrow(/Technicians can't/);
    await expect(t.call("chat.configure", { config: { provider: "anthropic" } as never })).rejects.toThrow(/Technicians can't change shared settings/);
    t.close();
  });

  it("an agent can't claim more than its person's role; a person may choose less", async () => {
    const a = await connect({ ...tiasAgent, role: "engineer" } as Actor);
    expect(a.hello.role).toBe("technician");
    await a.call("cell.open", { id: "fixture/rc_filter" });
    const r1 = (await a.call("query.resolve", { target: "R1" })).anchors[0] as { id: string };
    await expect(a.call("dispatch", move(r1.id))).rejects.toThrow(/Technicians can't edit the schematic/);
    a.close();

    const preview = await connect({ ...ben, role: "technician" } as Actor);
    expect(preview.hello.role).toBe("technician");
    await preview.call("cell.open", { id: "fixture/rc_filter" }); // each connection opens its own design (D0189)
    await expect(preview.call("dispatch", move(r1.id))).rejects.toThrow(/Technicians can't/);
    preview.close();

    const b = await connect(ben);
    await b.call("cell.open", { id: "fixture/rc_filter" });
    await b.call("dispatch", move(r1.id));
    b.close();
  });
});
