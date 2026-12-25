// node --test scripts/bench/waves.test.mjs (batch 41 b1): the benchmark counts send waves the way the open breakdown
// did, so its numbers stay comparable with the baseline. The breakdown kept its page traces
// (docs/batch-41-reports/baseline/niulang-open-traces/); its table gives the waves of each.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { traceSummary, waves } from "./lib/page.mjs";

const DIR = join(import.meta.dirname, "../../docs/batch-41-reports/baseline/niulang-open-traces");
// The public copy has no docs/, and so not these traces.
const opts = existsSync(DIR) ? {} : { skip: "the recorded traces are in docs/, which this copy doesn't have" };
const trace = (f) => JSON.parse(readFileSync(join(DIR, f), "utf8"));

test("waves before ready reproduce the breakdown's table (cold opens: 13, 10–11, 14–15)", opts, () => {
  // The breakdown's table: ecc83-enclosure cold 13; ecc83-in-enclosure cold 11 (10–11 across runs); tps cold 14–15.
  for (const [f, want] of [["ecc83-enclosure-cold-2.json", [13]], ["ecc83-in-enclosure-cold-2.json", [10, 11]], ["parts-tps-24-360w-cold-2.json", [14, 15]]]) {
    const t = trace(f);
    assert.ok(want.includes(waves(t.rpc, t.readyMs)), `${f}: ${waves(t.rpc, t.readyMs)} waves, the breakdown says ${want.join("–")}`);
  }
});

test("RPCs before ready match the breakdown's table (52, 50, 53)", opts, () => {
  for (const [f, n] of [["ecc83-enclosure-cold-2.json", 52], ["ecc83-in-enclosure-cold-2.json", 50], ["parts-tps-24-360w-cold-2.json", 53]]) {
    const t = trace(f);
    const s = traceSummary({ rpc: t.rpc, http: [], events: [] }, t.readyMs);
    assert.equal(s.rpcs, n, f);
  }
});

test("a wave starts only when a reply arrived between two sends", () => {
  const rpc = [
    { sent: 0, reply: 10 }, { sent: 0, reply: 30 }, // wave 1: two at once
    { sent: 12, reply: 20 }, // wave 2: after the first reply
    { sent: 13, reply: 40 }, // still wave 2: no reply between 12 and 13
    { sent: 50, reply: 60 }, // wave 3
  ];
  assert.equal(waves(rpc), 3);
  assert.equal(waves(rpc, 13), 2);
});

test("the bench server refuses Ben's port 5173 and the real ~/Desktop/Qixi (batch 41 ra)", () => {
  const server = join(import.meta.dirname, "qixi-server.mjs");
  const t = tmpdir();
  const env = { ...process.env, ZHINU_KB: join(t, "kb"), ZHINU_CONFIG_DIR: t, XDG_CONFIG_HOME: t, KICAD_CONFIG_HOME: t };
  const port = spawnSync(process.execPath, [server, "--port", "5173"], { env, encoding: "utf8", timeout: 30_000 });
  assert.notEqual(port.status, 0);
  assert.match(port.stderr, /refusing port 5173/);
  const real = spawnSync(process.execPath, [server, "--port", "0"], { env: { ...env, HOME: t, ZHINU_KB: join(t, "Desktop/Qixi") }, encoding: "utf8", timeout: 30_000 });
  assert.notEqual(real.status, 0);
  assert.match(real.stderr, /copies only/);
});
