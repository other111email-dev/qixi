/**
 * Setup's context in a real process (Qixi Q0049): this computer, the payload Setup carries, how AI apps start its MCP
 * face, and the repository links from package.json (`qixiSetup`). Tests and development point it elsewhere with
 * $QIXI_SETUP_PAYLOAD (a payload folder) and $QIXI_SETUP_STATE_DIR; the fake home is $HOME (and $LOCALAPPDATA, $APPDATA,
 * $XDG_* for the other places).
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { McpEntry } from "./core/connect.ts";
import { realRunner } from "./core/files.ts";
import { readPayload } from "./core/install.ts";
import { hostEnv, type SetupEnv } from "./core/platform.ts";
import type { SetupContext } from "./core/state.ts";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string; qixiSetup?: { repo?: string | null; releases?: string | null } };
export const SETUP_VERSION = pkg.version;

/**
 * The payload folder Setup carries: $QIXI_SETUP_PAYLOAD, else `qp/` in the app's resources (batch 40 q5: short, for
 * Windows' 260-character path limit; Q0049 point 12), else `qixi-payload/` (the name builds used before).
 */
export const CARRIED_PAYLOAD_DIRS = ["qp", "qixi-payload"];
export function carriedPayloadDir(e: SetupEnv, resourcesPath?: string): string | undefined {
  if (e.env.QIXI_SETUP_PAYLOAD) return e.env.QIXI_SETUP_PAYLOAD;
  for (const name of CARRIED_PAYLOAD_DIRS) if (resourcesPath && existsSync(join(resourcesPath, name))) return join(resourcesPath, name);
  return undefined;
}

export function processContext(opts: { setupEntry: McpEntry; resourcesPath?: string; e?: SetupEnv }): SetupContext {
  const e = opts.e ?? hostEnv();
  const dir = carriedPayloadDir(e, opts.resourcesPath);
  const carried = dir ? readPayload(dir) : { error: "This Setup carries no Qixi (the copy Setup keeps once Qixi is installed, or a development build): download Setup again to install another version, or pick a payload file." };
  return {
    e,
    run: realRunner,
    setupVersion: SETUP_VERSION,
    carried,
    setupEntry: opts.setupEntry,
    links: { repo: e.env.QIXI_SETUP_REPO || pkg.qixiSetup?.repo || null, releases: e.env.QIXI_SETUP_RELEASES || pkg.qixiSetup?.releases || null },
  };
}
