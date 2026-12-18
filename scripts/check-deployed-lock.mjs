// check-deployed-lock.mjs: every package a `pnpm deploy` put into <dir>/node_modules/.pnpm must be a name@version the
// workspace's pnpm-lock.yaml names (batch 40 rf). build-setup.sh runs it after deploying Setup: when the offline deploy
// falls back to an online one (a fresh CI runner), pnpm's legacy deploy resolves again, and nothing else would notice a
// version the lockfile doesn't hold. Both layouts: pnpm's own (`.pnpm`) and hoisted (flat). Workspace packages
// (`file+…`, `link+…`, or private ones copied flat) are skipped: they come from the tree.
//
//   node scripts/check-deployed-lock.mjs <deployed dir> <pnpm-lock.yaml>
//
// Exit 0: all in the lockfile; 1: some aren't (listed); 2: usage or unreadable input.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

/** `@scope+name@1.2.3_peer@4…` → { name: "@scope/name", version: "1.2.3" }; undefined for workspace packages. */
export function packageOf(dir) {
  const m = /^(@[^@+]+\+[^@]+|[^@]+)@([^_]+)/.exec(dir);
  if (!m) return undefined;
  const name = m[1].replace("+", "/");
  const version = m[2];
  if (/^(file|link|workspace)\+/.test(version)) return undefined;
  return { name, version };
}

/** The `name@version` keys of the lockfile's `packages:` section (pnpm lockfile 9: `  name@version:` or quoted). */
export function lockedPackages(text) {
  const out = new Set();
  let inPackages = false;
  for (const line of text.split("\n")) {
    if (/^\S/.test(line)) inPackages = line.trim() === "packages:";
    else if (inPackages) {
      const m = /^ {2}'?([^\s'][^']*?)'?:\s*$/.exec(line);
      if (m) out.add(m[1]);
    }
  }
  return out;
}

/** name@version of every installed package: from `.pnpm` (pnpm's own layout) or, hoisted (flat), each package folder. */
export function installedPackages(dir) {
  const nm = join(dir, "node_modules");
  const pnpmDir = join(nm, ".pnpm");
  // Both, always: a hoisted tree may still hold a `.pnpm` folder (pnpm's bookkeeping), and pnpm's own layout has the
  // package folders inside `.pnpm` (its links at the top are skipped by the walk).
  const out = existsSync(pnpmDir)
    ? readdirSync(pnpmDir)
      .filter((d) => d !== "node_modules" && !d.startsWith(".") && !d.endsWith(".yaml") && !d.endsWith(".json"))
      .map(packageOf).filter(Boolean).map((p) => `${p.name}@${p.version}`)
    : [];
  const walk = (modules) => {
    if (!existsSync(modules)) return;
    for (const e of readdirSync(modules, { withFileTypes: true })) {
      if (e.name.startsWith(".") || !e.isDirectory()) continue;
      const dirs = e.name.startsWith("@") ? readdirSync(join(modules, e.name), { withFileTypes: true }).filter((s) => s.isDirectory()).map((s) => join(modules, e.name, s.name)) : [join(modules, e.name)];
      for (const d of dirs) {
        const pj = join(d, "package.json");
        if (existsSync(pj)) {
          const m = JSON.parse(readFileSync(pj, "utf8"));
          // A workspace package (private, copied from the tree) isn't in the lockfile's packages.
          if (!m.private && m.name && m.version) out.push(`${m.name}@${m.version}`);
        }
        walk(join(d, "node_modules"));
      }
    }
  };
  walk(nm);
  return out;
}

export function notInLock(dir, lockText) {
  const locked = lockedPackages(lockText);
  return [...new Set(installedPackages(dir))].filter((p) => !locked.has(p));
}

// Run as a script (Windows' Git Bash too: compared as file URLs, not as text).
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [dir, lock] = process.argv.slice(2);
  if (!dir || !lock || !existsSync(join(dir, "node_modules")) || !existsSync(lock)) {
    console.error("check-deployed-lock: usage: node scripts/check-deployed-lock.mjs <deployed dir> <pnpm-lock.yaml> (the dir needs node_modules)");
    process.exit(2);
  }
  const missing = notInLock(dir, readFileSync(lock, "utf8"));
  if (missing.length) {
    console.error(`check-deployed-lock: not in ${lock}: ${missing.join(", ")}`);
    process.exit(1);
  }
}
