/**
 * Unit context in the session server (D0070): runs the adapters for a scan,
 * merges what they found with the barcode and the person's local profile,
 * chooses a design revision per board, and keeps one current unit per
 * person (one bench, one unit). Corrections from the unit panel are kept as
 * patches with origin "human", so re-running the adapters (a new test log)
 * doesn't undo them.
 *
 * Config: unit-context.json in the config folder ($ZHINU_CONFIG_DIR or
 * ~/.config/zhinu). With none, the barcode alone fills the context.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  type Actor, type ContextPatch, originOf, contextPrompt, type DesignCandidate, matchDesigns, mergeContext, parseScan, type PersonInfo,
  type Symbology, type UnitContext, UnitContextConfig, type UnitCorrection,
} from "@zhinu/core";
import type { DesignSource } from "../designs.ts";
import { lookupLocalFile } from "./local-file.ts";
import { lookupMes, mesEnabled } from "./mes-http.ts";
import { lookupTestLogs, watchTestLogs } from "./test-logs.ts";

interface Current {
  scanned: UnitContext["scanned"];
  id: string;
  /** Barcode + adapters, in priority order. */
  found: ContextPatch[];
  /** Adapter failures, shown as warnings. */
  failures: string[];
  corrections: ContextPatch[];
  context: UnitContext;
}

/** The revision in a .kicad_sch title block, if it has one. */
function titleRevision(file: string): string | undefined {
  try {
    const head = readFileSync(file, "utf8").slice(0, 20_000);
    return /\(title_block[\s\S]*?\(rev\s+"([^"]+)"\)/.exec(head)?.[1];
  } catch {
    return undefined;
  }
}

export class UnitContextHost {
  private file: string;
  private cfg: UnitContextConfig;
  private current = new Map<string, Current>();
  private designs: () => DesignSource[];
  private stopWatch?: () => void;
  /** Called when a person's unit context changes (scan, correction, new test log, clear). */
  onChange: (person: string, ctx: UnitContext | null) => void = () => undefined;

  constructor(designs: () => DesignSource[], configDir = process.env.ZHINU_CONFIG_DIR ?? join(homedir(), ".config", "zhinu")) {
    this.designs = designs;
    this.file = join(configDir, "unit-context.json");
    let saved: unknown = {};
    try {
      if (existsSync(this.file)) saved = JSON.parse(readFileSync(this.file, "utf8"));
    } catch {
      saved = {};
    }
    const parsed = UnitContextConfig.safeParse(saved);
    this.cfg = parsed.success ? parsed.data : UnitContextConfig.parse({});
    this.rewatch();
  }

  config(): UnitContextConfig {
    return this.cfg;
  }

  configure(config: unknown): UnitContextConfig {
    this.cfg = UnitContextConfig.parse(config);
    mkdirSync(join(this.file, ".."), { recursive: true });
    writeFileSync(this.file, `${JSON.stringify(this.cfg, null, 2)}\n`);
    this.rewatch();
    return this.cfg;
  }

  setProfile(person: string, profile: Partial<UnitContextConfig["people"][string]>): PersonInfo {
    const people = { ...this.cfg.people, [person]: { preferences: {}, ...this.cfg.people[person], ...profile } };
    this.configure({ ...this.cfg, people });
    for (const [p, cur] of this.current) if (p === person) this.rebuild(p, cur);
    return this.person(person);
  }

  /** Their account is deleted (Q0400): what they said of themselves, and the unit they had scanned. */
  forget(who: (person: string) => boolean): void {
    for (const p of [...this.current.keys()]) if (who(p)) this.current.delete(p);
    if (Object.keys(this.cfg.people).some(who)) this.configure({ ...this.cfg, people: Object.fromEntries(Object.entries(this.cfg.people).filter(([p]) => !who(p))) });
  }

  person(id: string): PersonInfo {
    const p = this.cfg.people[id];
    return { id, preferences: {}, ...p, source: { adapter: "profile", ref: this.file, origin: "human", by: id, at: new Date().toISOString() } };
  }

  private rewatch() {
    this.stopWatch?.();
    this.stopWatch = this.cfg.testLogs ? watchTestLogs(this.cfg.testLogs.dir, () => void this.refreshLogs()) : undefined;
  }

  /** A new test log: re-read logs for every unit on a bench. */
  private refreshLogs() {
    for (const [person, cur] of this.current) {
      const logs = this.logsFor(cur);
      cur.found = [...cur.found.filter((p) => p.source.adapter !== "test-logs"), ...(logs ? [logs] : [])];
      this.rebuild(person, cur);
    }
  }

