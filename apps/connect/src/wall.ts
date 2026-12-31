/**
 * The wall around a coding agent that Qixi Connect starts (Qixi Q0271). The words come over a server, and whoever runs
 * it could send any, so what the agent can reach is decided here, by Linux (bubblewrap), and not by what it is told.
 *
 * Inside there is an empty machine: no home folder, no shell, none of /bin or /usr/bin, only the system's library folders, the
 * certificates, the agent's own program, and the few places of it that the adapter names. The internet is open: it needs
 * its maker and Qixi. So are this computer's own ports and the home network's. The desktop's sockets are not (syscalls.ts).
 * No agent is started without this wall.
 *
 * macOS and Windows have walls of their own (wall-mac.ts, wall-windows.ts, Qixi Q0480), behind the same `Wall` and `wallWorks`; run.ts takes the one of this
 * computer. They can't show a file under another name, only refuse: so there every place is seen where it is (`seen`).
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { socketFilter } from "./syscalls.ts";
import { macWorks } from "./wall-mac.ts";
import { windowsWorks } from "./wall-windows.ts";

const BWRAPS = ["/usr/bin/bwrap", "/bin/bwrap", "/usr/local/bin/bwrap"];
const PROXIES = ["/usr/bin/xdg-dbus-proxy", "/usr/libexec/xdg-dbus-proxy", "/usr/local/bin/xdg-dbus-proxy"];
/** By full path: never one that a changed PATH names. */
export const bwrapPath = () => BWRAPS.find((p) => existsSync(p));
export const busProxyPath = () => PROXIES.find((p) => existsSync(p));

const arch = process.arch === "arm64" ? "aarch64" : "x86_64";
/** Not /usr/bin, and not all of /usr/lib. A few programs lie among these libraries too (on the laptop it was measured on, WebKit's and Samba's helpers; no shell was seen). */
const LIBRARIES = [`/lib/${arch}-linux-gnu`, `/usr/lib/${arch}-linux-gnu`, "/lib64", "/usr/lib64", "/etc/ld.so.cache"];
/** To find a server by its name, and to check that it is the one. */
const NETWORK = ["/etc/resolv.conf", "/etc/hosts", "/etc/nsswitch.conf", "/etc/gai.conf", "/etc/ssl", "/etc/ca-certificates", "/etc/pki", "/usr/share/ca-certificates", "/etc/localtime"];

export type Place =
  /** `from` is seen at `at`. */
  | { type: "read" | "write"; from: string; at: string }
  /** An empty folder in memory. */
  | { type: "empty"; at: string };

export interface Wall {
  /** The person's home: exists inside, and is empty but for `places`. */
  home: string;
  /** Later ones lie over earlier ones. */
  places: Place[];
  /** Its working folder, inside. */
  chdir: string;
  /** It may open the desktop's sockets, abstract ones too (X, for one). Antigravity's keyring needs it: one more reason why that is off. */
  desktopSockets?: true;
  /** For macOS and Windows, which would refuse all else: what must be known there and not on Linux. Without it no wall is made there. */
  elsewhere?: Elsewhere;
}
export interface Elsewhere {
  /** Whose wall it is, in plain letters: each AI has rights of its own (Windows). */
  who: string;
  /** Qixi Connect's own folder. Nothing outside it is ever opened to an AI on Windows. */
  own: string;
  /** Programs that the AI's own may start, by full path. All others are refused. */
  programs?: string[];
  /** macOS: files that may be made and changed in a folder of the person's, by how their names begin. */
  names?: { in: string; begin: string }[];
}
/** Where something of ours is seen inside: at a short name of our own on Linux, where it really is elsewhere. */
export const seen = (from: string, onLinux: string): string => (process.platform === "linux" ? onLinux : from);
/** Where bubblewrap reads the filter from: the one place after the usual three. */
export const FILTER_FD = 3;

/**
 * bubblewrap's arguments up to the program. The program is the first process in there (`--as-pid-1`): bubblewrap's own
 * would be one without the filter, beside it.
 */
