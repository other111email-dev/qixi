/**
 * How many Playwright workers (each with its own Zhinü server, playwright.config.ts) an e2e run gets (batch 35 O).
 *
 * The config has to know before the workers start, because the web servers (one per worker) are the config's: so it
 * reads the same command line Playwright will. In order: `--workers N` / `--workers=N` / `-j N` / `-jN`; else
 * ZHINU_E2E_WORKERS; else 1 when the command picks specs (a file or pattern argument, or --grep / -g), since one spec
 * run beside other work shouldn't start two servers; else 2, the whole run. A percentage (`--workers 50%`) isn't
 * a number of servers, so it counts as not given.
 */

/** Worker i's app port (its preview is the next one); the shared mock stays at base + 7. */
export const workerPort = (base: number, i: number) => base + 2 * i;
/** base, +2, +4 (and +1, +3, +5) stay clear of the mock at base + 7. */
export const MAX_WORKERS = 3;
/** A whole run. */
export const DEFAULT_WORKERS = 2;

// Playwright test options that take a value (the value isn't a spec filter).
const VALUED = new Set([
  "-c", "--config", "-g", "--grep", "--grep-invert", "--project", "--reporter", "--shard", "--timeout", "--retries", "--repeat-each",
  "--max-failures", "--output", "--trace", "--global-timeout", "--update-snapshots", "-u", "--tsconfig", "--test-list", "--test-list-invert",
]);

function count(v: string | undefined): number | undefined {
  if (v === undefined || !/^\d+$/.test(v)) return undefined;
  const n = Number(v);
  return n >= 1 ? n : undefined;
}

/** What the command line (after node and the CLI script: `test`, options, filters) says: a worker count, and whether it picks specs. */
function read(args: readonly string[]): { flag: number | undefined; filtered: boolean } {
  let flag: number | undefined;
  let filtered = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (i === 0 && a === "test") continue;
    const eq = /^(--workers|-j)=(.*)$/.exec(a) ?? /^(-j)(\d+)$/.exec(a);
    if (eq) {
      flag = count(eq[2]);
      continue;
    }
    if (a === "--workers" || a === "-j") {
      flag = count(args[++i]);
      continue;
    }
    if (a === "-g" || a === "--grep" || a.startsWith("--grep=")) filtered = true;
    if (VALUED.has(a)) {
      i++;
      continue;
    }
    if (!a.startsWith("-")) filtered = true;
  }
  return { flag, filtered };
}

export function e2eWorkers(args: readonly string[], env: string | undefined): number {
  const { flag, filtered } = read(args);
  return flag ?? count(env) ?? (filtered ? 1 : DEFAULT_WORKERS);
}

/**
 * Whether the command line names specs (a file or pattern, or --grep): then the core-only run leaves its list aside
 * (core-specs.ts). The speed pass of `pnpm e2e` (`--grep @perf`) names none: it keeps to the list too.
 */
export const picksSpecs = (args: readonly string[]): boolean => read(args).filtered && !args.includes("@perf");
