/**
 * KiCad's libraries shipped with Qixi (batch 43 a1, D0523), through the agent tools with no KiCad found on the
 * computer: a named chip is found, placed with its footprint, and laid out with real pads. Skips where the shipped
 * copy isn't there (node scripts/fetch-kicad-libraries.mjs).
 */
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTool, SessionLink } from "@zhinu/agent";
import { connectSession } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const REPO = join(import.meta.dirname, "../../..");
const tmp = mkdtempSync(join(tmpdir(), "zhinu-shipped-kicad-"));
process.env.ZHINU_KB = join(tmp, "kb");
process.env.ZHINU_CONFIG_DIR = join(tmp, "config");
process.env.ZHINU_AGENT_EDITS = "auto";
process.env.ZHINU_FEATURES = "all";
for (const v of ["KICAD9_SYMBOL_DIR", "KICAD_SYMBOL_DIR", "KICAD9_FOOTPRINT_DIR", "KICAD_FOOTPRINT_DIR", "QIXI_KICAD_LIBRARIES"]) delete process.env[v];

// No KiCad on this computer, whatever is installed: the list of places it installs to is empty.
vi.mock("@zhinu/server/kicad-libraries", async (original) => {
  const m = await original<typeof import("@zhinu/server/kicad-libraries")>();
  return { ...m, kicadLibraryFolder: (kind: "symbols" | "footprints", env?: NodeJS.ProcessEnv) => m.kicadLibraryFolder(kind, env, []) };
});

describe.skipIf(!existsSync(join(REPO, "vendor/kicad-libraries/symbols")))("a KiCad part with no KiCad installed", () => {
  let link: SessionLink, close = () => {};
  const run = async (name: string, args: unknown) => {
    const r = await runTool(name, args, link);
    if (r.isError) throw new Error(`${name}: ${r.text}`);
    return r.text;
  };
  beforeAll(async () => {
    const { serve } = await import("@zhinu/server");
    const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
    link = new SessionLink(() => connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, { kind: "agent", id: "t", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" }, WebSocket as never));
    close = () => (link.close(), void http.close());
  });
  afterAll(() => {
    close();
    rmSync(tmp, { recursive: true, force: true });
  });

  it("is found, placed with its footprint and laid out with its pads", async () => {
    await run("create_cell", { name: "Shipped chip" });
    const kicad = (await link.call("libraries.list", {})).libraries.find((l) => l.name === "kicad9")!;
    expect(kicad.title).toBe("KiCad 9");
    expect(kicad.description).toMatch(/shipped with Qixi/);
    expect(kicad.location).toBe(join(REPO, "vendor/kicad-libraries/symbols"));
    expect(await run("find_library_part", { text: "NE555D" })).toContain("kicad9:Timer:NE555D");
    await run("place_part", { part: "Timer:NE555D", at: { x: 101.6, y: 76.2 }, reference: "U1" });
    expect(await run("get_part", { ref: "U1" })).toContain("Package_SO:SOIC-8_3.9x4.9mm_P1.27mm");
    expect(await run("search_footprints", { query: "SOIC-8 3.9x4.9" })).toContain("Package_SO:SOIC-8_3.9x4.9mm_P1.27mm");
    await run("layout_start", { from: "schematic", width: 40, height: 30 });
    // Real pads on the layout, not an outline: the chip's eight, read back from the placed part.
    const pads = await run("get_footprint", { ref: "U1" });
    expect(pads.match(/^- pad \d net .*smd roundrect 1\.95 × 0\.6, board \(/gm)).toHaveLength(8);
    expect(await run("get_layout_parts", {})).toMatch(/U1/);
  }, 60_000);
});
