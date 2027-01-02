/**
 * `niulang.library.add` on a library cell run by an agent (batch 36 fixP). Tonight's trial on a copy of Ben's knowledge
 * base: run as an agent (the zhinu bridge's `niulang_library_add`), the save wrote the cell's README and STEP with a
 * `modifiedBy` agent that had no `provider` (Zhinü's AgentActor needs one), and after that no cell of the library could
 * be read. Here, on a made-up part "ZT-02" in a throwaway knowledge base:
 *
 * - through the session as an agent the way the bridge connects (model and provider; and a client that reports no model):
 *   the save works, `modifiedBy` carries the agent's provider, every cell of the library still reads;
 * - through `makeHandlers` with no provider (niulang-mcp before `--provider`, a test): provider "not reported", as
 *   routes.ts already records it;
 * - a save whose cell wouldn't read back (a writer the schema refuses) is refused before any file is written: the
 *   library's files are byte for byte as they were, and it still reads.
 */
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type NiulangSessionMethods, rectangleSketch } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, loadLibrary, type Methods } from "@zhinu/core";
import { readLibraryFolderFiles } from "@zhinu/kb-host";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeHandlers } from "./handlers.ts";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";

type S = Methods & NiulangSessionMethods;
const ben: Actor = { kind: "human", id: "Ben" };
/** As the zhinu bridge connects (packages/mcp/src/actor.ts): with ZHINU_AGENT_MODEL and --provider … */
const agent: Actor = { kind: "agent", id: "claude-code-s1", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Ben" };
/** … and without them: the client's name in both. */
const unreported: Actor = { kind: "agent", id: "claude-code-s2", model: "claude-code 2.1.325, model not reported", provider: "claude-code 2.1.325 (model not reported)", onBehalfOf: "Ben" };
const sketch = (w: number, h: number) => (({ id: _i, ...s }) => s)(rectangleSketch({ id: "x", width: w, height: h }));

/** Every file under a folder with its sha256: what a refused save must leave as it was. */
function snapshot(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (rel: string) => {
    for (const n of readdirSync(join(root, rel))) {
      const r = rel ? `${rel}/${n}` : n;
      if (statSync(join(root, r)).isDirectory()) walk(r);
      else out[r] = createHash("sha256").update(readFileSync(join(root, r))).digest("hex");
    }
  };
  walk("");
  return out;
}

describe("library.add on a library cell, as an agent (batch 36 fixP)", () => {
  let dir: string;
  let url: string;
  let http: Server;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "niulang-cache-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-libagent-"));
    for (const [p, t] of Object.entries(newKbFiles("Library agent test"))) {
      mkdirSync(join(dir, p, ".."), { recursive: true });
      writeFileSync(join(dir, p), t);
    }
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  }, 60_000);
  afterAll(() => {
    serverEngine().close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true });
  });

  it("saves with the agent's provider, leaves the library readable, and a refused save writes nothing", async () => {
    const b = await connectSession<S>(url, ben, WebSocket as never);
    const a = await connectSession<S>(url, agent, WebSocket as never);
    const u = await connectSession<S>(url, unreported, WebSocket as never);
    try {
      await b.call("libraries.create", { name: "parts", title: "Parts" });
      const zt = (await b.call("libraries.addPart", { library: "parts", name: "ZT-02", description: "Made-up push solenoid (test part)", pins: [{ name: "1" }, { name: "2" }] })).cell;
      await b.call("libraries.addPart", { library: "parts", name: "R-TWO", pins: [{ name: "1" }, { name: "2" }] });
      const id = zt.id!;
      await b.call("niulang.feature.add", { item: id, feature: { feature: "pad", title: "Frame", sketch: sketch(20, 12), length: 16 } as never });
      const libDir = join(dir, "libraries", "parts");
      const lib = () => loadLibrary(readLibraryFolderFiles(libDir));
      const allRead = async () => {
        for (const name of Object.keys(lib().cells)) await b.call("libraries.output", { library: "parts", cell: name });
      };

      // Ben last edited the cell, with his reason.
      const benWhy = "Ben's pilot note: not a PCB part, mounted mechanically";
      const c0 = JSON.parse(JSON.stringify(lib().cells["ZT-02"]));
      await b.call("libraries.putCell", { library: "parts", cell: { ...c0, description: "Made-up push solenoid, 5 V (test part)", provenance: { ...c0.provenance, why: benWhy } } as never });
      const byBen = lib().cells["ZT-02"]!;
      expect(byBen.provenance.why).toBe(benWhy);
      expect(byBen.provenance.modifiedBy ?? byBen.provenance.createdBy).toMatchObject({ kind: "human", id: "Ben" });
      const benInNotes = byBen.revisions.some((r) => r.note?.trim() === benWhy);

      // An agent through the session, as the bridge connects: its provider recorded, the library still reads.
      const saved = await a.call("niulang.library.add", { item: id });
      expect(saved).toMatchObject({ library: "parts", cell: "ZT-02", revised: true });
      const c1 = lib().cells["ZT-02"]!;
      expect(c1.views.model3d!.stored!.file).toBe("ZT-02/views/3d/imported/ZT-02-3d.step");
      expect(c1.provenance.modifiedBy).toEqual({ kind: "agent", id: "claude-opus-5-5", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Ben" });
      expect(c1.provenance.verification.level).toBe("unverified");
      // Its own reason, never Ben's as if it were the agent's (batch 36 fixP follow-up): Ben's is kept only as what the
      // reason read before this revision, unless the revisions already record it.
      const agentReason = c1.revisions.at(-1)!.note!;
      expect(c1.revisions.at(-1)).toMatchObject({ revision: saved.revision, note: expect.stringMatching(/^3D view saved as its model/) });
      expect(c1.provenance.why!.startsWith(agentReason)).toBe(true);
      expect(c1.provenance.why).not.toBe(benWhy);
      expect(c1.provenance.why!.startsWith(benWhy)).toBe(false);
      if (benInNotes) expect(c1.provenance.why).toBe(agentReason);
      else expect(c1.provenance.why).toBe(`${agentReason}${/[.!?]$/.test(agentReason) ? "" : "."} Before r${saved.revision} the cell's reason read: "${benWhy}"`);
      await allRead();
      expect((await b.call("libraries.output", { library: "parts", cell: "ZT-02" })).model3d).toMatchObject({ source: "stored", file: `libraries/parts/${c1.views.model3d!.stored!.file.replace("/", ".cell/")}` });

      // A client that reports no model: its words for both, still a valid actor.
      await b.call("niulang.colour.set", { item: id, colour: "red" });
      expect(await u.call("niulang.library.add", { item: id })).toMatchObject({ revised: true, revision: saved.revision + 1 });
      expect(lib().cells["ZT-02"]!.provenance.modifiedBy).toMatchObject({ kind: "agent", provider: "claude-code 2.1.325 (model not reported)" });
      // The next agent's reason is its own; what was carried from before Ben's is carried once, not nested.
      const c2 = lib().cells["ZT-02"]!;
      expect(c2.provenance.why!.startsWith(c2.revisions.at(-1)!.note!)).toBe(true);
      expect(c2.provenance.why!.split("the cell's reason read").length).toBeLessThanOrEqual(2);
      expect(c2.provenance.why!.match(/3D view saved as its model/g)).toHaveLength(1);
      await allRead();

      // makeHandlers with no provider (niulang-mcp without --provider): "not reported", as routes.ts records it.
      await b.call("niulang.colour.set", { item: id, colour: "blue" });
      const h = makeHandlers(dir, { writerKind: "agent", onBehalfOf: "Ben" });
      expect(await h["library.add"]({ item: id, by: "claude-opus-5-5" })).toMatchObject({ revised: true });
      expect(lib().cells["ZT-02"]!.provenance.modifiedBy).toEqual({ kind: "agent", id: "claude-opus-5-5", model: "claude-opus-5-5", provider: "not reported", onBehalfOf: "Ben" });
      await allRead();

      // A save whose cell wouldn't read back (a writer the schema refuses: no id, no model) writes nothing at all.
      await b.call("niulang.colour.set", { item: id, colour: "green" });
      const before = snapshot(libDir);
      const revBefore = lib().cells["ZT-02"]!.revision;
      await expect(h["library.add"]({ item: id, by: "" })).rejects.toThrow(/wasn't saved: library parts wouldn't read back.*Nothing was written/s);
      expect(snapshot(libDir)).toEqual(before);
      expect(lib().cells["ZT-02"]!.revision).toBe(revBefore);
      await allRead();
      // And the next good save goes through.
      expect(await a.call("niulang.library.add", { item: id })).toMatchObject({ revised: true, revision: revBefore + 1 });
      await allRead();
    } finally {
      b.close();
      a.close();
      u.close();
    }
  }, 180_000);
});
