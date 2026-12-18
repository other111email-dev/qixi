/**
 * The Qixi server for e2e (Zhinü D0251): Zhinü at /, Niulang at /niulang/, one session over a throwaway
 * workspace that is a copy of fixtures/niulang/ecc83-kb (as if merged, D0253), own config folder.
 * QIXI_E2E_PORT is the port.
 */
import { cpSync } from "node:fs";
import { join } from "node:path";
import { e2eTmp } from "../run-tmp.ts";

// Inside the run's temp folder (run-tmp.ts), removed when the run ends.
const tmp = e2eTmp("qixi-");
const ws = join(tmp, "Qixi Designs");
cpSync(join(import.meta.dirname, "../../../fixtures/niulang/ecc83-kb"), ws, { recursive: true });
process.env.ZHINU_KB = ws;
process.env.ZHINU_CONFIG_DIR = join(tmp, "config");
process.env.ZHINU_FEATURES ??= "all";
// The specs were written for Manual mode (D0041); a spec that wants Auto (D0380) sets it with the chat's chip.
process.env.ZHINU_AGENT_EDITS ??= "propose";
process.env.QIXI_PORT = process.env.QIXI_E2E_PORT ?? "5208";
await import("../../../apps/qixi/src/main.ts");
