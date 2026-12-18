import { defineConfig } from "vitest/config";

// Board tests autoroute and fill pours (the op-amp multilayer test, the pour filler): alone each takes 1–3 s; under
// safe-run's CPU quota with other sessions' runs alongside they took 6 s and failed vitest's default 5 s only under
// load (batch 18, batch 21 item I). 30 s still catches a test that hangs, as in packages/server.
export default defineConfig({ test: { testTimeout: 30_000, setupFiles: ["../../tests/tmp-cleanup/setup.ts"] } });
