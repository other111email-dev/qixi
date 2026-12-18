/**
 * Which Niulang add-ons are on when Niulang runs on its own (its CLI, MCP server and HTTP server; Niulang D0048).
 * Inside Zhinü's session the session decides (`liveFeatures` in session-addon.ts); on its own, the same
 * answer from the same file:
 *  1. `NIULANG_FEATURES` ("all", "core", or ids), for tests and scripts (Niulang D0006);
 *  2. the knowledge base's `_kb/features.json`, the one file for both tools (Zhinü D0127, D0297): `all`, or
 *     `niulang-<id>` listed, or `niulang` listed and `niulang-<id>` not turned off (`off`);
 *  3. every add-on (a source checkout, Niulang D0006 §2, Zhinü D0138).
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { featuresOn, MODULES } from "@niulang/core";

export type NiulangFeaturesSource = "env" | "kb" | "default";

export function niulangFeaturesFor(kb: string | undefined, env: string | undefined = process.env.NIULANG_FEATURES): { on: Set<string>; source: NiulangFeaturesSource } {
  if (env !== undefined) return { on: featuresOn(env), source: "env" };
  const file = kb ? join(kb, "_kb", "features.json") : undefined;
  if (file && existsSync(file)) {
    try {
      const raw = JSON.parse(readFileSync(file, "utf8")) as { all?: unknown; on?: unknown; off?: unknown };
      if (raw.all === true) return { on: featuresOn("all"), source: "kb" };
      const on = new Set(Array.isArray(raw.on) ? raw.on.filter((x): x is string => typeof x === "string") : []);
      const off = new Set(Array.isArray(raw.off) ? raw.off.filter((x): x is string => typeof x === "string") : []);
      const ids = MODULES.filter((m) => !m.core).map((m) => m.id).filter((id) => on.has(`niulang-${id}`) || (on.has("niulang") && !off.has(`niulang-${id}`)));
      return { on: new Set(ids), source: "kb" };
    } catch (e) {
      console.error(`Niulang: ignoring ${file}: ${(e as Error).message}`);
    }
  }
  return { on: featuresOn(undefined), source: "default" };
}
