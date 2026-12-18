import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config.ts";

// The app's vite config plus the temp-folder clean-up: every test file's temp folders are removed after it
// (tests/tmp-cleanup, docs/later.md N).
export default mergeConfig(viteConfig, defineConfig({ test: { setupFiles: ["../../../tests/tmp-cleanup/setup.ts"] } }));
