/**
 * Measure what opening a big design's board costs on the server (D0197): time, heap, and the size of the
 * `layout.file` message, with and without zone fills. Run under scripts/safe-run.sh, e.g.
 *   scripts/safe-run.sh node --expose-gc packages/server/scripts/measure-board.ts /usr/share/kicad/demos/vme-wren vme-wren.kicad_sch
 */
import { boardFiles, loadBoard } from "../src/board.ts";

const [dir = "/usr/share/kicad/demos/vme-wren", root = "vme-wren.kicad_sch"] = process.argv.slice(2);
const gc = (globalThis as { gc?: () => void }).gc ?? (() => {});
const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`;
const mem = () => (gc(), process.memoryUsage());
const before = mem();
const t0 = performance.now();
const b = loadBoard("x", boardFiles(undefined, { dir, root })!);
const t1 = performance.now();
const after = mem();
const zonePoints = b.board.zones.reduce((n, z) => n + z.polygons.reduce((m, p) => m + p.length, 0), 0);
const full = JSON.stringify(b).length;
const light = JSON.stringify({ ...b, board: { ...b.board, zones: [] } }).length;
console.log(`load ${((t1 - t0) / 1000).toFixed(1)} s; rss ${mb(before.rss)} → ${mb(after.rss)}; heap ${mb(before.heapUsed)} → ${mb(after.heapUsed)}`);
console.log(`footprints ${b.board.footprints.length}, tracks ${b.board.tracks.length}, vias ${b.board.vias.length}, zones ${b.board.zones.length} (${zonePoints} points)`);
console.log(`board.get JSON: ${mb(full)}; without zone fills ${mb(light)}`);

// D0205: the same board through the file-hash cache, off the main thread. The main thread's longest stall
// while it runs shows the import isn't on it.
const { boardJsonOffThread } = await import("../src/board.ts");
const { mkdtempSync, rmSync } = await import("node:fs");
const { tmpdir } = await import("node:os");
const { join } = await import("node:path");
const cache = mkdtempSync(join(tmpdir(), "zhinu-board-cache-"));
const where = boardFiles(undefined, { dir, root })!;
const stalls = async (f: () => Promise<string>) => {
  let worst = 0, last = performance.now();
  const tick = setInterval(() => {
    const now = performance.now();
    worst = Math.max(worst, now - last - 20);
    last = now;
  }, 20);
  const t = performance.now();
  const text = await f();
  const took = performance.now() - t;
  clearInterval(tick);
  const tp = performance.now();
  JSON.parse(text);
  return `${(took / 1000).toFixed(1)} s (main thread's longest stall ${worst.toFixed(0)} ms), then JSON.parse ${(performance.now() - tp).toFixed(0)} ms`;
};
console.log(`off thread, cold (imports, writes the cache): ${await stalls(() => boardJsonOffThread(where, cache))}`);
console.log(`off thread, cached: ${await stalls(() => boardJsonOffThread(where, cache))}`);
rmSync(cache, { recursive: true, force: true });
