/**
 * What to say when the native engine is there but can't be used (batch 44 E, Niulang 0239): in the page once, in
 * `pnpm niulang native status` and to the agent. Until then only the server's log said it, and a checkout ran on the
 * WebAssembly engine unnoticed after the engine's protocol moved on (found 2026-12-23: protocol 10 against 13).
 *
 * The words name no path and no error text: every person connected may read them. The details are in the server's log
 * and in `native status`, which run on the server's computer.
 */
import type { EngineProblem } from "@niulang/core";

/** Where the engine's program comes from: that decides what can be done about it. */
export type NativeFrom = "checkout" | "server" | "installed" | "setting";

const WHAT: Record<EngineProblem["kind"], string> = {
  outdated: "Niulang's faster engine was built for another version of Niulang",
  "not-started": "Niulang's faster engine doesn't start",
  stopped: "Niulang's faster engine stopped while it was working",
};

/** Getting an engine that fits, per place (docs/server.md for a server). */
const AGAIN: Record<NativeFrom, string> = {
  checkout: "run `pnpm niulang native build` in the Qixi folder, then start Qixi again",
  server: "give the server the engine file made for this version (`sudo qixi-server update --from <folder> --engine <file>`), then start Qixi again",
  installed: "install the newest Qixi again",
  setting: "build the engine that NIULANG_ENGINE_NATIVE names again, or remove that setting, then start Qixi again",
};

/** `fallback`: the WebAssembly engine answers instead (not with NIULANG_ENGINE=native, which allows no other). */
export function engineProblem(kind: EngineProblem["kind"], from: NativeFrom, fallback: boolean): EngineProblem {
  return {
    kind,
    text: `${WHAT[kind]}. ${fallback ? "The built-in one is used instead: everything still works, but STEP files take longer to open." : "Nothing else is used instead, because NIULANG_ENGINE is set to native."}`,
    fix: `To get it back: ${kind === "stopped" ? "start Qixi again" : AGAIN[from]}.`,
  };
}
