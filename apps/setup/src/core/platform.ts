/**
 * Where things are on each system (Qixi Q0049). Everything takes a `SetupEnv` (system, home folder, environment), so the
 * tests compute Windows and macOS paths on Linux, and every test runs on a fake home: nothing here reads the real
 * `os.homedir()` except `hostEnv()`.
 *
 * Per-user installs, no admin rights (the installer plan, point 2):
 *   Windows  %LOCALAPPDATA%\Programs\Qixi\app            install.json, setup\ (the kept Setup) beside it
 *   macOS    ~/Applications/Qixi.app                       install.json in ~/Library/Application Support/Qixi Setup/
 *                                                          (never inside the .app: changing a bundle breaks its signature)
 *   Linux    ~/.local/opt/qixi/app                         install.json beside it, a .desktop entry in
 *                                                          $XDG_DATA_HOME/applications (~/.local/share/applications)
 * Qixi's own settings stay where Qixi keeps them on every system (`~/.config/zhinu`, or $ZHINU_CONFIG_DIR), with its
 * Python environment in `python/` there (packages/server/src/python/native.ts `venvDir`); the knowledge base is where
 * kb.json says, else `Documents/Qixi` (packages/server/src/workspace.ts `kbChoice`; Ben, 2026-12-16: "Documents/Qixi
 * for testers").
 */
import { homedir } from "node:os";
import { posix, win32 } from "node:path";

export type Platform = "linux" | "darwin" | "win32";

export interface SetupEnv {
  platform: Platform;
  arch: string;
  home: string;
  env: Record<string, string | undefined>;
  /** Tests only: join paths POSIX-style whatever the system, so the Windows logic runs inside a Linux test folder. */
  posixPaths?: boolean;
}

export function hostEnv(): SetupEnv {
  const p = process.platform;
  return { platform: p === "darwin" || p === "win32" ? p : "linux", arch: process.arch, home: homedir(), env: { ...process.env } };
}

/** The path module for that system (so Windows paths are joined with `\` even when a test runs on Linux). */
export const pathFor = (e: SetupEnv) => (e.platform === "win32" && !e.posixPaths ? win32 : posix);

export const PLATFORM_NAMES: Record<Platform, string> = { linux: "Linux", darwin: "macOS", win32: "Windows" };

export interface InstallPaths {
  /** The folder Setup owns: install.json, the kept Setup (Windows), temporary folders while installing. */
  root: string;
  /** Where the Qixi app goes (replaced as a whole on upgrade). */
  appDir: string;
  installJson: string;
  /** Windows: the copy of Setup the "Add or remove programs" entry runs. */
  setupDir: string;
  /** Shortcuts Setup makes (and removes on uninstall). */
  menuShortcut?: string;
  desktopShortcut?: string;
}

const winAppData = (e: SetupEnv, local: boolean) => {
  const p = pathFor(e);
  const v = local ? e.env.LOCALAPPDATA : e.env.APPDATA;
  return v || p.join(e.home, "AppData", local ? "Local" : "Roaming");
};
export const xdgConfig = (e: SetupEnv) => e.env.XDG_CONFIG_HOME || posix.join(e.home, ".config");
export const xdgData = (e: SetupEnv) => e.env.XDG_DATA_HOME || posix.join(e.home, ".local", "share");

export function installPaths(e: SetupEnv): InstallPaths {
  if (e.platform === "win32") {
    const p = pathFor(e);
    const root = p.join(winAppData(e, true), "Programs", "Qixi");
    const programs = p.join(winAppData(e, false), "Microsoft", "Windows", "Start Menu", "Programs");
    return {
      root,
      appDir: p.join(root, "app"),
      installJson: p.join(root, "install.json"),
      setupDir: p.join(root, "setup"),
      menuShortcut: p.join(programs, "Qixi.lnk"),
      desktopShortcut: p.join(e.env.USERPROFILE || e.home, "Desktop", "Qixi.lnk"),
    };
  }
  if (e.platform === "darwin") {
    const p = posix;
    const root = p.join(e.home, "Library", "Application Support", "Qixi Setup");
    return { root, appDir: p.join(e.home, "Applications", "Qixi.app"), installJson: p.join(root, "install.json"), setupDir: p.join(root, "setup") };
  }
  const p = posix;
  const root = p.join(e.home, ".local", "opt", "qixi");
  return {
    root,
    appDir: p.join(root, "app"),
    installJson: p.join(root, "install.json"),
    setupDir: p.join(root, "setup"),
    menuShortcut: p.join(xdgData(e), "applications", "qixi.desktop"),
  };
}

/** Qixi's settings folder (packages/server: `$ZHINU_CONFIG_DIR ?? ~/.config/zhinu`, the same on every system). */
export const qixiConfigDir = (e: SetupEnv) => e.env.ZHINU_CONFIG_DIR || pathFor(e).join(e.home, ".config", "zhinu");

/** Qixi's own Python environment (packages/server/src/python/native.ts `venvDir` / `venvPython`): Qixi uses it first. */
export const qixiVenv = (e: SetupEnv) => pathFor(e).join(qixiConfigDir(e), "python");
export const qixiVenvPython = (e: SetupEnv) => pathFor(e).join(qixiVenv(e), ...(e.platform === "win32" ? ["Scripts", "python.exe"] : ["bin", "python"]));

/** Setup's own state: the AI's suggestions (recommend.json) and the backups of every config file it changed. */
export const setupStateDir = (e: SetupEnv) => e.env.QIXI_SETUP_STATE_DIR || pathFor(e).join(e.home, ".config", "qixi-setup");
