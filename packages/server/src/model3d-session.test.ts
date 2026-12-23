/**
 * Footprint 3D models through the command API (D0303, D0304): footprint.get carries the footprint's
 * (model …) entries, footprint.model reads the file they name from this computer.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectSession, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
const root = mkdtempSync(join(tmpdir(), "zhinu-fp3d-"));
const fpDir = join(root, "footprints"), modelDir = join(root, "3dmodels");
mkdirSync(join(fpDir, "Test.pretty"), { recursive: true });
mkdirSync(join(modelDir, "Test.3dshapes"), { recursive: true });
writeFileSync(join(fpDir, "Test.pretty", "Boxy.kicad_mod"), `(footprint "Boxy" (layer "F.Cu") (attr smd)
  (pad "1" smd rect (at -1 0) (size 1 1) (layers "F.Cu" "F.Mask"))
  (pad "2" smd rect (at 1 0) (size 1 1) (layers "F.Cu" "F.Mask"))
  (model "\${KICAD9_3DMODEL_DIR}/Test.3dshapes/Boxy.wrl" (offset (xyz 0 0 0.2)) (scale (xyz 1 1 1)) (rotate (xyz 0 0 90))))
`);
writeFileSync(join(fpDir, "Test.pretty", "Bare.kicad_mod"), `(footprint "Bare" (layer "F.Cu") (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu")))\n`);
writeFileSync(join(modelDir, "Test.3dshapes", "Boxy.step"), "ISO-10303-21; boxy");

describe("footprint 3D models over the session", () => {
  let client: SessionClient, close: () => void;
  const env = { fp: process.env.KICAD9_FOOTPRINT_DIR, models: process.env.KICAD9_3DMODEL_DIR };
  beforeAll(async () => {
    process.env.KICAD9_FOOTPRINT_DIR = fpDir;
    process.env.KICAD9_3DMODEL_DIR = modelDir;
    const http = await serve(0, {});
    client = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never);
    close = () => (client.close(), http.close());
  });
  afterAll(() => {
    close();
    for (const [k, v] of [["KICAD9_FOOTPRINT_DIR", env.fp], ["KICAD9_3DMODEL_DIR", env.models]] as const) if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  });

  it("footprint.get keeps the models; footprint.model reads the .step next to the named .wrl", async () => {
    const { footprint } = await client.call("footprint.get", { libId: "Test:Boxy" });
    expect(footprint.models).toEqual([{ path: "${KICAD9_3DMODEL_DIR}/Test.3dshapes/Boxy.wrl", offset: { x: 0, y: 0, z: 0.2 }, scale: { x: 1, y: 1, z: 1 }, rotate: { x: 0, y: 0, z: 90 } }]);
    const r = await client.call("footprint.model", { path: footprint.models![0]!.path });
    expect(r.found).toBe(true);
    if (r.found) {
      expect(r.file).toBe(join(modelDir, "Test.3dshapes", "Boxy.step"));
      expect(Buffer.from(r.base64!, "base64").toString()).toBe("ISO-10303-21; boxy");
    }
  });

  it("a footprint without a model has none; a missing file says so", async () => {
    expect((await client.call("footprint.get", { libId: "Test:Bare" })).footprint.models).toEqual([]);
    const r = await client.call("footprint.model", { path: "${KICAD9_3DMODEL_DIR}/Test.3dshapes/Gone.wrl" });
    expect(r.found).toBe(false);
  });

  it("the 2D / 3D choice is a person's preference", async () => {
    expect((await client.call("prefs.set", { prefs: { footprintView: "3d" } })).footprintView).toBe("3d");
    await expect(client.call("prefs.set", { prefs: { footprintView: "4d" as never } })).rejects.toThrow(/footprintView/);
  });
});
