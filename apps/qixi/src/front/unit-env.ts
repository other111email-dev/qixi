/**
 * The settings of a process that systemd started as a Linux user of its own (Q0144). Its unit has the server's, as every process, and says which knowledge
 * base it is and where its settings and caches are; here the rest follows, as `envFor` does it for one that the front starts.
 */
import { dirname, join } from "node:path";
import { KB_ID } from "@zhinu/core";
import { KB_ID_ENV } from "@zhinu/server/several";
import { BEHIND } from "./line.ts";
import { ownOf } from "./spawn-env.ts";

export function unitEnv(env: NodeJS.ProcessEnv): void {
  const id = env[KB_ID_ENV] ?? "";
  if (id !== "shared" && !KB_ID.test(id)) throw new Error(`${KB_ID_ENV} isn't a knowledge base's id`);
  const shared = env["ZHINU_KB"]!;
  if (id !== "shared") env["ZHINU_KB"] = join(env["QIXI_KBS_DIR"] || join(dirname(shared), "kbs"), id);
  env[BEHIND] = "1";
  ownOf(id, env["ZHINU_CONFIG_DIR"]!, env);
  // A file that all may write could be used by one to fill the disk or to keep the others out for good: a name that ends with its process can't.
  delete env["NIULANG_LOCK_DIR"];
  env["NIULANG_LOCK_NAME"] = "qixi-solver";
}
