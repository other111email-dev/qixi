/** Starting by itself when the person signs in to their computer: a systemd user unit, only after they said yes. */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";

export const UNIT = "qixi-connect.service";
export const unitFile = () => join(process.env["XDG_CONFIG_HOME"]?.startsWith("/") ? process.env["XDG_CONFIG_HOME"] : join(process.env["HOME"] ?? "/nonexistent", ".config"), "systemd/user", UNIT);

const word = (s: string) => `"${s.replace(/[\\"]/g, "\\$&").replaceAll("%", "%%").replaceAll("$", "$$$$")}"`;
export function unitText(node: string, main: string, more: string[]): string {
  return `[Unit]
Description=Qixi Connect: answers your Qixi chat with your own AI
After=network-online.target

[Service]
ExecStart=${[node, main, "run", ...more].map(word).join(" ")}
Restart=on-failure
RestartSec=10
UMask=0077
# Its end is told to Qixi Connect alone, which ends the AI gently; what is left after that is ended too.
KillMode=mixed
TimeoutStopSec=20

[Install]
WantedBy=default.target
`;
}

/** Why this copy of the program is no place to start from by itself, as it won't stay: a temporary folder, or a git worktree. */
export function wontStay(main: string, temporary = [tmpdir(), "/tmp", "/var/tmp", "/dev/shm", "/run"]): string | undefined {
  const real = (p: string) => {
    try {
      return realpathSync(p);
    } catch {
      return p;
    }
  };
  const at = real(main);
  if (temporary.some((t) => at.startsWith(`${real(t)}${sep}`))) return "this copy is in a temporary folder";
  // A worktree has a file `.git` where a checkout has a folder.
  for (let d = dirname(at); d !== dirname(d); d = dirname(d)) if (existsSync(join(d, ".git"))) return statSync(join(d, ".git")).isFile() ? "this copy is a git worktree, which goes away" : undefined;
  return undefined;
}

/** `systemctl` by full path; the tests name a stand-in. */
export type Ctl = (...args: string[]) => boolean;
export const systemctl: Ctl = (...args) => spawnSync("/usr/bin/systemctl", ["--user", ...args], { stdio: ["ignore", "ignore", "ignore"], timeout: 30_000 }).status === 0;

export const startsByItself = () => existsSync(unitFile());
export function startByItself(ctl: Ctl, node: string, main: string, more: string[]): boolean {
  mkdirSync(dirname(unitFile()), { recursive: true });
  writeFileSync(unitFile(), unitText(node, main, more), { mode: 0o600 });
  return ctl("daemon-reload") && ctl("enable", UNIT) && ctl("restart", UNIT);
}
export function dontStartByItself(ctl: Ctl): void {
  if (!startsByItself()) return;
  ctl("disable", "--now", UNIT);
  rmSync(unitFile(), { force: true });
  ctl("daemon-reload");
}
