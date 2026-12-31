/** Common parts drawn from their footprint where KiCad's 3D models aren't (0550), through the command API. */
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectSession, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
const root = mkdtempSync(join(tmpdir(), "zhinu-drawn-"));
const chip = (name: string) => `(footprint "${name}" (layer "F.Cu") (attr smd)
  (pad "1" smd rect (at -0.8 0) (size 0.8 0.95) (layers "F.Cu" "F.Mask"))
  (pad "2" smd rect (at 0.8 0) (size 0.8 0.95) (layers "F.Cu" "F.Mask")))
`;
for (const [lib, name] of [["LED_SMD", "LED_0603_1608Metric"], ["Test", "Odd"]] as const) {
  mkdirSync(join(root, "footprints", `${lib}.pretty`), { recursive: true });
  writeFileSync(join(root, "footprints", `${lib}.pretty`, `${name}.kicad_mod`), chip(name));
}

describe("a part without KiCad's 3D model", () => {
  let client: SessionClient, close: () => void;
  beforeAll(async () => {
    process.env.KICAD9_FOOTPRINT_DIR = join(root, "footprints");
    process.env.KICAD9_3DMODEL_DIR = join(root, "none");
    const { serve } = await import("./index.ts");
    const http = await serve(0, {});
    client = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never);
    close = () => (client.close(), http.close());
  }, 60_000); // the whole server is loaded: a busy computer takes its time
  afterAll(() => close?.());
  const led = "${KICAD9_3DMODEL_DIR}/LED_SMD.3dshapes/LED_0603_1608Metric.step";
  const step = async (value?: string) => {
    const r = await client.call("footprint.model", { path: led, ...(value ? { value } : {}) });
    if (!r.found) throw new Error(r.reason);
    expect(r).toMatchObject({ drawn: true, fetchable: { name: "LED_0603_1608Metric" } });
    expect(existsSync(r.file)).toBe(true);
    return Buffer.from(r.base64!, "base64").toString();
  };

  it("is drawn from its footprint, an LED in its value's colour, and says so", async () => {
    expect(await step("red")).toContain("lens (red)");
    expect(await step("bright green")).toContain("lens (green)");
    expect(await step()).toContain("lens (clear)");
    const m = await client.call("footprint.model", { path: led, mesh: true, value: "red" });
    expect(m).toMatchObject({ found: true, drawn: true });
    expect(m.found && !!m.mesh).toBe(true);
  });
  it("stays without where no generator covers it", async () => {
    expect(await client.call("footprint.model", { path: "${KICAD9_3DMODEL_DIR}/Test.3dshapes/Odd.step" })).toMatchObject({ found: false });
    expect(await client.call("footprint.model", { path: "${KICAD9_3DMODEL_DIR}/LED_SMD.3dshapes/LED_9999_9999Metric.step" })).toMatchObject({ found: false });
  });
});
