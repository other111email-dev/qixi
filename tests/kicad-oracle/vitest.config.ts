import { defineConfig } from "vitest/config";

// kicad-cli takes ~10 s on the largest demo (vme-wren, 1800 nets).
export default defineConfig({ test: { testTimeout: 120_000, setupFiles: ["../tmp-cleanup/setup.ts"] } });
