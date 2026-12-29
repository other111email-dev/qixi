/**
 * The assemblies the servos of a cell turn (`arms.*`, Q0066): `views/code/servo-arms.json`, who may change it, and what a
 * live run needs of it. The assemblies themselves are an add-on's (host-addon.ts `ArmsAddon`): Zhinü never names it.
 */
import { rmSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  type Actor, ARMS_FILE, ARMS_SCHEMA_VERSION, armsFile, type ArmsJob, type CodeMethods, type CommandCall, missingFigures, motorsOf, type Project, type QuickNetlist, SERVO_PARAMS, SERVO_SOURCE, type ServoArm, type ServoArmView, type ServoData, type ServoFigure, servoNotes, servosOf, withFigures, WITHOUT_ARM,
} from "@zhinu/core";
import { z } from "zod";
import type { ArmsAddon } from "../host-addon.ts";
import { codeDir, notLinked, programNames, readPlain, writeFileWhole } from "./programs.ts";

const id = z.string().min(1).max(200), num = z.number().finite();
const Arm = z.object({ servo: id, ref: z.string().max(80), assembly: id, joint: id, motor: z.literal(true).optional(), zero: num, way: z.union([z.literal(1), z.literal(-1)]), by: z.custom<Actor>((x) => typeof x === "object" && x !== null), at: z.string().max(40) });
const File = z.object({ schemaVersion: z.union([z.literal(1), z.literal(ARMS_SCHEMA_VERSION)]), arms: z.array(Arm).max(20) });
const MAX = 64 * 1024;

export interface ArmsHostEnv {
  project(): Project;
  /** The open cell's schematic folder; `make` creates it. */
  dir(): string | undefined;
  make(): string;
  addon(): ArmsAddon | undefined;
  /** The knowledge base's cells. */
  cells(): { id: string; title: string; dir: string }[];
  /** As any change of this caller to the schematic: undoable, and a proposal where their person wants that. */
  dispatch(actor: Actor, commands: CommandCall[], why: string): void;
  simChanged(): void;
  filesChanged(): void;
}
type M = "arms.get" | "arms.set" | "arms.of";
type Handlers = { [K in M]: (p: CodeMethods[K]["params"], client: { actor: Actor }) => Promise<CodeMethods[K]["result"]> };

const OFF = "Niulang's Motion is off in this knowledge base, and it is what moves an assembly: turn it on in Features";
const ask = (f: ServoFigure[]) => f.map((x) => `${x.words}, as ${x.key}=${x.form}`).join("; ");

export function readArms(designDir: string): ServoArm[] {
  const code = codeDir(designDir), text = readPlain(dirname(dirname(code)), ["views", "code"], ARMS_FILE, MAX);
  if (text === undefined) return [];
  let raw: { schemaVersion?: unknown };
  try { raw = JSON.parse(text) as typeof raw; } catch { throw new Error(`${ARMS_FILE} can't be read: it isn't valid JSON`); }
  if (raw?.schemaVersion !== 1 && raw?.schemaVersion !== ARMS_SCHEMA_VERSION) throw new Error(`${ARMS_FILE} is of a version this Qixi doesn't know (${String(raw?.schemaVersion)})`);
  const f = File.safeParse(raw);
  if (!f.success) throw new Error(`${ARMS_FILE} can't be read: ${f.error.issues[0]?.path.join(".")}: ${f.error.issues[0]?.message}`);
  return f.data.arms.map(({ motor, ...a }) => ({ ...a, ...(motor ? { motor } : {}) }));
}

interface Turner { ref: string; symbol: string; data: ServoData; wrong: string[]; motor?: true; why?: string }
/** What can turn a joint: the servos, and the DC motors, whose numbers are fields of their own. */
const turnersOf = (project: Project): Turner[] => [...servosOf(project), ...motorsOf(project).map((m) => ({ ...m, data: {}, wrong: [], motor: true as const }))];

