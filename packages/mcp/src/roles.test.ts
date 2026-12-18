/**
 * An agent acting for a technician (D0069) is refused through its tools, with
 * an error the chat can explain, and can still look and annotate.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTool, SessionLink } from "@zhinu/agent";
import { connectSession } from "@zhinu/core";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, expect, it } from "vitest";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
writeFileSync(join(process.env.ZHINU_CONFIG_DIR, "roles.json"), JSON.stringify({ people: { Tia: "technician" } }));

const REPO = join(import.meta.dirname, "../../..");
let url = "";
let stop: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  stop = () => http.close();
});
afterAll(() => stop());

it("refuses a technician's agent edit tools and allows looking and annotating", async () => {
  const link = new SessionLink(() => connectSession(url, { kind: "agent", id: "t", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Tia" }, WebSocket as never));
  expect((await runTool("open_cell", { id: "fixture/rc_filter" }, link)).isError).toBe(false);
  expect((await runTool("get_part", { ref: "R1" }, link)).isError).toBe(false);
  expect((await runTool("highlight", { targets: ["R1"], text: "probe here" }, link)).isError).toBe(false);
  expect((await runTool("add_comment", { about: "R1", text: "Reads 0 Ω on unit 12" }, link)).isError).toBe(false);

  const r = await runTool("set_field", { ref: "R1", value: "4k7" }, link);
  expect(r.isError).toBe(true);
  expect(r.text).toMatch(/Technicians can't edit the schematic .*comment/);
  const v = (await link.call("query.resolve", { target: "R1" })).anchors[0] as { id: string };
  const st = await link.call("state.get", {});
  const sym = Object.values(st!.project.sheets).flatMap((s) => s.symbols).find((s) => s.uuid === v.id)!;
  expect(sym.fields["Value"]).not.toBe("4k7");
});
