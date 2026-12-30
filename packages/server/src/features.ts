/**
 * Which add-ons are on (D0127), for the session, the CLI and the MCP bridge.
 *
 * Where the setting comes from, first match wins:
 *  1. the workspace's `_kb/features.json` (written when someone turns one on or off);
 *  2. `$ZHINU_FEATURES` ("all", "core", or ids), for tests and scripted setups;
 *  3. the person's default, `~/.config/zhinu/features.json` (or $ZHINU_CONFIG_DIR);
 *  4. running from a source checkout (a developer or tester, D0138): every
 *     add-on, including ones added later, so nobody turns them on one by one;
 *  5. add-ons whose data is already in the workspace (so an existing workspace
 *     doesn't lose its units or instruments when Zhinü starts shipping bare);
 *  6. none: the bare core.
 *
 * A stored setting can also say `all` (`zhinu features on all`): every add-on,
 * including ones added later.
 *
 * Turning one off never deletes anything; its files stay and are listed as
 * belonging to an add-on that is off.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import {
  type Actor, ADDON_IDS, ADDON_MODULES, effectiveFeatures, FEATURES_FILE, FEATURES_SCHEMA_VERSION, type FeatureInfo, type FeaturePending, type FeatureSettings, type FeaturesState, MODULES, moduleById, moduleOfPath,
  INNER_ADDONS, OFF_FROM_SOURCE, parseFeatureList, parseFeatureSettings, dependentsOf, settingsOn, toggleFeature,
} from "@zhinu/core";
import { listFiles } from "./workspace.ts";

/** How long an agent's request waits for its person. */
const APPROVAL_MS = 10 * 60 * 1000;

const defaultConfigDir = () => process.env.ZHINU_CONFIG_DIR ?? join(homedir(), ".config", "zhinu");

/**
 * Running from a source checkout (the repo's `.git` next to this package), not
 * an installed copy: developers and testers get every add-on by default (D0138).
 * Not under vitest, whose tests check the bare default; they turn add-ons on themselves.
 */
const REPO = join(import.meta.dirname, "../../..");
export const fromCheckout = (): boolean => !process.env.VITEST && existsSync(join(REPO, ".git"));

export const workspaceFeaturesFile = (workspace: string) => join(workspace, FEATURES_FILE);
export const userFeaturesFile = (configDir = defaultConfigDir()) => join(configDir, "features.json");

function readSettings(file: string): FeatureSettings | undefined {
  if (!existsSync(file)) return undefined;
  try {
    return parseFeatureSettings(JSON.parse(readFileSync(file, "utf8")));
  } catch (e) {
    console.error(`Zhinü: ignoring ${file}: ${(e as Error).message}`);
    return undefined;
  }
}

function writeSettings(file: string, s: FeatureSettings) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(s, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
}

/** Add-ons with data in the workspace (path → owner), and how many files each has. */
export function addonFiles(workspace: string | undefined): Map<string, number> {
  const out = new Map<string, number>();
  if (!workspace || !existsSync(workspace)) return out;
  for (const f of listFiles(workspace, 20000)) {
    const m = moduleOfPath(f.path);
    if (m) out.set(m.id, (out.get(m.id) ?? 0) + 1);
  }
  return out;
}

/**
 * What an installed Qixi and a server start with (Q0098, amends Q0051 point 9 and Q0083 point 3): the add-ons whose
 * button stands in the top bar beside Schematic and Simulate, and the shared rooms, which nobody alone sees (Q0122). The others are turned on in Settings, Add-ons.
 */
export const INSTALLED_FEATURES: readonly string[] = ["niulang", "layout", "lab", "rooms"];

/**
 * The add-ons an installed program has on when nothing is stored and nothing says otherwise (instead of none):
 * INSTALLED_FEATURES in the installed Qixi and on a server. A stored setting, $ZHINU_FEATURES or a source checkout
 * still decide first; found data comes on top. Default: none (the bare default).
 */
let installedDefault: string[] = [];
export function setInstalledDefaultFeatures(ids: readonly string[]): void {
  installedDefault = [...ids];
}

