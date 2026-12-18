import { defineConfig } from "vitest/config";

// Every package's vitest config runs the temp-folder clean-up (docs/later.md N); guard.test.ts checks.
export default defineConfig({ test: { setupFiles: ["../tmp-cleanup/setup.ts"] } });
