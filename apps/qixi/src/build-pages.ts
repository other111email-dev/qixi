/**
 * Both apps' built pages for a checkout (batch 41 d1, Q0051 amended): Zhinü's `apps/zhinu/web/dist` and Niulang's
 * `apps/niulang/dist` (base /niulang/), which `scripts/qixi-server.sh` serves by default (`QIXI_PAGES=built`).
 *
 *   node apps/qixi/src/build-pages.ts [--if-stale] [--check] [--quiet]
 *
 *   (no flag)    build both apps
 *   --if-stale   build only the apps whose pages are older than their source (what qixi-server.sh start/restart runs)
 *   --check      build nothing; exit 0 when both are current, 1 when one is stale, 2 when one has never been built
 *
 * **The rule (stale = "the source is newer than dist"):** an app's pages are stale when any of its inputs (a file or a
 * folder) was modified after its last build started. Its inputs: the app's own folder (`src/`, `public/`,
 * `index.html`, its Vite and TypeScript configs, `package.json`), every package under `packages/` (both apps import
 * them), and `pnpm-lock.yaml`. Skipped, because no page imports them: `node_modules`, `dist`, hidden folders, `test`,
 * `tests`, `docs`, `spike`, `dev` folders, `*.test.*` / `*.spec.*` files and Markdown. Folders count by their own
 * modification time, so a file added, deleted or renamed makes the pages stale too; except the top folders (the
 * app's own and `packages/`), whose time changes when the build creates `dist/` (a simplification: a file added or removed
 * directly in them isn't seen; a new package changes `pnpm-lock.yaml`). A `git checkout` or merge sets
 * the modification time of every file it changes, so switching branches is seen.
 *
 * The time of the last build is `dist/.qixi-pages.json` (written after a build that succeeded, with the time the
 * build started, so a file saved during the build counts as newer); a `dist/` built another way (`pnpm --filter …
 * build`) has no stamp and counts from its `index.html`. A failed build leaves no stamp (Vite empties `dist/` first),
 * so the next start builds again.
 *
 * Cost: the check stats every input (~2,000 files and folders; measured in the batch 41 d1 report). A build is
 * `pnpm --filter <app> build` (Vite), as scripts/build-setup.sh does for the installed Qixi.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

export type PagesApp = "zhinu" | "niulang";

export interface PagesAppInfo {
  /** The pnpm package whose `build` script builds it. */
  pkg: string;
  /** Its folder, relative to the checkout. */
  dir: string;
  /** Its build folder, relative to the checkout. */
  dist: string;
}

export const PAGES_APPS: Record<PagesApp, PagesAppInfo> = {
  zhinu: { pkg: "@zhinu/web", dir: "apps/zhinu/web", dist: "apps/zhinu/web/dist" },
  niulang: { pkg: "@niulang/app", dir: "apps/niulang", dist: "apps/niulang/dist" },
};

/** The stamp a successful build leaves in dist/. */
export const PAGES_STAMP = ".qixi-pages.json";

export interface PagesStamp {
  formatVersion: 1;
  /** When the build started (ms since the epoch): inputs modified after this make the pages stale. */
  builtAt: number;
}

/** Folders never walked: no page imports from them. */
const SKIP_DIRS = new Set(["node_modules", "dist", "test", "tests", "docs", "spike", "dev", "dev-dist", "test-results", "coverage"]);
/** Files never counted. */
const SKIP_FILE = /\.(test|spec)\.[cm]?[jt]sx?$|\.md$/i;

/** The inputs of one app: folders and files to walk, relative to the checkout. */
export function pagesInputs(app: PagesApp): string[] {
  return [PAGES_APPS[app].dir, "packages", "pnpm-lock.yaml"];
}

/** When an app's pages were last built (ms), or undefined when they never were (no index.html). */
export function pagesBuiltAt(root: string, app: PagesApp): number | undefined {
  const dist = join(root, PAGES_APPS[app].dist);
  if (!existsSync(join(dist, "index.html"))) return undefined;
  try {
    const s = JSON.parse(readFileSync(join(dist, PAGES_STAMP), "utf8")) as Partial<PagesStamp>;
    if (s.formatVersion === 1 && typeof s.builtAt === "number") return s.builtAt;
  } catch {
    // No stamp (built another way): its index.html's time.
  }
  return statSync(join(dist, "index.html")).mtimeMs;
}

