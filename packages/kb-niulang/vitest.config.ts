import { defineConfig } from "vitest/config";

// kb-niulang tests start whole sessions and build models in the OCCT engine (mates' "three arrows", the chat
// context's sessions): alone 1–4 s each; under safe-run's CPU quota with other sessions' runs alongside they took
// over vitest's default 5 s and failed only under load (batch 21 item I). 30 s still catches a test that hangs.
export default defineConfig({ test: { testTimeout: 30_000, setupFiles: ["../../tests/tmp-cleanup/setup.ts"] } });
