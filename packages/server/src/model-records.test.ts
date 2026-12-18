/**
 * 3D model records through the command API (D0425–D0428, batch 22 H1 Done line): with no KiCad 3D models installed,
 * a footprint's KiCad model is fetched (here from a file:// mirror laid out like KiCad's library, so no network) into
 * the workspace with its record; footprint.model then finds it and shows the record; a conflicting model (turned the
 * wrong way) is rejected by the checks with the note written; choices follow the parts policy; only people verify.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { writeStep } from "@qixi/step/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";

const ws = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_KB = ws;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
const root = mkdtempSync(join(tmpdir(), "zhinu-models-"));
const fpDir = join(root, "footprints"), mirror = join(root, "mirror");
mkdirSync(join(fpDir, "Test.pretty"), { recursive: true });
// A chip part like an 0603: pads at ±0.825, courtyard ±1.48 × ±0.73; its model named the KiCad way.
writeFileSync(join(fpDir, "Test.pretty", "Chip.kicad_mod"), `(footprint "Chip" (layer "F.Cu") (attr smd)
  (fp_rect (start -1.48 -0.73) (end 1.48 0.73) (stroke (width 0.05) (type solid)) (fill no) (layer "F.CrtYd"))
  (pad "1" smd roundrect (at -0.825 0) (size 0.8 0.95) (layers "F.Cu" "F.Mask" "F.Paste"))
  (pad "2" smd roundrect (at 0.825 0) (size 0.8 0.95) (layers "F.Cu" "F.Mask" "F.Paste"))
  (model "\${KICAD9_3DMODEL_DIR}/Test.3dshapes/Chip.wrl" (offset (xyz 0 0 0)) (scale (xyz 1 1 1)) (rotate (xyz 0 0 0))))
`);
const chip = writeStep("Chip", [{ kind: "box", min: [-0.5, -0.4, 0], max: [0.5, 0.4, 0.45] }, { kind: "box", min: [-0.8, -0.4, 0], max: [-0.5, 0.4, 0.45] }, { kind: "box", min: [0.5, -0.4, 0], max: [0.8, 0.4, 0.45] }]);
mkdirSync(join(mirror, "9.0.8", "Test.3dshapes"), { recursive: true });
writeFileSync(join(mirror, "9.0.8", "Test.3dshapes", "Chip.step"), chip);
// A "maker's" model of the same part drawn turned 90°: its terminals sit off the pads.
const turned = writeStep("ChipTurned", [{ kind: "box", min: [-0.4, -0.8, 0], max: [0.4, 0.8, 0.45] }]);
const agent: Actor = { kind: "agent", id: "a1", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };

describe("3D model records over the session (D0425–D0428)", () => {
  let ben: SessionClient, bot: SessionClient, close: () => void;
  const saved = { fp: process.env.KICAD9_FOOTPRINT_DIR, models: process.env.KICAD9_3DMODEL_DIR, url: process.env.ZHINU_KICAD_MODELS_URL };
  beforeAll(async () => {
    process.env.KICAD9_FOOTPRINT_DIR = fpDir;
    process.env.KICAD9_3DMODEL_DIR = join(root, "no-kicad-here"); // set but missing: no KiCad 3D models on this computer
    process.env.ZHINU_KICAD_MODELS_URL = pathToFileURL(mirror).href;
    const http = await serve(0, {});
    const url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
    ben = await connectSession(url, { kind: "human", id: "Ben" }, WebSocket as never);
    bot = await connectSession(url, agent, WebSocket as never);
    close = () => (ben.close(), bot.close(), http.close());
  });
  afterAll(() => {
    close();
    for (const [k, v] of [["KICAD9_FOOTPRINT_DIR", saved.fp], ["KICAD9_3DMODEL_DIR", saved.models], ["ZHINU_KICAD_MODELS_URL", saved.url]] as const) if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  });

  const path = "${KICAD9_3DMODEL_DIR}/Test.3dshapes/Chip.wrl";

  it("no KiCad: the footprint's model is missing but fetchable; the agent fetches it with its record", async () => {
    const miss = await ben.call("footprint.model", { path });
    expect(miss).toMatchObject({ found: false, fetchable: { library: "Test", name: "Chip", tag: "9.0.8" } });

    const r = await bot.call("models3d.fetchKicad", { footprint: "Test:Chip" });
    expect(r.fetched).toBe(true);
    expect(r.record).toMatchObject({
      name: "Chip.step",
      file: "common/models3d/files/kicad/9.0.8/Test.3dshapes/Chip.step",
      source: { kind: "kicad", ref: "9.0.8", url: `${pathToFileURL(mirror).href}/9.0.8/Test.3dshapes/Chip.step`, licence: "CC-BY-SA-4.0 with KiCad's design exception" },
      fetchedBy: "test-model",
      status: "candidate",
      provenance: { origin: "ai", verification: { level: "unverified" } },
    });
    expect(r.record.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(readFileSync(join(ws, r.record.file), "utf8")).toBe(chip);
    // Asked again: the same record, nothing new.
    expect((await bot.call("models3d.fetchKicad", { footprint: "Test:Chip" })).reused).toBe(true);

    const hit = await ben.call("footprint.model", { path });
    expect(hit.found).toBe(true);
    if (hit.found) {
      expect(hit.file).toBe(join(ws, r.record.file));
      expect(hit.record).toMatchObject({ footprint: "Test:Chip", level: "unverified", line: expect.stringMatching(/^Chip\.step: KiCad 9\.0\.8 library, \d{4}-\d\d-\d\d by test-model; not checked; candidate; unverified$/) });
    }
  });

  it("the checks pass for KiCad's model; the maker's turned one is rejected with the note written", async () => {
    const k = (await ben.call("models3d.get", { footprint: "Test:Chip" })).records!.models[0]!;
    const ok = await bot.call("models3d.check", { footprint: "Test:Chip", model: k.id });
    expect(ok.check.ok).toBe(true);
    expect(ok.text).toMatch(/checks pass/);

    const add = await bot.call("models3d.add", { footprint: "Test:Chip", name: "ChipTurned.step", base64: Buffer.from(turned).toString("base64"), source: { kind: "manufacturer", url: "https://example.com/chip.step", ref: "rev B" } });
    expect(add.record.source.kind).toBe("manufacturer");
    const bad = await bot.call("models3d.check", { footprint: "Test:Chip", model: add.record.id });
    expect(bad.check.ok).toBe(false);
    expect(bad.record.status).toBe("rejected");
    expect(bad.record.note).toMatch(/^Rejected by the checks on \d{4}-\d\d-\d\d: No model geometry near the board over pads 1, 2/);
    // Written to the workspace's records file.
    const onDisk = JSON.parse(readFileSync(join(ws, "common/models3d/Test/Chip.models.json"), "utf8"));
    expect(onDisk.models.find((m: { id: string }) => m.id === add.record.id)).toMatchObject({ status: "rejected", note: bad.record.note });

    // A rejected model can't be chosen, even though the policy puts the maker first.
    await expect(bot.call("models3d.choose", { footprint: "Test:Chip", model: add.record.id, reason: "maker's" })).rejects.toThrow(/was rejected/);
    const c = await bot.call("models3d.choose", { footprint: "Test:Chip", model: k.id, reason: "KiCad's model passes the checks; the maker's is turned 90°" });
    expect(c.choice).toMatchObject({ model: k.id, by: "test-model", origin: "ai", policyOrder: ["manufacturer", "kicad", "zhinu-generator", "easyeda"] });
    expect(c.choice.differsBecause).toBeUndefined();
    const text = (await ben.call("models3d.get", { footprint: "Test:Chip" })).text;
    expect(text).toMatch(/Chosen: kicad-[0-9a-f]{10} by test-model/);
    expect(text).toMatch(/sha256 [0-9a-f]{64}/);
  });

  it("two checks of one footprint at once both land (review b22-review-zhinu: the later write lost the earlier)", async () => {
    const ms = (await ben.call("models3d.get", { footprint: "Test:Chip" })).records!.models;
    expect(ms.length).toBeGreaterThanOrEqual(2);
    const at = Date.now();
    await Promise.all(ms.map((m) => bot.call("models3d.check", { footprint: "Test:Chip", model: m.id })));
    const after = (await ben.call("models3d.get", { footprint: "Test:Chip" })).records!.models;
    for (const m of after) expect(Date.parse(m.check!.at)).toBeGreaterThanOrEqual(at - 1000);
    // And a choice made while a check waits on the mesher stays.
    const k0 = ms.find((m) => m.source.kind === "kicad")!;
    await Promise.all([bot.call("models3d.check", { footprint: "Test:Chip", model: k0.id }), bot.call("models3d.choose", { footprint: "Test:Chip", model: k0.id, reason: "again, while a check runs" })]);
    const recs = (await ben.call("models3d.get", { footprint: "Test:Chip" })).records!;
    expect(recs.choices.at(-1)!.reason).toBe("again, while a check runs");
  });

  it("only a person verifies; an agent may dispute with a reason", async () => {
    const k = (await ben.call("models3d.get", { footprint: "Test:Chip" })).records!.models[0]!;
    // Only the two levels the method takes, at run time too (review b22-review-zhinu).
    await expect(bot.call("models3d.verify", { footprint: "Test:Chip", model: k.id, level: "acknowledged" as never, note: "x" })).rejects.toThrow(/verified" or "disputed/);
    await expect(ben.call("models3d.verify", { footprint: "Test:Chip", model: k.id, level: "unverified" as never, note: "x" })).rejects.toThrow(/verified" or "disputed/);
    await expect(bot.call("models3d.verify", { footprint: "Test:Chip", model: k.id, level: "verified", note: "looks right" })).rejects.toThrow(/Only a person verifies/);
    const v = await ben.call("models3d.verify", { footprint: "Test:Chip", model: k.id, level: "verified", note: "Compared with the photo" });
    expect(v.record.provenance.verification).toMatchObject({ level: "verified", by: "Ben", note: "Compared with the photo" });
    const list = await ben.call("models3d.list", {});
    expect(list.footprints).toEqual([expect.objectContaining({ footprint: "Test:Chip", chosen: expect.objectContaining({ model: k.id }) })]);
  });

  it("the parts policy carries the 3D model line", async () => {
    const p = await bot.call("partsPolicy.get", {});
    expect(p.policy.model3d.order).toEqual(["manufacturer", "kicad", "zhinu-generator", "easyeda"]);
    expect(p.agentsNote).toMatch(/\*\*3D model\*\*/);
  });

  it("a footprint not in KiCad's library: fetching says so, nothing recorded", async () => {
    await expect(bot.call("models3d.fetchKicad", { footprint: "Test:Nope" })).rejects.toThrow(/Couldn't fetch KiCad's model Test\.3dshapes\/Nope\.step/);
    expect(existsSync(join(ws, "common/models3d/Test/Nope.models.json"))).toBe(false);
  });
});
