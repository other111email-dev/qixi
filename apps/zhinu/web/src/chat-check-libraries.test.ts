/**
 * The web's `/check` with the workspace's libraries (batch 7 item C, D0215 rule 6): the chat panel looks
 * up the cells of bound parts through the session's `libraries.cell` command (`releaseCellsFor`), so the
 * "unverified library part" rule fires from the app too, not only from the CLI and the agent. The test
 * library (fixtures/libraries/zhinu-test) is made-up test data; its cells are unverified.
 */
import { cpSync, mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, releaseCellsFor } from "@zhinu/core";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, expect, it } from "vitest";
import { runChatCommand } from "./chat-commands.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

const WS = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "core";
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));

const REPO = join(import.meta.dirname, "../../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const PART = "ZT0603-330R";

let url = "";
let close: () => void;
beforeAll(async () => {
  cpSync(join(REPO, "fixtures/libraries/zhinu-test"), join(WS, "libraries/zhinu-test"), { recursive: true });
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

it("/check lists a part from an unverified workspace library cell when the cells are looked up through the session", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  try {
    await s.call("cell.create", { name: "web-check" });
    await s.call("dispatch", { commands: { type: "libraries.setStack", args: { stack: [{ library: "zhinu-test", policy: "prefer" }, { library: "generic", policy: "fallback" }] } } });
    await s.call("libraries.place", { library: "generic", cell: "R", parameters: { value: "330" }, package: "0603", at: { x: 50.8, y: 50.8 } });
    await s.call("part.bind", { part: "R1", library: "zhinu-test", cell: PART });
    const project = (await s.call("state.get", {}))!.project;

    // Without the lookup (what /check did before): the generic and fallback rules only.
    const without = runChatCommand("/check all", { project });
    expect(without.reply).not.toContain("nobody has verified yet");

    // What ChatPanel now does for /check.
    const releaseCells = await releaseCellsFor(project, (library, cell) => s.call("libraries.cell", { library, cell }).then((r) => r.cell));
    expect(releaseCells("zhinu-test", PART)).toMatchObject({ kind: "resistor", buyable: true, verification: "unverified" });
    const r = runChatCommand("/check all", { project, releaseCells });
    expect(r.reply).toMatch(/R1 is library part zhinu-test:ZT0603-330R.*nobody has verified yet \(unverified\)\. Fix: .*verify the cell in zhinu-test/);
    // A cell the session can't find is left out, not an error.
    const missing = await releaseCellsFor(project, () => Promise.reject(new Error("no such cell")));
    expect(missing("zhinu-test", PART)).toBeUndefined();
  } finally {
    s.close();
  }
  // A hang guard, not a speed gate (batch 41 fx4): 1.5–3.0 s measured at load ~4.2, over vitest's default 5 s at load
  // ~11 (the coordinator's rerun); main and the batch tip use the same CPU here (13–14 s for the file); 30 s is 10×
  // the slowest seen.
}, 30_000);