/** The add-ons on for a workspace, and where that came from (no session needed: the CLI uses this too). */
export function resolveFeatures(workspace: string | undefined, configDir = defaultConfigDir(), checkout = fromCheckout()): { on: string[]; source: FeaturesState["source"]; stored?: FeatureSettings } {
  const ws = workspace ? readSettings(workspaceFeaturesFile(workspace)) : undefined;
  if (ws) return { on: settingsOn(ws), source: "kb", stored: ws };
  if (process.env.ZHINU_FEATURES !== undefined) return { on: parseFeatureList(process.env.ZHINU_FEATURES), source: "env" };
  const user = readSettings(userFeaturesFile(configDir));
  if (user) return { on: settingsOn(user), source: "user", stored: user };
  if (checkout) return { on: ADDON_IDS.filter((x) => !OFF_FROM_SOURCE.has(x)), source: "checkout" };
  const found = [...addonFiles(workspace).keys()];
  // With what is inside them, as a stored list has: Niulang's moving examples need Motion.
  const installed = settingsOn({ on: installedDefault });
  if (found.length) return { on: effectiveFeatures([...new Set([...found, ...installed])]), source: "detected" };
  return { on: installed, source: "default" };
}

const who = (a: Actor) => (a.kind === "human" ? a.id : `${a.model} for ${a.onBehalfOf ?? "nobody"}`);

/** The id that turns every add-on on (including later ones) or off. */
export const ALL = "all";

/**
 * Turn one on or off, or `all` (every add-on, including ones added later, D0138), and save it
 * (the workspace's file, or the person's default). Used by the session and the CLI.
 * Turning one off while `all` is set keeps the others on but drops `all`.
 */
export function storeFeature(target: { workspace?: string; configDir?: string; scope?: "kb" | "user" }, id: string, on: boolean, by: string, note?: string): { on: string[]; changed: string[]; all: boolean } {
  const scope = target.scope ?? (target.workspace ? "kb" : "user");
  if (scope === "kb" && !target.workspace) throw new Error("This server has no knowledge base; use the person's default instead");
  const cur = resolveFeatures(scope === "kb" ? target.workspace : undefined, target.configDir);
  // Keep ids a newer Zhinü wrote (unknown here) when saving.
  const keep = (cur.stored?.on ?? []).filter((x) => !ADDON_IDS.includes(x));
  const wasAll = !!cur.stored?.all;
  let r: { on: string[]; changed: string[] }, all: boolean;
  if (id === ALL) {
    r = on ? { on: [...ADDON_IDS], changed: ADDON_IDS.filter((x) => !cur.on.includes(x)) } : { on: [], changed: [...cur.on] };
    all = on;
  } else {
    r = toggleFeature(cur.on, id, on);
    // What is inside it comes with it now, as it would from the stored list at the next start (settingsOn), but for what was turned off.
    if (on) {
      const inner = [...INNER_ADDONS].filter(([x, outer]) => r.changed.includes(outer) && !r.on.includes(x) && !cur.stored?.off?.includes(x)).map(([x]) => x);
      if (inner.length) r = { on: ADDON_IDS.filter((x) => r.on.includes(x) || inner.includes(x)), changed: [...r.changed, ...inner] };
    }
    all = wasAll && on;
  }
  // Nothing to write: same add-ons on and the same `all` (a no-op shouldn't turn a default into a stored setting).
  if (!r.changed.length && all === wasAll) return { ...r, all };
  const file = scope === "kb" ? workspaceFeaturesFile(target.workspace!) : userFeaturesFile(target.configDir);
  // Inner add-ons (D0297) turned off stay off (`off`); turning one on, or everything on or off, clears it.
  const offBefore = (cur.stored?.off ?? []).filter((x) => x !== id);
  const off = id === ALL ? [] : !on && INNER_ADDONS.has(id) ? [...offBefore, id] : on ? offBefore.filter((x) => !r.changed.includes(x)) : offBefore;
  writeSettings(file, { schemaVersion: FEATURES_SCHEMA_VERSION, on: [...r.on, ...(all ? [] : keep)], ...(all ? { all: true as const } : {}), ...(off.length ? { off } : {}), updatedAt: new Date().toISOString(), updatedBy: by, ...(note ? { note } : {}) });
  return { ...r, all };
}