export function wallArgs(w: Wall): string[] {
  const args = ["--unshare-all", "--share-net", "--die-with-parent", "--new-session", "--as-pid-1", "--cap-drop", "ALL", ...(w.desktopSockets ? [] : ["--seccomp", String(FILTER_FD)]), "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp"];
  for (const p of [...LIBRARIES, ...NETWORK]) if (existsSync(p)) args.push("--ro-bind", realpathSync(p), p);
  args.push("--tmpfs", w.home);
  for (const p of w.places) {
    if (p.type === "empty") args.push("--tmpfs", p.at);
    else args.push(p.type === "read" ? "--ro-bind" : "--bind", p.from, p.at);
  }
  args.push("--remount-ro", "/", "--chdir", w.chdir, "--");
  return args;
}

const INSTALL: Record<string, string> = { "/usr/bin/apt": "sudo apt install bubblewrap", "/usr/bin/dnf": "sudo dnf install bubblewrap", "/usr/bin/pacman": "sudo pacman -S bubblewrap", "/usr/bin/zypper": "sudo zypper install bubblewrap" };
/** Ubuntu since 23.10 lets no program without a rule make such a wall. The rule beside this program is the one that a Qixi server uses (Q0104). */
export const RULE = "/etc/apparmor.d/qixi-bwrap";
function ruleFor(): string | undefined {
  try {
    if (readFileSync("/proc/sys/kernel/apparmor_restrict_unprivileged_userns", "utf8").trim() !== "1") return undefined;
  } catch {
    return undefined;
  }
  const here = dirname(fileURLToPath(import.meta.url)), rule = [join(here, "bwrap.apparmor"), join(here, "../../../scripts/server-bwrap.apparmor")].find((p) => existsSync(p));
  return rule && !existsSync(RULE)
    ? `This system lets no program lock another one in unless a rule allows it. This allows it to bubblewrap, for everybody on this computer; it asks for your password:\n    sudo install -m 644 '${rule.replaceAll("'", "'\\''")}' ${RULE} && sudo apparmor_parser -r ${RULE}`
    : undefined;
}

export type Works = { ok: true } | { ok: false; says: string };
/**
 * Where the wall has passed its trials (test/breakout.test.ts) on a real computer of that kind. The others stay off, and only a trial turns one on
 * for itself, by a variable that nothing a server sends can set.
 */
const PASSED: readonly NodeJS.Platform[] = ["linux"];
export const onTrial = () => process.env["QIXI_CONNECT_TRIAL"] === "1";

/** Whether this computer can build the wall, filter and all: tried around a program that does nothing. */
export function wallWorks(): Works {
  if (!PASSED.includes(process.platform) && !(onTrial() && ["darwin", "win32"].includes(process.platform))) return { ok: false, says: "Qixi Connect runs on Linux only for now." };
  if (process.platform === "darwin") return macWorks();
  if (process.platform === "win32") return windowsWorks();
  const bwrap = bwrapPath();
  if (!bwrap) return { ok: false, says: `A small program that keeps your files out of the AI's reach is missing. Install it with: ${INSTALL[Object.keys(INSTALL).find((p) => existsSync(p)) ?? ""] ?? "your system's package manager; its package is named bubblewrap"}` };
  const filter = socketFilter(process.arch);
  if (!filter) return { ok: false, says: "Qixi Connect can't lock an AI in on this kind of computer yet, so none is started." };
  const r = spawnSync(bwrap, ["--unshare-all", "--die-with-parent", "--as-pid-1", "--seccomp", "0", "--ro-bind", "/", "/", "--proc", "/proc", "/bin/true"], { timeout: 10_000, env: {}, encoding: "utf8", input: filter });
  if (r.status === 0) return { ok: true };
  const rule = ruleFor();
  if (rule) return { ok: false, says: rule };
  return { ok: false, says: `This computer doesn't let bubblewrap keep your files out of the AI's reach, so no AI is started (${(r.stderr || r.error?.message || "no reason given").trim().slice(0, 200)}).` };
}
