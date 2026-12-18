/**
 * e19 review fix (Qixi Q0012): a fact on a net inside a sheet used twice anchors to that instance's pin
 * (`<uuid>.<pin>@<sheet path>`), so reopening keeps it on its own copy's net, not the first copy's.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { computeNetlist, Engine, KNOWLEDGE_JSONL_KEY, loadProject, saveProject } from "@zhinu/core";
import { importKicadSchematic } from "@zhinu/kicad-io";

const ROOT = join(import.meta.dirname, "../../fixtures/kicad/reused_sheet/reused_sheet.kicad_sch");
const load = () => importKicadSchematic("reused_sheet.kicad_sch", async (p) => readFileSync(join(dirname(ROOT), p), "utf8"));

describe("knowledge on a repeated sheet (e19)", () => {
  it("a fact on the second copy's net stays on the second copy's net through save and reopen", async () => {
    const p = await load();
    const nets = computeNetlist(p).nets;
    const second = nets.find((n) => n.nodes.some((x) => x.ref === "R201" && x.pin === "2"))!;
    const first = nets.find((n) => n.nodes.some((x) => x.ref === "R101" && x.pin === "2"))!;
    expect(second.name).not.toBe(first.name);
    let n = 0;
    const e = new Engine(p, { now: () => "2026-12-07T03:00:00Z", newId: () => `k-${++n}` });
    const id = e.dispatch({ kind: "human", id: "Ben" }, { type: "knowledge.add", args: { target: { type: "net", name: second.name }, kind: "expected", text: "half the input", expected: { quantity: "DC voltage", unit: "V", nominal: 2.5, method: "calculated" } } }).created[0]!;
    const anchor = (e.state.knowledge[id]!.target as { anchor?: string }).anchor!;
    expect(anchor).toMatch(/@\//); // the instance's sheet path
    const files = saveProject(e.state);
    expect(files[KNOWLEDGE_JSONL_KEY]).toContain(`"subject":"net:${anchor}"`);
    const back = loadProject(files).project;
    expect(back.knowledge[id]!.target).toMatchObject({ type: "net", name: second.name, anchor });
  });
});
