/**
 * Pre-built JavaScript for the programs Qixi runs (Q0053, batch 41 s1): the Qixi server, the `zhinu` CLI, the MCP
 * bridge and the desktop app's main, bundled with rolldown (already in the tree through Vite 8; MIT) into
 * `apps/qixi/dist/node/`, so Node neither strips types nor resolves ~1,000 files at every start.
 *
 *   node apps/qixi/src/build-node.ts [--root <tree>] [--release] [--if-stale] [--quiet]
 *
 * What is bundled: Qixi's own TypeScript (every file outside node_modules). What isn't: Node's built-ins, Electron,
 * and every package from node_modules. Those stay where they are and are imported by a path relative to the bundle
 * (rolldown resolves them as Node would from the importing file, under pnpm's strict layout), so a package's own
 * files, WebAssembly, native modules and `__dirname` lookups work as they do from source. That's also why the bundle
 * is built where it runs: in a checkout for the checkout, in the Qixi tree for the installed Qixi
 * (scripts/build-setup.sh, `--root`, after the tree's production install), never copied from one to the other.
 *
 * Each module's `import.meta.url` / `dirname` / `filename` still name its source file (rewritten relative to the
 * bundle), so the paths it builds from them (worker scripts such as route-worker.ts, the MCP bridge for the chat,
 * fixtures, Python's folder) point where they did. Those workers run from source, with the compile cache
 * (node-start.ts). `import.meta.resolve(x)` becomes a resolve from the source file too.
 *
 * Next to the bundle: `inputs.json`, every source file with its size and modification time. node-start.ts uses the
 * bundle only while every input is unchanged (a checkout someone edits falls back to source by itself, never runs
 * stale code); `--release` marks a bundle that is trusted as it is (the installed Qixi: nobody edits its tree).
 */
import { createRequire } from "node:module";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
// rolldown's types through Vite (rolldown itself isn't a direct dependency: it comes with Vite).
import type { Rolldown } from "vite";
import { buildConnect, CONNECT_FILE } from "./build-connect.ts";
import { builtIsCurrent } from "./node-start.ts";

/** The entries: name in dist/node → source file (relative to the tree). */
export const NODE_ENTRIES: Record<string, string> = {
  server: "apps/qixi/src/server-main.ts",
  cli: "packages/cli/src/cli.ts",
  mcp: "packages/mcp/src/bridge.ts",
  desktop: "apps/zhinu/desktop/app.mjs",
};

/** Where the bundle goes, relative to the tree. */
export const NODE_DIST = "apps/qixi/dist/node";

/** inputs.json: what node-start.ts checks before it uses the bundle. */
export interface NodeBuildInputs {
  formatVersion: 1;
  /** Trusted as it is (the installed Qixi), no input check at start. */
  release: boolean;
  /** Node's version the bundle was made with (informational). */
  node: string;
  builtAt: string;
  /** Source files (relative to the tree, `/`), each [size, mtimeMs]. */
  files: Record<string, [number, number]>;
  /**
   * The node_modules files the bundle imports by path (relative to the tree), e.g. `node_modules/.pnpm/ws@8.22.0/…`:
   * pnpm's folder names carry each package's version, so after an install that changed one the bundle's import would
   * fail. node-start.ts uses the bundle only while each is there (batch 41 review rs).
   */
  externals?: string[];
}

/** Files besides Qixi's sources whose change makes a bundle stale: the lockfile (a dependency added, moved or bumped). */
export const EXTRA_INPUTS = ["pnpm-lock.yaml"];

const posix = (p: string) => p.split(sep).join("/");

/** A JS string literal of a path relative from the bundle's folder to a source file (always ./ or ../). */
function relFromDist(outDir: string, file: string): string {
  let r = posix(relative(outDir, file));
  if (!r.startsWith(".")) r = `./${r}`;
  return JSON.stringify(r);
}

