/**
 * The cards / workstation / server-line knowledge base (Qixi Q0007, batch 27 e10): `node fixtures/cards/build.ts`.
 * Made through the command API by packages/server/src/cards-fixture.ts (the same steps its test takes), into
 * fixtures/cards/kb (made again from nothing), at the current kbSchemaVersion, with the configs the BOM & configs
 * mockup shows (`buildConfigsDemo`: low-cost, post-layout, the screws; batch 33 c7). Made-up parts and part numbers.
 * `fixtures/cards/kb-v6` is the same knowledge base as it was at kbSchemaVersion 6 (with `table.jsonl`), kept
 * unchanged for the migration tests (kb-host schematic-v7 / knowledge-v7, server configs): never rebuild it.
 */
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const out = join(import.meta.dirname, "kb");
rmSync(out, { recursive: true, force: true });
process.env.ZHINU_KB = out;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cards-cfg-"));
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cards-cache-"));
process.env.ZHINU_FEATURES = "units,system";
process.env.ZHINU_HUMAN = "fixture";

const { serve } = await import("../../packages/server/src/index.ts");
const { buildCardsKb, buildConfigsDemo } = await import("../../packages/server/src/cards-fixture.ts");
const { connectSession } = await import("../../packages/core/src/client.ts");

const http = await serve(0, {});
const url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
const s = await connectSession(url, { kind: "human", id: "fixture" }, WebSocket as never);
await buildCardsKb((m, p) => s.call(m, p));
await buildConfigsDemo((m, p) => s.call(m, p));
await s.call("units.create", { type: "assembly", serial: "WS-0001", row: "WS-A", title: "Workstation WS-A, first built" });
await s.call("units.create", { type: "board", serial: "CA-0001", item: "projects/cards/card-a/views/schematic" });
await s.call("units.install", { parent: "WS-0001", slot: "A2", child: "CA-0001" });
s.close();
http.close();
// The server's start-up logs of the migrations and its local index (timestamped, per machine: not part of the fixture).
rmSync(join(out, "_kb/migrations"), { recursive: true, force: true });
rmSync(join(out, "_kb/local"), { recursive: true, force: true });
console.log(`Wrote ${out}`);
process.exit(0);
