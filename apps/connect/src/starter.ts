/** Starting by itself at sign-in, as each system does it (Q0480): systemd on Linux (service.ts), launchd on a Mac, the list of startup apps on Windows. */
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { dontStartByItself, startByItself, startsByItself, systemctl, UNIT } from "./service.ts";
import { onTrial } from "./wall.ts";
import { helperPath } from "./wall-windows.ts";

export interface Starter {
  is(): boolean;
  /** From now on, and now. False: this computer didn't take it. */
  on(node: string, main: string, more: string[]): boolean;
  off(): void;
  /** Ends it for now, and lets it go on. Undefined: it is asked to end by itself, by its own door (main.ts). */
  pause?(): void;
  goOn(): void;
}

const linux: Starter = {
  is: startsByItself, on: (node, main, more) => startByItself(systemctl, node, main, more), off: () => dontStartByItself(systemctl),
  pause: () => void systemctl("stop", UNIT), goOn: () => void systemctl("start", UNIT),
};

/** launchd.plist(5): read again on a Mac is one of the things its trial is for. */
const LABEL = "app.qixi.connect";
export const plistFile = (home = homedir()) => join(home, "Library/LaunchAgents", `${LABEL}.plist`);
const xml = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
export function plistText(node: string, main: string, more: string[], log: string): string {
  const s = (v: string) => `<string>${xml(v)}</string>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key>${s(LABEL)}
<key>ProgramArguments</key><array>${[node, main, "run", ...more].map(s).join("")}</array>
${onTrial() ? `<key>EnvironmentVariables</key><dict><key>QIXI_CONNECT_TRIAL</key><string>1</string><key>HOME</key>${s(process.env["HOME"] ?? homedir())}</dict>\n` : ""}<key>RunAtLoad</key><true/>
<key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
<key>ThrottleInterval</key><integer>10</integer>
<key>ExitTimeOut</key><integer>20</integer>
<key>Umask</key><integer>63</integer>
<key>StandardOutPath</key>${s(log)}
<key>StandardErrorPath</key>${s(log)}
</dict></plist>
`;
}
const launchctl = (...args: string[]) => spawnSync("/bin/launchctl", args, { stdio: "ignore", timeout: 30_000 }).status === 0;
const domain = () => `gui/${process.getuid?.() ?? ""}`;
const mac = (own: string): Starter => {
  const boot = () => {
    // It takes launchd a moment to let go of the one that was there.
    for (let i = 0; i < 10; i++) {
      if (launchctl("bootstrap", domain(), plistFile())) return true;
      spawnSync("/bin/sleep", ["1"]);
    }
    return false;
  };
  const out = () => void launchctl("bootout", `${domain()}/${LABEL}`);
  return {
    is: () => existsSync(plistFile()),
    on(node, main, more) {
      mkdirSync(dirname(plistFile()), { recursive: true });
      mkdirSync(own, { recursive: true, mode: 0o700 });
      const log = join(own, "log.txt");
      writeFileSync(log, "", { mode: 0o600 });
      out();
      writeFileSync(plistFile(), plistText(node, main, more, log), { mode: 0o600 });
      chmodSync(plistFile(), 0o600);
      return boot();
    },
    off() {
      if (!existsSync(plistFile())) return;
      out();
      rmSync(plistFile(), { force: true });
    },
    pause: out,
    goOn: () => void boot(),
  };
};

/** By the wall's own small program, which runs it without a window (windows/qixi-wall.cs, `behind`), from behind.txt beside it. */
const windows: Starter = (() => {
  const exe = () => helperPath(), tell = (...a: string[]) => (exe() ? spawnSync(exe()!, a, { encoding: "utf8", windowsHide: true, timeout: 30_000 }) : undefined);
  const go = () => spawn(exe()!, ["behind", dirname(exe()!)], { detached: true, stdio: "ignore", windowsHide: true }).on("error", () => {}).unref();
  return {
    is: () => tell("startup", "show")?.stdout.trim() === "yes",
    on(node, main, more) {
      if (!exe()) return false;
      writeFileSync(join(dirname(exe()!), "behind.txt"), [node, main, "run", ...more].join("\n"));
      if (tell("startup", "set")?.status !== 0) return false;
      go();
      return true;
    },
    off() {
      tell("startup", "clear");
      // One that failed and waits to try again finds this gone, and ends.
      if (exe()) rmSync(join(dirname(exe()!), "behind.txt"), { force: true });
    },
    goOn: () => void (exe() && go()),
  };
})();

export const starter = (own: string): Starter => (process.platform === "win32" ? windows : process.platform === "darwin" ? mac(own) : linux);
