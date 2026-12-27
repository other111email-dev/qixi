import { defineConfig } from "vitest/config";

// Every test file's temp folders are removed after it (tests/tmp-cleanup, docs/later.md N).
// Reading meshes made to do harm (300 MB really zipped) and finding a scanned ball's surfaces take 1 to 4 s each alone, all of
// it the work they test: over vitest's default 5 s on a busy laptop (batch 45 K). 30 s, as kb-niulang's, still catches a hang.
export default defineConfig({ test: { testTimeout: 30_000, setupFiles: ["../../tests/tmp-cleanup/setup.ts"] } });
