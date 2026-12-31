/** Where setup.sh puts the program, and how it goes away again (Qixi Q0330). A copy that wasn't put there by it is never removed. */
import { spawn } from "node:child_process";
import { existsSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

/** Setup writes this word into the small command that it makes, and looks for it before it replaces one. */
const MARK = "# Qixi Connect's own command";
export interface Installed {
  folder: string;
  command: string;
  /** All of it, with what it kept, goes with this one; else `folder` alone. */
  whole?: string;
}
/** On Windows its command goes to where Windows itself has such names for each person, and where every terminal looks. */
const windowsCommand = (env: NodeJS.ProcessEnv) => join(env["LOCALAPPDATA"] ?? "", "Microsoft\\WindowsApps\\qixi-connect.cmd");
export function installed(main: string, env = process.env): Installed | undefined {
  const home = env["HOME"], data = env["XDG_DATA_HOME"]?.startsWith("/") ? env["XDG_DATA_HOME"] : home && join(home, ".local/share");
  const win = process.platform === "win32", mac = process.platform === "darwin", local = env["LOCALAPPDATA"];
  if (win ? !local : !home || !data) return undefined;
  const whole = win ? join(local!, "qixi-connect") : mac ? join(home!, "Library/Application Support/qixi-connect") : undefined;
  const folder = whole ? join(whole, "program") : join(data!, "qixi-connect"), command = win ? windowsCommand(env) : join(home!, ".local/bin/qixi-connect");
  try {
    return realpathSync(dirname(main)) === realpathSync(folder) && existsSync(join(folder, "installed")) ? { folder, command, ...(whole && { whole }) } : undefined;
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
  // Windows deletes no program that runs, and this is one: a moment later its own shell does it. The place is told by a variable, so nothing in its name can be an order.
  if (process.platform === "win32")
    return void spawn(join(process.env["SystemRoot"] ?? "C:\\Windows", "System32\\cmd.exe"), ["/d", "/v:off", "/c", 'for /l %i in (1,1,30) do @if exist "%QIXI_GONE%" (rmdir /s /q "%QIXI_GONE%" >nul 2>nul & ping -n 2 127.0.0.1 >nul)'], {
      env: { SystemRoot: process.env["SystemRoot"], PATH: join(process.env["SystemRoot"] ?? "C:\\Windows", "System32"), QIXI_GONE: i.whole ?? i.folder }, cwd: process.env["SystemRoot"] ?? "C:\\", detached: true, stdio: "ignore", windowsHide: true, windowsVerbatimArguments: true,
    }).unref();
  rmSync(i.whole ?? i.folder, { recursive: true, force: true });
}
