/** Where setup.sh puts the program, and how it goes away again (Qixi Q0330). A copy that wasn't put there by it is never removed. */
import { existsSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

/** Setup writes this word into the small command that it makes, and looks for it before it replaces one. */
const MARK = "# Qixi Connect's own command";
export interface Installed {
  folder: string;
  command: string;
}
export function installed(main: string, env = process.env): Installed | undefined {
  const home = env["HOME"], data = env["XDG_DATA_HOME"]?.startsWith("/") ? env["XDG_DATA_HOME"] : home && join(home, ".local/share");
  if (!home || !data) return undefined;
  const folder = join(data, "qixi-connect"), command = join(home, ".local/bin/qixi-connect");
  try {
    return realpathSync(dirname(main)) === realpathSync(folder) && existsSync(join(folder, "installed")) ? { folder, command } : undefined;
  } catch {
    return undefined;
  }
}
export function uninstall(i: Installed): void {
  try {
    if (readFileSync(i.command, "utf8").includes(MARK)) rmSync(i.command);
  } catch {
    /* not there, or somebody else's */
  }
  rmSync(i.folder, { recursive: true, force: true });
}
