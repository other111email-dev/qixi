/**
 * How often each chat command was used on this machine (D0148): a local,
 * visible count, never sent anywhere. Ben wants to learn whether people use
 * the "/" commands without telemetry; the person can look at the counts
 * (`/usage`, the Features page) and share the file if they want.
 *
 * Stored in ~/.config/zhinu/command-usage.json (or $ZHINU_CONFIG_DIR):
 * `{ schemaVersion: 1, since, counts: { "/unit": 3, … } }`. Only names are
 * counted, never what followed the command.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { CommandUsage } from "@zhinu/core";

const SCHEMA_VERSION = 1;

export class CommandUsageStore {
  readonly file: string;
  private data: { schemaVersion: number; since: string; counts: Record<string, number> };

  constructor(configDir = process.env.ZHINU_CONFIG_DIR ?? join(homedir(), ".config", "zhinu"), now = () => new Date().toISOString()) {
    this.file = join(configDir, "command-usage.json");
    this.now = now;
    let d: Partial<typeof this.data> = {};
    try {
      d = JSON.parse(readFileSync(this.file, "utf8")) as typeof d;
    } catch {
      /* none yet */
    }
    const counts = Object.fromEntries(Object.entries(d.counts ?? {}).filter(([k, v]) => /^\/{1,2}[a-z-]*$/.test(k) && Number.isFinite(v) && v > 0));
    this.data = { schemaVersion: SCHEMA_VERSION, since: d.since ?? "", counts };
  }
  private now: () => string;

  /** Count one use of `name` ("/unit", "//" for the escape to the model). Anything else is ignored. */
  use(name: string): void {
    const n = name.trim().toLowerCase();
    if (!/^\/{1,2}[a-z-]{0,30}$/.test(n)) return;
    this.data.counts[n] = (this.data.counts[n] ?? 0) + 1;
    if (!this.data.since) this.data.since = this.now();
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      writeFileSync(this.file, `${JSON.stringify(this.data, null, 2)}\n`);
    } catch {
      /* a read-only config dir: the count stays in memory */
    }
  }

  get(): CommandUsage {
    return { counts: { ...this.data.counts }, path: this.file, ...(this.data.since ? { since: this.data.since } : {}) };
  }
}