export interface FeaturesHostOptions {
  workspace?: string;
  configDir?: string;
  /** Which add-ons are on changed: the session (un)loads them and tells clients. */
  changed: (state: FeaturesState, turnedOn: string[], turnedOff: string[]) => void;
  pendingChanged: (list: FeaturePending[]) => void;
}

export class FeaturesHost {
  private opts: FeaturesHostOptions;
  private current: { on: string[]; source: FeaturesState["source"]; stored?: FeatureSettings };
  private pending = new Map<string, FeaturePending & { resolve: (ok: boolean) => void }>();
  private counts?: { at: number; files: Map<string, number> };

  constructor(opts: FeaturesHostOptions) {
    this.opts = opts;
    this.current = resolveFeatures(opts.workspace, opts.configDir);
    this.seen = this.stamp();
  }

  /**
   * The workspace file's identity, to notice `zhinu features on|off` (or an edit) while running.
   * Not the modification time alone: the clock behind it ticks every few milliseconds, so an "on"
   * and an "off" written within one tick looked unchanged. Each store renames a new file into place
   * (a new inode), and the size changes with what's in it.
   */
  private seen = "";
  private stamp(): string {
    try {
      if (!this.opts.workspace) return "";
      const s = statSync(workspaceFeaturesFile(this.opts.workspace));
      return `${s.ino}:${s.size}:${s.mtimeMs}`;
    } catch {
      return "";
    }
  }
  private fromDisk() {
    const t = this.stamp();
    if (t === this.seen) return;
    this.seen = t;
    const before = new Set(this.current.on), wasAll = !!this.current.stored?.all;
    this.current = resolveFeatures(this.opts.workspace, this.opts.configDir);
    const turnedOn = this.current.on.filter((x) => !before.has(x)), turnedOff = [...before].filter((x) => !this.current.on.includes(x));
    if (turnedOn.length || turnedOff.length || wasAll !== !!this.current.stored?.all) {
      this.counts = undefined;
      this.opts.changed(this.state(), turnedOn, turnedOff);
    }
  }

  /** Add-ons that are on now. */
  on(): ReadonlySet<string> {
    this.fromDisk();
    return new Set(this.current.on);
  }

  isOn = (id: string) => this.current.on.includes(id);

  /** The add-on a workspace-relative path belongs to, with whether it is on (for file listings). */
  addonOf(path: string): { id: string; name: string; on: boolean } | undefined {
    const m = moduleOfPath(path);
    return m ? { id: m.id, name: m.name, on: this.isOn(m.id) } : undefined;
  }

  state(): FeaturesState {
    if (!this.counts || Date.now() - this.counts.at > 10_000) this.counts = { at: Date.now(), files: addonFiles(this.opts.workspace) };
    const on = new Set(this.current.on);
    const modules: FeatureInfo[] = MODULES.map((m) => ({
      id: m.id, name: m.name, description: m.description, core: !!m.core, on: !!m.core || on.has(m.id),
      depends: m.depends, neededBy: m.core ? [] : dependentsOf(m.id, on), decisions: m.decisions, why: m.why, files: this.counts!.files.get(m.id) ?? 0, ...(m.app ? { app: m.app } : {}),
    }));
    return {
      modules, on: [...this.current.on], source: this.current.source, ...(this.current.stored?.all ? { all: true } : {}),
      ...(this.opts.workspace ? { file: workspaceFeaturesFile(this.opts.workspace) } : {}),
      pending: this.pendingList(),
    };
  }

  pendingList(): FeaturePending[] {
    return [...this.pending.values()].map(({ resolve: _r, ...p }) => p);
  }

