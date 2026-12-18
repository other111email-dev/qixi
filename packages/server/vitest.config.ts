import { defineConfig } from "vitest/config";

// Server tests start whole sessions (designs on disk, autosave waits of 1.5 s,
// simulated instruments). Alone each takes 1–4 s; with every package's tests
// running in parallel (pnpm check) the same tests took over vitest's default
// 5 s and failed only under load. 30 s still catches a test that hangs.
export default defineConfig({ test: { testTimeout: 30_000, setupFiles: ["../../tests/tmp-cleanup/setup.ts"] } });