  private logsFor(cur: Pick<Current, "id" | "found">): ContextPatch | null {
    if (!this.cfg.testLogs) return null;
    const serials = new Set([cur.id]);
    for (const p of cur.found) {
      if (p.unit?.serial) serials.add(p.unit.serial);
      for (const b of p.boards ?? []) serials.add(b.serial);
    }
    return lookupTestLogs(this.cfg.testLogs, [...serials]);
  }

  /** Every design here as a candidate for a board, with the catalog's names and revisions. */
  candidates(): DesignCandidate[] {
    const out: DesignCandidate[] = [];
    const all = this.designs();
    for (const d of all) {
      const base = d.root.replace(/\.kicad_sch$/, "").split("/").pop()!;
      const entries = this.cfg.catalog.filter((c) => c.design === d.id);
      const own = { designId: d.id, label: d.label, boards: [base, d.id.split("/").pop()!] };
      if (!entries.length) {
        const revision = titleRevision(join(d.dir, d.root));
        out.push({ ...own, ...(revision ? { revision } : {}) });
      }
      for (const c of entries) {
        const revision = c.revision ?? titleRevision(join(d.dir, d.root));
        out.push({ ...own, boards: [...own.boards, c.board], ...(revision ? { revision } : {}), ...(c.variant ? { variant: c.variant } : {}) });
      }
    }
    return out;
  }

  async scan(person: string, raw: string, opts: { symbology?: Symbology; via?: "wedge" | "camera" | "typed" } = {}): Promise<UnitContext> {
    const at = new Date().toISOString();
    if (!raw.trim()) throw new Error("Empty scan");
    if (raw.length > 4000) throw new Error("That scan is too long for a traveler barcode");
    const payload = parseScan(raw, at);
    const found: ContextPatch[] = payload.patch ? [payload.patch] : [];
    const failures: string[] = [];
    if (this.cfg.localFile) {
      try {
        const p = lookupLocalFile(this.cfg.localFile.path, payload.id);
        if (p) found.push(p);
        else if (!payload.structured) failures.push(`${payload.id} isn't in ${this.cfg.localFile.path}`);
      } catch (e) {
        failures.push(`local file ${this.cfg.localFile.path}: ${(e as Error).message}`);
      }
    }
    if (mesEnabled(this.cfg.mes)) {
      try {
        const p = await lookupMes(this.cfg.mes, payload.id);
        if (p) found.push(p);
      } catch (e) {
        failures.push(`MES: ${(e as Error).message}`);
      }
    }
    const cur: Current = { scanned: { raw, at, ...(opts.symbology ? { symbology: opts.symbology } : {}), ...(opts.via ? { via: opts.via } : {}) }, id: payload.id, found, failures, corrections: [], context: undefined as never };
    try {
      const logs = this.logsFor(cur);
      if (logs) found.push(logs);
    } catch (e) {
      failures.push(`test logs: ${(e as Error).message}`);
    }
    this.current.set(person, cur);
    return this.rebuild(person, cur);
  }

  private rebuild(person: string, cur: Current): UnitContext {
    const merged = mergeContext(cur.scanned, cur.id, [...cur.corrections, ...cur.found], this.person(person));
    merged.warnings.push(...cur.failures);
    cur.context = matchDesigns(merged, this.candidates());
    this.onChange(person, cur.context);
    return cur.context;
  }

  get(person: string): UnitContext | undefined {
    return this.current.get(person)?.context;
  }

  /** A person corrects or adds fields; corrections win over every adapter. */
  correct(person: string, patch: UnitCorrection, actor: Actor): UnitContext {
    const cur = this.current.get(person);
    if (!cur) throw new Error("No unit scanned yet");
    const by = actor.kind === "human" ? actor.id : `${actor.model} for ${person}`;
    cur.corrections.push({ ...patch, source: { adapter: "manual", origin: originOf(actor), by, at: new Date().toISOString() } });
    return this.rebuild(person, cur);
  }

  clear(person: string): void {
    if (this.current.delete(person)) this.onChange(person, null);
  }

  /** What the person's chat agent is told about the unit (D0025 system context). */
  prompt(person: string): string | undefined {
    const ctx = this.get(person);
    return ctx ? contextPrompt(ctx) : undefined;
  }

  close() {
    this.stopWatch?.();
  }
}