export function armsHost(env: ArmsHostEnv) {
  const arms = () => { const d = env.dir(); return d ? readArms(d) : []; };

  async function views(): Promise<ServoArmView[]> {
    const all = arms(), out: ServoArmView[] = [], seen = new Set<string>();
    for (const s of turnersOf(env.project())) {
      if (seen.has(s.symbol)) continue;
      seen.add(s.symbol);
      const arm = all.find((a) => a.servo === s.symbol), missing = s.motor ? [] : missingFigures(s.data), base = { ref: s.ref, servo: s.symbol, data: s.data, missing, ...(s.motor ? { motor: true as const } : {}), ...(arm ? { arm } : {}) };
      if (!arm) { out.push({ ...base, text: `${s.ref} turns no assembly.` }); continue; }
      const addon = env.addon();
      const j = addon && (await addon.joints(arm.assembly).catch(() => undefined)), joint = j?.joints.find((x) => x.id === arm.joint);
      const way = arm.way > 0 ? "the joint's plus way" : "against the joint's plus way";
      const needed = missing.filter((f) => f.needed), later = missing.filter((f) => !f.needed);
      const text = !addon ? `${s.ref} turns ${arm.assembly}. ${OFF}.`
        : !j ? `${s.ref} turns ${arm.assembly}, which isn't in this knowledge base any more: choose another.`
        : !joint ? `${s.ref} turns ${j.title}, whose joint "${arm.joint}" isn't there any more. It has: ${j.joints.map((x) => x.label).join(", ") || "none"}.`
        : s.motor ? `${s.ref} turns ${j.title} (${joint.label}): forward is ${way}.${s.why ? ` It doesn't turn yet: ${s.why}.` : ""}`
        : `${s.ref} turns ${j.title} (${joint.label}): at the servo's ${arm.zero}° it stands as designed, and a rising angle turns it ${way}.${needed.length ? ` It can't run yet, since its figures lack ${ask(needed)}.` : ""}${later.length ? ` What it draws under load isn't known without ${ask(later)}.` : ""}`;
      out.push({ ...base, ...(j ? { title: j.title } : {}), text, ...(joint && !needed.length ? {} : { broken: true as const }) });
    }
    return out;
  }

  const handlers: Handlers = {
    "arms.get": async () => ({ servos: await views() }),
    "arms.of": async ({ assembly }) => ({
      cells: env.cells().flatMap((c) => {
        let of: ServoArm[] = [];
        try { of = readArms(c.dir).filter((a) => a.assembly === assembly); } catch { /* said when that cell is opened */ }
        return of.length || programNames(codeDir(c.dir)).length ? [{ cell: c.id, title: c.title, arms: of }] : [];
      }),
    }),
    "arms.set": async (p, { actor }) => {
      const s = turnersOf(env.project()).find((x) => x.ref === p.ref);
      if (!s) throw new Error(`${p.ref} isn't a servo or a DC motor of the open schematic (it has: ${turnersOf(env.project()).map((x) => x.ref).join(", ") || "none"})`);
      let next: ServoArm | undefined;
      if (p.arm) {
        const addon = env.addon();
        if (!addon) throw new Error(OFF);
        const { assembly, zero, way } = p.arm;
        if (!Number.isFinite(zero) || Math.abs(zero) > 3600) throw new Error("`zero` is the servo's angle, in degrees, at which the joint stands as designed");
        if (way !== 1 && way !== -1) throw new Error("`way` is 1 (a rising angle, or a motor turning forward, turns the joint its plus way) or -1");
        const j = await addon.joints(assembly);
        if (!j) throw new Error(`There is no assembly "${assembly.slice(0, 80)}" in this knowledge base`);
        const joint = j.joints.find((x) => x.id === p.arm!.joint) ?? j.joints.find((x) => x.label.toLowerCase() === p.arm!.joint.trim().toLowerCase());
        if (!joint) throw new Error(`${j.title} has no joint "${p.arm.joint.slice(0, 80)}" that can be turned. It has: ${j.joints.map((x) => `${x.id} (${x.label})`).join(", ") || "none"}`);
        const taken = arms().find((a) => a.assembly === assembly && a.joint === joint.id && a.servo !== s.symbol && turnersOf(env.project()).some((x) => x.symbol === a.servo));
        if (taken) throw new Error(`${taken.ref} turns ${joint.label} already: one servo or motor a joint`);
        next = { servo: s.symbol, ref: s.ref, assembly, joint: joint.id, ...(s.motor ? { motor: true as const } : {}), zero: s.motor ? 0 : zero, way, by: actor, at: new Date().toISOString() };
      }
      if (p.figures && Object.keys(p.figures).length) {
        if (s.motor) throw new Error(`${s.ref} is a DC motor: its numbers are fields of its part, each by its name (Rated voltage, Stall current, …)`);
        const from = p.source?.trim().replace(/\s+/g, " ").slice(0, 300);
        if (!from) throw new Error("Say where these figures are from (source): a data sheet with its page, or who measured or chose them");
        const fields = Object.values(env.project().sheets).flatMap((d) => d.symbols).find((x) => x.uuid === s.symbol)!.fields, was = fields[SERVO_SOURCE]?.trim();
        const now = withFigures(fields[SERVO_PARAMS], p.figures), source = !was || was.includes(from) ? was || from : `${was}; ${Object.keys(p.figures).join(", ")}: ${from}`;
        const set = (name: string, value: string): CommandCall => ({ type: "symbol.setField", args: { uuid: s.symbol, name, value } }) as CommandCall;
        env.dispatch(actor, [...(now === fields[SERVO_PARAMS] ? [] : [set(SERVO_PARAMS, now)]), ...(source === was ? [] : [set(SERVO_SOURCE, source)])], `${s.ref}'s figures: ${from}`);
        env.simChanged();
      }
      if (p.arm !== undefined) {
        const here = new Set(turnersOf(env.project()).map((x) => x.symbol));
        // Those of servos that are gone go with the next change.
        const rest = arms().filter((a) => a.servo !== s.symbol && here.has(a.servo)), all = next ? [...rest, next] : rest;
        const f = join(codeDir(env.dir() ?? env.make()), ARMS_FILE);
        notLinked(dirname(dirname(f)), dirname(f), f);
        if (all.length) writeFileWhole(f, `${JSON.stringify(armsFile(all), null, 2)}\n`);
        else rmSync(f, { force: true });
        env.filesChanged();
      }
      return { servos: await views() };
    },
  };

  /** For a live run of `net`: refused in words when an arm can't be moved, since its servo would then lift nothing unnoticed. */
  async function forRun(net: QuickNetlist): Promise<{ net: QuickNetlist; arms?: ArmsJob; notes: string[] }> {
    let kept: ServoArm[];
    try { kept = arms(); } catch (e) { throw new Error(`${(e as Error).message}, so which assembly its servos turn isn't known. ${WITHOUT_ARM}`); }
    const known = turnersOf(env.project()), all = kept.flatMap((arm) => {
      const s = known.find((x) => x.symbol === arm.servo);
      return s && net.parts.some((p) => p.kind === (s.motor ? "motor" : "servo") && p.ref === s.ref) ? [{ ref: s.ref, arm: s.motor ? { ...arm, motor: true as const } : arm, ...(s.motor ? {} : { data: s.data }), wrong: s.wrong }] : [];
    });
    if (!all.length) return { net, notes: [] };
    const addon = env.addon();
    if (!addon) return { net, notes: [`${all.map((a) => a.ref).join(", ")} ${all.length > 1 ? "turn assemblies" : "turns an assembly"} that ${all.length > 1 ? "aren't" : "isn't"} in this run. ${OFF}.`] };
    for (const a of all) if (a.data) {
      const lacks = missingFigures(a.data).filter((f) => f.needed);
      if (lacks.length) throw new Error(`${a.ref} turns an assembly, and its figures lack ${ask(lacks)}. Give them from its data sheet. ${WITHOUT_ARM}`);
    }
    let arms_: ArmsJob;
    try {
      arms_ = await addon.plan(all);
    } catch (e) {
      throw new Error(`${(e as Error).message}. ${WITHOUT_ARM}`);
    }
    // What the circuit says of a servo that lifts nothing isn't so here.
    const gone = new Set(all.flatMap((a) => (a.data ? servoNotes(a.ref, a.data, a.wrong) : [])));
    return { net: { ...net, notes: [...net.notes.filter((n) => !gone.has(n)), ...all.flatMap((a) => (a.data ? servoNotes(a.ref, a.data, a.wrong, true) : []))] }, arms: arms_, notes: [] };
  }
  return { handlers, forRun };
}
