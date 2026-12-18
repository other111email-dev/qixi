/**
 * What Setup knows, for the window and the MCP alike (Qixi Q0049; the installer plan, point 4): `status` (what's
 * installed and what Setup carries), `options` (install folder, extras, AI apps), `recommend` (the person's AI
 * pre-selects choices; the window marks them "suggested by your AI") and `repo` (the links).
 *
 * The MCP runs in its own process (the AI app starts it), so a recommendation reaches the window through a small file
 * in Setup's state folder (`recommend.json`), which the window reads when it opens and whenever it changes. A
 * recommendation only pre-selects: every install, upgrade, downgrade, uninstall and config change is still the
 * person's click (Ben, 2026-12-16: "user still needs be one to click install for now").
 */
import { existsSync } from "node:fs";
import { type AiAppId, AI_APPS, connectState, type McpEntry } from "./connect.ts";
import { type ExtraId, extrasState } from "./extras.ts";
import { readJson, type Runner, writeAtomic } from "./files.ts";
import { detect, findKb, type Payload } from "./install.ts";
import { pathFor, PLATFORM_NAMES, qixiConfigDir, setupStateDir, type SetupEnv } from "./platform.ts";

export interface SetupContext {
  e: SetupEnv;
  run: Runner;
  setupVersion: string;
  /** The payload Setup carries (its resources, or $QIXI_SETUP_PAYLOAD), or why there is none. */
  carried?: Payload | { error: string };
  /** How an AI app starts this Setup's MCP face. */
  setupEntry: McpEntry;
  links: { repo: string | null; releases: string | null };
}

export function status(ctx: SetupContext) {
  const d = detect(ctx.e);
  const carried = ctx.carried && !("error" in ctx.carried) ? ctx.carried.manifest : undefined;
  const kb = findKb(ctx.e);
  return {
    system: `${PLATFORM_NAMES[ctx.e.platform]} ${ctx.e.arch}`,
    setup: { version: ctx.setupVersion },
    installed: d.record
      ? { version: d.record.version, where: d.record.appDir, kbSchemaVersion: d.record.kbSchemaVersion ?? null, installedAt: d.record.installedAt, updatedAt: d.record.updatedAt }
      : d.unknownApp ? { version: "unknown (no install.json)", where: d.unknownApp } : null,
    carried: carried ? { version: carried.version, kbSchemaVersion: carried.kbSchemaVersion ?? null, platform: carried.platform, arch: carried.arch } : null,
    ...(ctx.carried && "error" in ctx.carried ? { carriedProblem: ctx.carried.error } : {}),
    knowledgeBase: kb.dir ? { where: kb.dir, exists: existsSync(kb.dir), kbSchemaVersion: kb.kbSchemaVersion ?? null } : { where: pathFor(ctx.e).join(ctx.e.home, "Documents", "Qixi"), exists: false, note: "Qixi asks on first start; this is its suggestion" },
  };
}

export async function options(ctx: SetupContext) {
  const d = detect(ctx.e);
  const qixiEntry = d.record?.mcp;
  return {
    installFolder: d.paths.appDir,
    settingsFolder: qixiConfigDir(ctx.e),
    extras: (await extrasState(ctx.e, ctx.run)).map((x) => ({ id: x.id, name: x.name, what: x.what, installed: x.found ?? null, howShown: x.steps.map((s) => s.shown), ...(x.link ? { link: x.link } : {}), ...(x.blocked ? { blocked: x.blocked } : {}) })),
    aiApps: AI_APPS.map((a) => ({ id: a.id, name: a.name, config: a.file(ctx.e), state: connectState(ctx.e, a, ctx.setupEntry, qixiEntry) })),
    recommendation: readRecommend(ctx.e) ?? null,
  };
}

export interface Recommendation {
  install?: boolean;
  extras?: ExtraId[];
  connect?: AiAppId[];
  note?: string;
  by?: string;
  at: string;
}

export const recommendFile = (e: SetupEnv) => pathFor(e).join(setupStateDir(e), "recommend.json");

export function readRecommend(e: SetupEnv): Recommendation | undefined {
  return readJson<Recommendation>(recommendFile(e));
}

const EXTRA_IDS: ExtraId[] = ["python", "numpy-scipy"];

/** Keep the AI's suggestion for the window. Unknown ids are dropped (and said); nothing is installed. */
export function recommend(e: SetupEnv, input: { install?: boolean; extras?: string[]; connect?: string[]; note?: string }, by?: string, now = new Date()): { saved: Recommendation; ignored: string[] } {
  const ignored: string[] = [];
  const extras = (input.extras ?? []).filter((x) => (EXTRA_IDS.includes(x as ExtraId) ? true : (ignored.push(x), false))) as ExtraId[];
  const connect = (input.connect ?? []).filter((x) => (AI_APPS.some((a) => a.id === x) ? true : (ignored.push(x), false))) as AiAppId[];
  const saved: Recommendation = {
    ...(input.install !== undefined ? { install: input.install } : {}),
    ...(extras.length ? { extras } : {}),
    ...(connect.length ? { connect } : {}),
    ...(input.note ? { note: input.note.slice(0, 600) } : {}),
    ...(by ? { by: by.slice(0, 80) } : {}),
    at: now.toISOString(),
  };
  writeAtomic(recommendFile(e), `${JSON.stringify(saved, null, 2)}\n`);
  return { saved, ignored };
}

export function repo(ctx: SetupContext) {
  return {
    repo: ctx.links.repo,
    releases: ctx.links.releases,
    ...(ctx.links.repo ? {} : { note: "This Setup was built before Qixi's repository was published, so it carries no link yet. Ask the person who sent you Setup for it." }),
  };
}
