/**
 * Ten feature edits in a row don't slow down (batch 41 n3, F9: 4.1 → 5.9 s over four edits before): the floss pick's
 * last fillet radius, 0.35 ↔ 0.4, through the same handlers the session uses. The gate counts what made edits slow
 * and can't move with the machine's load: whole-knowledge-base reads per edit and index saves per edit, the same for
 * every edit; the process's CPU per edit is checked loosely (the last edits no dearer than the first). And each value
 * builds the very same shape and refs every time.
 */
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serverEngine } from "@niulang/engine";
import { newKbFiles } from "@zhinu/kb";
import { indexSaveCount } from "@zhinu/kb-host";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeHandlers } from "./handlers.ts";
import { readNodeMap } from "./view-store.ts";

const REPO = join(import.meta.dirname, "../../..");
const by = "Ben";
const V3D = "projects/floss-pick/floss-pick/views/3d";

describe("feature edits in a row (batch 41 n3)", () => {
  let dir: string;
  let h: ReturnType<typeof makeHandlers>;
  beforeAll(() => {
    process.env.ZHINU_CONFIG_DIR ??= mkdtempSync(join(tmpdir(), "niulang-edits-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-edits-"));
    for (const [p, t] of Object.entries(newKbFiles("Edits test"))) {
      mkdirSync(join(dir, p, ".."), { recursive: true });
      writeFileSync(join(dir, p), t);
    }
    cpSync(join(REPO, "fixtures/niulang/floss-pick"), join(dir, "projects/floss-pick/floss-pick"), { recursive: true });
    h = makeHandlers(dir, { writerKind: "human" });
  });
  afterAll(() => {
    serverEngine().close();
    rmSync(dir, { recursive: true, force: true });
  });

  /** The refs as stored (without provenance: its dates change every write), wherever the build put them. */
  const storedRefs = () => {
    const nodes = { ...readNodeMap(dir, `${V3D}/refs.json`), ...readNodeMap(dir, `${V3D}/3d.jsonl`) };
    return JSON.stringify(Object.entries(nodes).filter(([, n]) => n.kind === "named-ref").map(([id, { provenance: _p, ...r }]) => [id, r]).sort(([a], [b]) => String(a).localeCompare(String(b))));
  };

  it("ten edits: the same reads and index saves each time, no dearer at the end, the same shape for the same radius", async () => {
    const first = await h["body.recompute"]({ body: "floss-pick-body", by });
    expect(first.tree.result?.status).toBe("ok");
    const fillet = first.features.at(-1)!.feature.id;
    const stats = () => (h as unknown as { keptStats(): { reads: number } }).keptStats();
    const cpu = () => {
      const u = process.cpuUsage();
      return (u.user + u.system) / 1000;
    };
    const rows: { reads: number; saves: number; cpuMs: number; shape: string; refs: string }[] = [];
    for (let i = 0; i < 10; i++) {
      const r0 = stats().reads, s0 = indexSaveCount(), c0 = cpu();
      const a = await h["feature.edit"]({ feature: fillet, set: { radius: i % 2 ? 0.4 : 0.35 }, by });
      await new Promise((r) => setImmediate(r)); // the held index save goes out after the command
      const res = a.tree.result!;
      expect(res.status).toBe("ok");
      rows.push({ reads: stats().reads - r0, saves: indexSaveCount() - s0, cpuMs: cpu() - c0, shape: JSON.stringify([res.volume, res.area, res.faces, res.edges, res.vertices, res.bbox]), refs: storedRefs() });
    }
    // Two whole reads per edit (after the feature is written, after the build is written: n3), the same every time.
    expect(rows.slice(1).map((r) => r.reads)).toEqual(rows.slice(1).map(() => 2));
    // One index save per edit (it was one per open: 5+ per edit before n3).
    expect(rows.map((r) => r.saves)).toEqual(rows.map(() => 1));
    // Same radius, same shape and refs, every time.
    for (let i = 2; i < rows.length; i++) {
      expect(rows[i]!.shape).toBe(rows[i - 2]!.shape);
      expect(rows[i]!.refs).toBe(rows[i - 2]!.refs);
    }
    expect(rows[0]!.shape).not.toBe(rows[1]!.shape);
    // Loose (CPU moves with the machine): the last three edits cost at most twice the first three after the first. The
    // smallest of each three, not the middle one: whatever else the machine does only ever adds, and the middle ones were
    // 190.9 against 2 x 95.3 on a shared machine, with the reads and saves above all as they should be (batch 46 item 1).
    const least = (xs: number[]) => Math.min(...xs);
    expect(least(rows.slice(7).map((r) => r.cpuMs))).toBeLessThan(2 * least(rows.slice(1, 4).map((r) => r.cpuMs)));
  }, 600_000);
});
