/** What a knowledge base's process gets of the server's settings (Q0112). */
import { homedir } from "node:os";
import { join } from "node:path";
import { DISCORD_ENV } from "@zhinu/server/discord-settings";
import { KB_ID_ENV } from "@zhinu/server/several";
import { BEHIND } from "./line.ts";
import { type KbEntry, SHARED } from "./kbs.ts";

/** The settings that are the front's alone go; what differs from one to the next is set. */
export function ownOf(id: string, config: string, e: NodeJS.ProcessEnv): void {
  for (const k of ["QIXI_KBS_DIR", "QIXI_KB_SLEEP_MINUTES", "QIXI_KBS_AWAKE", "ZHINU_WORKSPACE", "QIXI_SIGN_IN_DIR", "QIXI_KB_USERS", ...DISCORD_ENV]) delete e[k];
  // Results of calculations are kept by what went in, but their folders are listed and shown: each its own. The shared one keeps its.
  if (id !== SHARED) {
    const was = e["NIULANG_STRENGTH_DIR"];
    e["NIULANG_STRENGTH_DIR"] = join(config, "cache", "strength");
    // One solver at a time on the whole computer, as before: they all look at the shared one's lock.
    e["NIULANG_LOCK_DIR"] = was || join(e["HOME"] || homedir(), ".cache", "niulang", "strength");
  } else delete e["QIXI_LIMIT_KB_MB"]; // how large one may get is for the others
}

/** What a process gets of the front's own environment, and what is its own. QIXI_SEVERAL_KBS stays, so that it knows it is one of several (`severalKbs`). */
export function envFor(kb: KbEntry, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const e: NodeJS.ProcessEnv = { ...env, [BEHIND]: "1", QIXI_PORT: "0", ZHINU_KB: kb.folder, ZHINU_CONFIG_DIR: kb.config, [KB_ID_ENV]: kb.id };
  ownOf(kb.id, kb.config, e);
  return e;
}