export interface StaleResult {
  /** "current", "stale" (an input is newer) or "missing" (never built). */
  state: "current" | "stale" | "missing";
  /** The first input found newer than the build (relative to the checkout), when stale. */
  newer?: string;
  /** How many files and folders were looked at. */
  looked: number;
}

/**
 * Whether an app's pages are older than its source (the rule above). Stops at the first newer input, so a stale
 * check is usually cheaper than a current one (which looks at every input).
 */
export function pagesStale(root: string, app: PagesApp): StaleResult {
  root = resolve(root);
  const builtAt = pagesBuiltAt(root, app);
  if (builtAt === undefined) return { state: "missing", looked: 0 };
  let looked = 0;
  const walk = (rel: string, top = false): string | undefined => {
    let st;
    try {
      st = statSync(join(root, rel));
    } catch {
      return undefined;
    }
    looked++;
    // A top folder (the app's own, packages/) counts by what is in it only: the build creating dist/ in it would
    // otherwise make the pages stale at once.
    if (!(top && st.isDirectory()) && st.mtimeMs > builtAt) return rel;
    if (!st.isDirectory()) return undefined;
    for (const e of readdirSync(join(root, rel), { withFileTypes: true })) {
      if (e.name.startsWith(".")) continue;
      if (e.isDirectory() ? SKIP_DIRS.has(e.name) : SKIP_FILE.test(e.name)) continue;
      if (!e.isDirectory() && !e.isFile()) continue;
      const hit = walk(`${rel}/${e.name}`);
      if (hit) return hit;
    }
    return undefined;
  };
  for (const input of pagesInputs(app)) {
    const hit = walk(input, true);
    if (hit) return { state: "stale", newer: hit, looked };
  }
  return { state: "current", looked };
}

/** Builds one app's pages with its package's `build` script and stamps them. Returns false when the build failed. */
export function buildPagesApp(root: string, app: PagesApp, opts: { quiet?: boolean; build?: (root: string, info: PagesAppInfo) => boolean } = {}): boolean {
  const info = PAGES_APPS[app];
  const startedAt = Date.now();
  const build =
    opts.build ??
    ((r: string, i: PagesAppInfo) => spawnSync("pnpm", ["--filter", i.pkg, "build"], { cwd: r, stdio: opts.quiet ? "ignore" : "inherit" }).status === 0);
  if (!build(root, info)) return false;
  const dist = join(root, info.dist);
  if (!existsSync(join(dist, "index.html"))) return false;
  const stamp: PagesStamp = { formatVersion: 1, builtAt: startedAt };
  writeFileSync(join(dist, PAGES_STAMP), `${JSON.stringify(stamp)}\n`);
  return true;
}

async function main() {
  const { values } = parseArgs({ options: { "if-stale": { type: "boolean" }, check: { type: "boolean" }, quiet: { type: "boolean" }, root: { type: "string" } } });
  const root = resolve(values.root ?? join(import.meta.dirname, "../../.."));
  const say = (s: string) => {
    if (!values.quiet) console.log(s);
  };
  let worst = 0;
  for (const app of Object.keys(PAGES_APPS) as PagesApp[]) {
    const t0 = performance.now();
    const s = pagesStale(root, app);
    const ms = Math.round(performance.now() - t0);
    const why = s.state === "missing" ? "never built" : s.state === "stale" ? `${s.newer} is newer` : "current";
    if (values.check) {
      say(`${app}: ${why} (looked at ${s.looked} in ${ms} ms)`);
      worst = Math.max(worst, s.state === "missing" ? 2 : s.state === "stale" ? 1 : 0);
      continue;
    }
    if (values["if-stale"] && s.state === "current") {
      say(`${app}: pages current (looked at ${s.looked} in ${ms} ms)`);
      continue;
    }
    say(`${app}: building the pages (${values["if-stale"] ? why : "asked"})…`);
    const b0 = performance.now();
    if (!buildPagesApp(root, app, { quiet: !!values.quiet })) {
      console.error(`${app}: the page build failed`);
      process.exit(3);
    }
    say(`${app}: built in ${((performance.now() - b0) / 1000).toFixed(1)} s`);
  }
  process.exit(worst);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) await main();