  /** A person's change applies at once; an agent's waits for its person (D0127: turning features on or off needs the person's approval). */
  async set(actor: Actor, id: string, enable: boolean, why?: string): Promise<FeaturesState & { changed: string[]; message: string }> {
    const m = id === ALL ? { name: "Every add-on" } : moduleById(id);
    if (!m) throw new Error(`No feature "${id}". Features: ${ADDON_IDS.join(", ")}, or ${ALL}`);
    // Check it would work before asking anyone.
    if (id === ALL) {
      const same = enable ? !!this.current.stored?.all : this.current.on.length === 0;
      if (same) return { ...this.state(), changed: [], message: `Every add-on is already ${enable ? "on" : "off"}.` };
    } else {
      const preview = toggleFeature(this.current.on, id, enable);
      if (!preview.changed.length) return { ...this.state(), changed: [], message: `${m.name} is already ${enable ? "on" : "off"}.` };
    }
    if (actor.kind === "agent") {
      const ok = await this.ask(actor, id, enable, why);
      if (!ok) throw new Error(`Not done: nobody allowed turning ${m.name} ${enable ? "on" : "off"} (the person allows it in Settings → Agents ask)`);
    }
    return this.apply(who(actor), id, enable, why);
  }

  private apply(by: string, id: string, enable: boolean, why?: string) {
    const before = new Set(this.current.on);
    const r = storeFeature({ ...(this.opts.workspace ? { workspace: this.opts.workspace } : {}), ...(this.opts.configDir ? { configDir: this.opts.configDir } : {}) }, id, enable, by, why);
    this.current = { on: r.on, source: this.opts.workspace ? "kb" : "user", ...(r.all ? { stored: { schemaVersion: FEATURES_SCHEMA_VERSION, on: r.on, all: true } } : {}) };
    this.seen = this.stamp();
    this.counts = undefined;
    const turnedOn = r.on.filter((x) => !before.has(x)), turnedOff = [...before].filter((x) => !r.on.includes(x));
    const state = this.state();
    this.opts.changed(state, turnedOn, turnedOff);
    const needed = turnedOn.filter((x) => x !== id && !INNER_ADDONS.has(x));
    const names = (ids: string[]) => ids.map((x) => moduleById(x)!.name).join(", ");
    const message = id === ALL
      ? (enable ? `Every add-on on, including ones added later${turnedOn.length ? ` (turned on: ${names(turnedOn)})` : ""}.` : `Every add-on off${turnedOff.length ? ` (${names(turnedOff)})` : ""}. Their data stays in the workspace.`)
      : enable
      ? `${names(turnedOn)} on.${needed.length ? ` (${names(needed)} ${needed.length > 1 ? "are" : "is"} needed by ${moduleById(id)!.name}.)` : ""}`
      : `${names(turnedOff)} off. Its data stays in the workspace and comes back when it is on again.`;
    return { ...state, changed: r.changed, message };
  }

  private ask(actor: Actor, feature: string, on: boolean, why?: string): Promise<boolean> {
    const id = randomUUID();
    return new Promise<boolean>((resolve) => {
      const done = (ok: boolean) => {
        if (!this.pending.delete(id)) return;
        this.opts.pendingChanged(this.pendingList());
        resolve(ok);
      };
      this.pending.set(id, { id, feature, on, by: actor, ...(why ? { why } : {}), at: new Date().toISOString(), resolve: done });
      this.opts.pendingChanged(this.pendingList());
      setTimeout(() => done(false), APPROVAL_MS).unref?.();
    });
  }

  /** A person allows or refuses an agent's request. */
  decide(actor: Actor, id: string, allow: boolean): FeaturesState {
    if (actor.kind !== "human") throw new Error("Only a person can allow or refuse turning features on or off");
    const p = this.pending.get(id);
    if (!p) throw new Error("No such request (it may have timed out or been decided already)");
    p.resolve(allow);
    return this.state();
  }

  /** Refuse whatever is still waiting (the session is closing). */
  close() {
    for (const p of [...this.pending.values()]) p.resolve(false);
  }
}

/** For tests and diagnostics: every add-on's manifest. */
export const ADDONS = ADDON_MODULES;
