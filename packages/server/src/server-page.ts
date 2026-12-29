/** What the Server page shows (Q0082): facts of now, and what needs the owner first. No history, nothing people wrote. */
import { statfsSync } from "node:fs";
import { freemem, totalmem } from "node:os";
import { basename, resolve } from "node:path";
import { type AiState, aiFullText, type BackupsState, type JobInfo, type ServerLook, type ServerMethods, type ServerState, type ServerWork } from "@zhinu/core";
import { qixiRoot, releaseVersion } from "./about.ts";
import { folderBytes } from "./access/limits.ts";
import { severalKbs } from "./several.ts";

/** The knowledge base is measured again after this: a walk over all its files. A choice. */
const KB_EVERY_MS = 5 * 60_000;

export interface ServerPageHost {
  kb: string | undefined;
  /** The people who may connect, with when a device of theirs was last seen. */
  people(): { name: string; level: ServerState["people"][number]["level"]; lastSeen?: string }[];
  /** Has a page open now. */
  here(person: string): boolean;
  ai(): AiState;
  jobs(): JobInfo[];
  stopJob(id: string, by: string): void;
  live(): { id: string; by: string; what: string; since?: string }[];
  stopLive(id: string): Promise<void>;
  backups(): BackupsState | undefined;
  /** Space that has to stay free: below it nobody but an owner writes (limits.ts). undefined: no such rule here. */
  floor(): number | undefined;
  /** Niulang is there and turned off in this knowledge base. */
  niulangOff(): boolean;
  /** A removed person's own AI key couldn't be taken away (Q0119). */
  keysLeft(): boolean;
}

const gb = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(n < 1e10 ? 1 : 0)} GB` : `${Math.round(n / 1e6)} MB`);

export class ServerPage {
  private readonly h: ServerPageHost;
  private kbSize: { at: number; bytes: number } | undefined;
  private measuring: Promise<void> | undefined;

  constructor(h: ServerPageHost) {
    this.h = h;
  }

  private async measure(): Promise<number | undefined> {
    const { kb } = this.h;
    if (!kb) return undefined;
    if (!this.kbSize || Date.now() - this.kbSize.at > KB_EVERY_MS)
      this.measuring ??= folderBytes(kb).then((bytes) => void (this.kbSize = { at: Date.now(), bytes })).finally(() => (this.measuring = undefined));
    // Waited for once; later the last size is shown while it is measured again.
    if (!this.kbSize) await this.measuring;
    return this.kbSize?.bytes;
  }

  async state(): Promise<ServerState> {
    const kb = await this.measure(), backups = this.h.backups();
    let disk: ServerState["machine"]["disk"];
    try {
      const s = this.h.kb ? statfsSync(this.h.kb) : undefined;
      if (s) disk = { free: s.bavail * s.bsize, total: s.blocks * s.bsize };
    } catch {
      /* a system that doesn't say */
    }
    const work: ServerWork[] = [
      ...this.h.live().map((r): ServerWork => ({ id: r.id, kind: "live", who: r.by, what: r.what, ...(r.since ? { since: r.since } : {}) })),
      ...this.h.jobs().filter((j) => j.state === "running").map((j): ServerWork => ({ id: j.id, kind: "job", ...(j.by ? { who: j.by } : {}), what: j.label, since: j.startedAt })),
    ];
    return {
      look: this.look(disk, backups),
      people: this.h.people().map((p) => ({ ...p, here: this.h.here(p.name) })),
      work,
      machine: {
        ...(disk ? { disk } : {}), memory: { free: freemem(), total: totalmem() }, ...(kb !== undefined ? { kb } : {}),
        ...(backups ? { backup: backups.lastGood ? { lastGood: backups.lastGood } : {} } : {}),
        version: releaseVersion() ?? basename(resolve(qixiRoot())),
        midnight: new Date(new Date().setHours(24, 0, 0, 0)).toISOString(),
      },
    };
  }

  private look(disk: ServerState["machine"]["disk"], backups: BackupsState | undefined): ServerLook[] {
    const out: ServerLook[] = [], ai = this.h.ai();
    if (ai.broken) out.push({ kind: "ai", text: ai.broken });
    if (ai.off && ai.models.length) out.push({ kind: "off", text: "Your server's AI is off for everyone but you" });
    if (this.h.keysLeft()) out.push({ kind: "key", text: "The AI key of somebody who was removed is still on the server's disk: a file beside it can't be read. Qixi's log says which one, and Qixi tries again by itself." });
    for (const p of ai.people)
      for (const [id, use] of Object.entries(p.use)) {
        const m = ai.models.find((x) => x.id === id);
        if (!use.full || !m || ai.off || use.full.span === "everyone") continue;
        const ask = !!p.asks?.includes(id);
        out.push({ kind: "limit", person: p.name, model: id, raise: true, ...(ask ? { ask } : {}), text: `${aiFullText(use.full, m.name, p.name)}${ask ? ", and asks for more" : ""}.` });
      }
    if (!ai.off) for (const m of ai.models) if (m.everyone !== undefined && m.used >= m.everyone) out.push({ kind: "limit", model: m.id, text: `${m.name} is used up for this month, by everyone together.` });
    for (const k of ai.keys) if (!k.works && !k.unchecked) out.push({ kind: "key", text: `The key ${k.name} doesn't work${k.why ? `: ${k.why}` : ""}.` });
    for (const m of ai.models) if (m.problem) out.push({ kind: "model", model: m.id, text: `Server AI: ${m.name} doesn't answer: ${m.problem}.` });
    if (backups?.problem) out.push({ kind: "backup", text: backups.problem });
    else if (backups) {
      if (backups.last && !backups.last.ok) out.push({ kind: "backup", text: `The last backup failed${backups.last.why ? `: ${backups.last.why}` : ""}.` });
      if (backups.old) out.push({ kind: "backup", text: backups.lastGood ? "The last good backup is more than two days old." : "There is no good backup yet." });
    }
    const floor = this.h.floor();
    if (disk && floor !== undefined) {
      // With several knowledge bases a number here would say how much the others hold (Q0119).
      if (disk.free < floor) out.push({ kind: "disk", text: `The disk is nearly full (${gb(disk.free)} free): only server admins can write until there is room.` });
      else if (disk.free < 2 * floor) out.push({ kind: "disk", text: `The disk is filling up: ${gb(disk.free)} free. ${severalKbs() ? "When only the next backup still fits" : `Below ${gb(floor)}, one more backup's worth`}, only owners can write.` });
    }
    if (this.h.niulangOff()) out.push({ kind: "niulang", text: "Niulang (mechanics, and the breadboard view) is off in this knowledge base: people you invite don't see it. Turning it on brings Motion too, which the example Pendulum needs." });
    return out;
  }

  handlers(who: (c: unknown) => string): { [M in keyof ServerMethods]: (p: ServerMethods[M]["params"], c: unknown) => Promise<ServerMethods[M]["result"]> } {
    return {
      "server.state": () => this.state(),
      "server.stop": async ({ id }, c) => {
        const by = who(c);
        if (this.h.live().some((r) => r.id === id)) await this.h.stopLive(id);
        else if (this.h.jobs().some((j) => j.id === id && j.state === "running")) this.h.stopJob(id, by);
        else throw new Error("That has ended already");
        return this.state();
      },
    };
  }
}
