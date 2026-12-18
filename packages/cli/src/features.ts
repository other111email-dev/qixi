/**
 * `zhinu features …` (D0127): which add-ons are on in a workspace, and turning
 * them on or off. Writes the same `_kb/features.json` the session does,
 * through the same function, as the person running it. Add-on subcommands
 * (`zhinu faults`, `zhinu lab`, …) are refused for a workspace where their
 * add-on is off.
 */
import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { featureOffMessage, featuresText, MODULES, moduleById, moduleOfCli, dependentsOf } from "@zhinu/core";
// Subpaths, not "@zhinu/server": its index brings the whole server and the agent (~700 modules, seconds per CLI run).
import { ALL, addonFiles, resolveFeatures, storeFeature, userFeaturesFile, workspaceFeaturesFile } from "@zhinu/server/features";
import { defaultKb } from "@zhinu/server/workspace";

export const featuresUsage = `  zhinu features list [<kb>]                     the core and the add-ons, which are on in this workspace (default: your workspace)
  zhinu features on|off <id> [<kb>] [--default]  turn an add-on on (with what it needs) or off (its data is kept); --default: your default for workspaces with no setting
  zhinu features on|off all [<kb>] [--default]   every add-on, including ones added later (D0138); from a source checkout that is already the default`;

const isKbDir = (p: string) => existsSync(resolve(p, "_kb", "kb.json")) && statSync(p).isDirectory();

/** The workspace a command works on: the first argument that is a knowledge base, else the default workspace. */
export function workspaceOf(args: string[]): string {
  return resolve(args.find((a) => existsSync(a) && isKbDir(a)) ?? defaultKb());
}

/** Refuse an add-on's subcommand when its add-on is off for that workspace. */
export function requireAddon(cmd: string, args: string[]): string | undefined {
  const m = moduleOfCli(cmd);
  if (!m) return undefined;
  const ws = workspaceOf(args);
  const { on } = resolveFeatures(ws);
  return on.includes(m.id) ? undefined : `${featureOffMessage(m, `zhinu ${cmd}`)} (workspace ${ws})`;
}

export function runFeatures(args: string[], values: { default?: boolean; json?: boolean }, who: () => string): number {
  const [sub, ...rest] = args;
  if (sub === "list" || !sub) {
    const ws = workspaceOf(rest);
    const r = resolveFeatures(ws);
    const files = addonFiles(ws);
    const modules = MODULES.map((m) => ({ id: m.id, name: m.name, description: m.description, core: !!m.core, on: !!m.core || r.on.includes(m.id), depends: m.depends, neededBy: m.core ? [] : dependentsOf(m.id, r.on), decisions: m.decisions, why: m.why, files: files.get(m.id) ?? 0 }));
    const all = !!r.stored?.all;
    if (values.json) console.log(JSON.stringify({ workspace: ws, source: r.source, all, on: r.on, modules }, null, 2));
    else {
      console.log(`Workspace ${ws}${r.source === "kb" ? ` (${workspaceFeaturesFile(ws)})` : ""}`);
      console.log(featuresText({ modules, source: r.source, all }));
    }
    return 0;
  }
  if (sub === "on" || sub === "off") {
    const [id, ...where] = rest;
    if (!id) {
      console.error(`usage:\n${featuresUsage}`);
      return 1;
    }
    const m = id === ALL ? { name: "Every add-on" } : moduleById(id);
    if (!m) throw new Error(`No feature "${id}". Run \`zhinu features list\``);
    const scope = values.default ? "user" : "kb";
    const ws = workspaceOf(where);
    const r = storeFeature(scope === "user" ? { scope } : { workspace: ws, scope }, id, sub === "on", who());
    const names = (ids: string[]) => ids.map((x) => moduleById(x)!.name).join(", ");
    const where2 = scope === "user" ? `your default (${userFeaturesFile()})` : `workspace ${ws}`;
    if (id === ALL) console.log(sub === "on" ? `Every add-on on in ${where2}, including ones added later${r.changed.length ? ` (turned on: ${names(r.changed)})` : ""}.` : `Every add-on off in ${where2}. Their data stays and comes back when they are on again.`);
    else if (!r.changed.length) console.log(`${m.name} is already ${sub} in ${where2}.`);
    else console.log(sub === "on" ? `On in ${where2}: ${names(r.changed)}.` : `Off in ${where2}: ${names(r.changed)}. Its data stays and comes back when it is on again.`);
    if (scope === "kb") console.log("A running Zhinü on this knowledge base picks it up with the next request.");
    return 0;
  }
  console.error(`usage:\n${featuresUsage}`);
  return 1;
}
