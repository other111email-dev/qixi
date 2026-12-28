import { defineConfig } from "vitest/config";

// Every test file's temp folders are removed after it (tests/tmp-cleanup, docs/later.md N).
export default defineConfig({ test: { setupFiles: ["../../tests/tmp-cleanup/setup.ts"] } });
