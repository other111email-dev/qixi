/** Whether this server is set up for several knowledge bases (Q0112), asked by whatever isn't meant for such a server. Loads nothing of Qixi. */
import { resolve } from "node:path";

/** True in the front, in each process behind it, and in a program on the terminal that has the server's settings. Any value but none and "0" counts: a mistyped one never reads as "one knowledge base". */
export const severalKbs = (env: Record<string, string | undefined> = process.env): boolean => !["", "0", undefined].includes(env["QIXI_SEVERAL_KBS"]);
/**
 * Whether this process has what is the whole server's (the shared room General, Q0122): on a server with several, only the
 * shared one's, whose settings folder is the server's own. Unsure is no.
 */
export const servesTheServer = (settings: string, env: Record<string, string | undefined> = process.env): boolean =>
  env["QIXI_SIGN_IN_DIR"] ? resolve(env["QIXI_SIGN_IN_DIR"]) === resolve(settings) : !severalKbs(env) && !env["QIXI_BEHIND_FRONT"];
