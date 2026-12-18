import { defineConfig } from "vitest/config";

// Run by track.test.ts in a child vitest: one file that makes temp folders, then passes or fails on purpose.
export default defineConfig({ test: { include: ["*.fixture.ts"], setupFiles: ["../setup.ts"] } });