/** Rewrites import.meta.{url,dirname,filename,resolve} in one source module so they name the source file. */
export function rewriteImportMeta(code: string, file: string, outDir: string): string {
  // A `#!` line is only allowed first, and means nothing inside a bundle.
  if (code.startsWith("#!")) code = code.replace(/^#![^\n]*/, "");
  if (!code.includes("import.meta")) return code;
  const rel = relFromDist(outDir, file);
  const url = `new URL(${rel}, import.meta.url).href`;
  let out = code
    .replace(/import\.meta\.resolve\(/g, `__qixiResolveFrom(${url})(`)
    .replace(/import\.meta\.url\b/g, `(${url})`)
    .replace(/import\.meta\.dirname\b/g, `__qixiPath.dirname(__qixiUrl.fileURLToPath(${url}))`)
    .replace(/import\.meta\.filename\b/g, `__qixiUrl.fileURLToPath(${url})`);
  if (out.includes("__qixiPath.")) out = `import * as __qixiPath from "node:path";\n${out}`;
  if (out.includes("__qixiUrl.")) out = `import * as __qixiUrl from "node:url";\n${out}`;
  if (out.includes("__qixiResolveFrom(")) {
    out = `import { createRequire as __qixiCreateRequire } from "node:module";\nimport { pathToFileURL as __qixiToUrl } from "node:url";\n` +
      `const __qixiResolveFrom = (from) => (s) => __qixiToUrl(__qixiCreateRequire(from).resolve(s)).href;\n${out}`;
  }
  return out;
}

/** True for a module of Qixi's own (bundled), false for one from node_modules (left where it is). */
const own = (file: string) => !file.split(/[\\/]/).includes("node_modules");

/**
 * Qixi's own files that stay files (imported from the source, never copied into the bundle): ones an entry file and
 * its program both import, which must be one module (the desktop smoke run's steps and their state).
 */
const KEEP_AS_FILES = [/apps[\\/]zhinu[\\/]desktop[\\/]smoke-steps\.mjs$/];

export async function buildNode(opts: { root: string; release?: boolean; rolldownFrom?: string; quiet?: boolean }): Promise<{ outDir: string; files: number; bytes: number; ms: number }> {
  const t0 = performance.now();
  const root = resolve(opts.root);
  const outDir = join(root, NODE_DIST);
  const tmp = `${outDir}.tmp-${process.pid}`;
  // rolldown comes with Vite (a dependency of this package): resolved from here, or from another tree's copy.
  const req = createRequire(opts.rolldownFrom ?? import.meta.url);
  const vite = req.resolve("vite");
  const { rolldown } = (await import(pathToFileURL(createRequire(vite).resolve("rolldown")).href)) as { rolldown: (o: Rolldown.InputOptions) => Promise<Rolldown.RolldownBuild> };
  const inputs: NodeBuildInputs["files"] = {};
  const externals = new Set<string>();
  // The lockfile's time before the build: an install during the build leaves a newer one (stale, never wrongly current).
  for (const rel of EXTRA_INPUTS) {
    try {
      const st = statSync(join(root, rel));
      inputs[rel] = [st.size, Math.round(st.mtimeMs)];
    } catch {
      /* not there (a tree without one) */
    }
  }
  const input: Record<string, string> = {};
  for (const [name, file] of Object.entries(NODE_ENTRIES)) input[name] = join(root, file);
  const bundle = await rolldown({
    input,
    platform: "node",
    cwd: root,
    logLevel: opts.quiet ? "silent" : "warn",
    // Node's own and Electron's modules are always there.
    external: [/^node:/, /^electron$/],
    resolve: { conditionNames: ["import", "node", "default"], mainFields: ["module", "main"] },
    plugins: [
      {
        name: "qixi-node-externals",
        async resolveId(source, importer, extra) {
          if (!importer || source.startsWith("\0")) return null;
          const r = await this.resolve(source, importer, { ...extra, skipSelf: true });
          if (!r || r.external) return r;
          if (own(r.id) && !KEEP_AS_FILES.some((k) => k.test(r.id))) return r;
          // A package from node_modules (or a file kept as one): imported from where it is (its real path), relative
          // to the bundle.
          // (output.paths below makes the path relative to the bundle's folder.)
          if (!own(r.id)) externals.add(posix(relative(root, r.id.replace(/[?#].*$/, "")))); // `x.wasm?url`: the file
          return { id: r.id, external: "absolute" };
        },
      },
      {
        name: "qixi-node-import-meta",
        // Qixi's own files are read here, after their size and time are taken: a file saved during the build then has a
        // newer time than the one recorded, so the bundle counts as stale (before, the time was taken after rolldown had
        // read the file, and an edit in between was recorded as built; batch 41 review rs).
        load(id) {
          if (id.startsWith("\0") || !isAbsolute(id) || !own(id) || !/\.(m?[jt]s|tsx)$/.test(id)) return null;
          const st = statSync(id);
          inputs[posix(relative(root, id))] = [st.size, Math.round(st.mtimeMs)];
          return readFileSync(id, "utf8");
        },
        transform(code, id) {
          if (id.startsWith("\0") || !isAbsolute(id) || !own(id)) return null;
          if (!inputs[posix(relative(root, id))]) {
            const st = statSync(id);
            inputs[posix(relative(root, id))] = [st.size, Math.round(st.mtimeMs)];
          }
          return { code: rewriteImportMeta(code, id, outDir), map: null };
        },
      },
    ],
  });
  rmSync(tmp, { recursive: true, force: true });
  // Stable names (no content hash): the compile cache keys by path, so a rebuild replaces its entries instead of
  // adding new ones (the cache rule, node-start.ts).
  await bundle.write({ dir: tmp, format: "esm",
    // Kept paths (absolute while bundling) become relative to the bundle's folder, as plain `../…` specifiers.
    paths: (id) => (isAbsolute(id) ? JSON.parse(relFromDist(outDir, id)) : id),
    entryFileNames: "[name].mjs", chunkFileNames: "chunk-[name].mjs", sourcemap: false });
  await bundle.close();
  // Qixi Connect, which the server hands out (Q0330).
  for (const p of (await buildConnect(root, join(tmp, CONNECT_FILE), opts.rolldownFrom)).sources) {
    const st = statSync(p);
    inputs[posix(relative(root, p))] = [st.size, Math.round(st.mtimeMs)];
  }
  const meta: NodeBuildInputs = { formatVersion: 1, release: !!opts.release, node: process.version, builtAt: new Date().toISOString(), files: inputs, externals: [...externals].sort() };
  writeFileSync(join(tmp, "inputs.json"), JSON.stringify(meta));
  // The chunks' relative paths were computed for outDir: move the finished build there in one step.
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(dirname(outDir), { recursive: true });
  renameSync(tmp, outDir);
  let bytes = 0, files = 0;
  for (const f of readdirSync(outDir)) {
    files++;
    bytes += statSync(join(outDir, f)).size;
  }
  return { outDir, files, bytes, ms: Math.round(performance.now() - t0) };
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { root: { type: "string" }, release: { type: "boolean", default: false }, quiet: { type: "boolean", default: false }, "if-stale": { type: "boolean", default: false } } });
  const root = values.root ?? resolve(import.meta.dirname, "../../..");
  // --if-stale: nothing to do while the bundle is current (scripts that start Qixi run this first).
  if (values["if-stale"] && builtIsCurrent(join(root, NODE_DIST), root)) process.exit(0);
  const r = await buildNode({ root, release: values.release, quiet: values.quiet });
  console.log(`build-node: ${r.files} files, ${(r.bytes / 1e6).toFixed(1)} MB in ${r.outDir.startsWith(process.cwd()) ? posix(relative(process.cwd(), r.outDir)) || "." : r.outDir} (${r.ms} ms${values.release ? ", release" : ""})`);
}
