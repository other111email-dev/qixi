/**
 * Unit and bring-up chat commands (D0148): `/unit`, `/units`, `/bringup`,
 * `/usage`. They replace the Units and Bring-up windows the way D0137's
 * commands replaced the review windows: plain code, no model (hard rule 1),
 * answering from the unit files in the knowledge base (`production/units/<serial>/…`)
 * through the same session methods the agent's tools call. Writes go through
 * those methods as the person (D0004), with the person's provenance.
 *
 * The answer can carry buttons (another command, a file to open) and a card
 * (the bring-up step card, D0148), which the chat draws.
 */
import { type BringupRunView, describeEvent, type DiagnosisSummary, type Method, type Methods, type UnitDetail, type UnitEventInput, UnitStatus, type UnitSummary, UnitType, UNITS_DIR } from "@zhinu/core";

/** The session calls the commands need: `SessionClient["call"]`, or a fake in tests. */
export type Call = <M extends Method>(method: M, params: Methods[M]["params"]) => Promise<Methods[M]["result"]>;

export interface UnitCommandContext {
  call: Call;
  /** Which add-ons are on (D0127): `/bringup` needs "bringup", the rest "units". */
  has: (id: string) => boolean;
  /** The unit on the bench: the scanned traveler (D0070), else the one whose rework is drawn (D0119). */
  current?: string | undefined;
}

/** A button under an answer: run a command, open a file of the knowledge base, or a page action. */
export type ChatAction =
  | { label: string; command: string }
  | { label: string; file: string }
  | { label: string; traveler: string }
  /** Ask the agent (a chat message): Make steps under an answer that named probe places without cards (e12, D0494). */
  | { label: string; ask: string };

/** A live card in the chat (D0148). */
export type ChatCard = { type: "bringup"; serial: string } | { type: "diagnosis"; serial: string; id: string };

export interface UnitCommandResult {
  reply: string;
  error?: boolean;
  actions?: ChatAction[];
  card?: ChatCard;
  /** The unit whose rework the schematic and board now draw (D0119); null: none. */
  select?: string | null;
}

/** The commands this module answers. */
export const UNIT_COMMANDS = new Set(["unit", "units", "bringup", "bring-up", "usage"]);

export const UNIT_HELP = [
  "- `/unit [serial]` a unit's record: what it is, what's installed, rework, latest results, its files (default: the unit on the bench)",
  "- `/unit new [serial] [board|assembly|cable|part] [rev B]` · `/unit SN note text` · `/unit SN status working` · `/unit SN rework wire U3.7 R12.1 why` · `/unit SN traveler`",
  "- `/units [rework R12] [rev B] [missing erratum 3] [failing] [board] [status in-repair] [text]` find units",
  "- `/bringup [serial]` start or resume bring-up: one step at a time, as a card here (`/bringup SN new` starts over)",
  "- `/usage` how often you used each command (counted on this machine only)",
];

const err = (reply: string, actions?: ChatAction[]): UnitCommandResult => ({ reply, error: true, ...(actions ? { actions } : {}) });
const SERIAL = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const TYPES = UnitType.options;
const STATUSES = UnitStatus.options;

// ---------- /units filters ----------

export interface UnitsFilter {
  query: { item?: string; type?: UnitType; status?: UnitStatus; rework?: string; text?: string };
  revision?: string;
  /** Units whose notes and log do not mention this. */
  missing?: string;
  /** Status failed, or the latest bring-up run has a failed step. */
  failing?: boolean;
}

const KEYWORDS = new Set(["rework", "rev", "revision", "missing", "without", "with", "has", "text", "failing", "failed", "status", "design", "item", "type"]);

/**
 * `rework R12`, `rev B`, `missing erratum 3`, `failing`, `status in-repair`,
 * `board`, `design preamp`, and any other words as text in the notes and log.
 * A multi-word value (after missing / with / text) runs to the next keyword.
 */
export function parseUnitsFilter(rest: string): UnitsFilter {
  const words = rest.trim().split(/\s+/).filter(Boolean);
  const f: UnitsFilter = { query: {} };
  const free: string[] = [];
  const phrase = (i: number) => {
    const out: string[] = [];
    while (i < words.length && !KEYWORDS.has(words[i]!.toLowerCase())) out.push(words[i++]!);
    return { text: out.join(" "), next: i };
  };
  for (let i = 0; i < words.length; ) {
    const w = words[i]!;
    const k = w.toLowerCase().replace(/s$/, "");
    const v = words[i + 1];
    if ((k === "rework" || k === "rev" || k === "revision" || k === "design" || k === "item" || k === "statu" || k === "type") && v) {
      if (k === "rework") f.query.rework = v;
      else if (k === "rev" || k === "revision") f.revision = v.replace(/^rev/i, "");
      else if (k === "design" || k === "item") f.query.item = v;
      else if (k === "statu" && (STATUSES as readonly string[]).includes(v.toLowerCase())) f.query.status = v.toLowerCase() as UnitStatus;
      else if (k === "type" && (TYPES as readonly string[]).includes(v.toLowerCase())) f.query.type = v.toLowerCase() as UnitType;
      i += 2;
    } else if (k === "missing" || k === "without") {
      const p = phrase(i + 1);
      if (p.text) f.missing = p.text;
      i = p.next;
    } else if (k === "with" || k === "ha" || k === "text") {
      const p = phrase(i + 1);
      if (p.text) f.query.text = p.text;
      i = p.next;
    } else if (k === "failing" || k === "failed") {
      f.failing = true;
      i++;
    } else if ((TYPES as readonly string[]).includes(k) || k === "assemblie") {
      f.query.type = (k === "assemblie" ? "assembly" : k) as UnitType;
      i++;
    } else if ((STATUSES as readonly string[]).includes(w.toLowerCase())) {
      f.query.status = w.toLowerCase() as UnitStatus;
      i++;
    } else {
      free.push(w);
      i++;
    }
  }
  if (free.length) f.query.text = [f.query.text, free.join(" ")].filter(Boolean).join(" ");
  return f;
}

const filterText = (f: UnitsFilter) =>
  [f.query.type && `${f.query.type}s`, f.query.item && `of ${f.query.item}`, f.revision && `rev ${f.revision}`, f.query.status, f.failing && "failing", f.query.rework && `with rework on ${f.query.rework}`, f.query.text && `mentioning “${f.query.text}”`, f.missing && `not mentioning “${f.missing}”`].filter(Boolean).join(", ");

export const unitLine = (u: UnitSummary, extra = "") =>
  `- **${u.serial}** ${u.title} (${u.type}${u.design ? `, ${u.design}` : ""}${u.revision ? ` rev ${u.revision}` : ""})${u.status ? ` · ${u.status}` : ""}${u.installedIn ? ` · in ${u.installedIn.parent} ${u.installedIn.slot}` : ""}${u.rework ? ` · ${u.rework} rework` : ""}${extra}`;

async function units(rest: string, ctx: UnitCommandContext): Promise<UnitCommandResult> {
  const f = parseUnitsFilter(rest);
  const q = Object.fromEntries(Object.entries(f.query).filter(([, v]) => v !== undefined));
  let list = await ctx.call("units.list", Object.keys(q).length ? { query: q } : {});
  if (f.revision) list = list.filter((u) => (u.revision ?? "").toLowerCase().replace(/^rev/, "") === f.revision!.toLowerCase());
  if (f.missing) {
    const has = new Set((await ctx.call("units.list", { query: { text: f.missing } })).map((u) => u.serial));
    list = list.filter((u) => !has.has(u.serial));
  }
  const why = new Map<string, string>();
  if (f.failing) {
    const runs = ctx.has("bringup") ? await Promise.all(list.map((u) => ctx.call("bringup.run.list", { serial: u.serial }).then((r) => r.at(-1), () => undefined))) : [];
    list = list.filter((u, i) => {
      const r = runs[i];
      if (r && r.failed > 0) why.set(u.serial, ` · bring-up ${r.id}: ${r.failed} failed`);
      return u.status === "failed" || (!!r && r.failed > 0);
    });
  }
  const what = filterText(f);
  if (!list.length) return { reply: what ? `No units ${what}.` : "No units yet. `/unit new SN-001 board` makes one from the open cell; scanning a traveler offers it too." };
  const L = [`**${list.length} unit${list.length > 1 ? "s" : ""}${what ? ` ${what}` : ""}:**`, ...list.slice(0, 50).map((u) => unitLine(u, why.get(u.serial) ?? ""))];
  if (list.length > 50) L.push(`… and ${list.length - 50} more: narrow it down (\`/units rev B\`, \`/units failing\`).`);
  return { reply: L.join("\n"), actions: list.slice(0, 6).map((u) => ({ label: u.serial, command: `/unit ${u.serial}` })) };
}

// ---------- /unit ----------

/** The answer to `/unit SN`, from its record, log and bring-up runs. Pure, for tests. */
export function unitReply(d: UnitDetail, runs: { id: string; at: string; passed: number; failed: number; steps: number; closed: boolean }[] = [], diagnoses: DiagnosisSummary[] = []): { reply: string; actions: ChatAction[] } {
  const r = d.record;
  const s = r.serial;
  const L = [`**${s}**: ${r.title ?? r.design ?? r.type} (${r.type}${r.design ? `, built from ${r.design}` : ""}${r.revision ? ` rev ${r.revision}` : ""})${d.status ? ` · **${d.status}**` : ""}`];
  L.push(d.installedIn ? `Installed in **${d.installedIn.parent}** slot ${d.installedIn.slot}.` : "Not installed in anything.");
  if (d.slots.length) L.push("", "**Slots**", ...d.slots.map((x) => `- ${x.slot}${x.name ? ` (${x.name})` : ""}: ${x.occupant ? `**${x.occupant}**` : "empty"}`));
  L.push("", d.asBuilt.length ? `**Rework in effect (${d.asBuilt.length})**, drawn on the schematic and layout:` : "No rework: built as designed.");
  L.push(...d.asBuilt.map((e) => `- ${describeEvent(e)} \`${e.id}\``));
  const latestRun = runs.at(-1);
  const readings = d.timeline.filter((e) => e.kind === "reading").slice(-5);
  if (latestRun || readings.length || diagnoses.length) {
    L.push("", "**Latest results**");
    if (latestRun) L.push(`- bring-up ${latestRun.id} (${latestRun.at.slice(0, 10)}): ${latestRun.passed}/${latestRun.steps} passed${latestRun.failed ? `, **${latestRun.failed} failed**` : ""}${latestRun.closed ? ", closed" : latestRun.passed + latestRun.failed < latestRun.steps ? ", open" : ""}`);
    for (const x of diagnoses.filter((x) => !x.closed).slice(-3)) L.push(`- diagnosis ${x.id}: ${x.top ? `most likely ${x.top.title} (${Math.round(x.top.probability * 100)} %)` : "no candidates yet"}${x.confirmed ? `, confirmed ${x.confirmed.row}` : ""}`);
    for (const e of readings) L.push(`- ${describeEvent(e)}`);
  }
  const notes = d.timeline.filter((e) => e.kind !== "reading").slice(-5);
  if (notes.length) L.push("", `**Log** (last ${notes.length} of ${d.timeline.length})`, ...notes.map((e) => `- ${describeEvent(e)}`));
  L.push("", `Files: \`${UNITS_DIR}/${s}/record.md\`, \`${UNITS_DIR}/${s}/log.jsonl\`${runs.length ? `, \`${UNITS_DIR}/${s}/bringup/\`` : ""}. Ask the chat about it, or \`/unit ${s} note …\` to add to its log.`);
  const actions: ChatAction[] = [{ label: "record.md", file: `${UNITS_DIR}/${s}/record.md` }, { label: "log.jsonl", file: `${UNITS_DIR}/${s}/log.jsonl` }];
  if (latestRun) actions.push({ label: `run ${latestRun.id}`, file: `${UNITS_DIR}/${s}/bringup/${latestRun.id}.json` });
  const open = latestRun && !latestRun.closed && latestRun.passed + latestRun.failed < latestRun.steps;
  if (r.type === "board" || r.type === "assembly") actions.push({ label: open ? "Resume bring-up" : latestRun ? "New bring-up" : "Start bring-up", command: open || !latestRun ? `/bringup ${s}` : `/bringup ${s} new` });
  actions.push({ label: "Traveler", traveler: s });
  return { reply: L.join("\n"), actions };
}

/** `rework wire U3.7 R12.1 why…` and friends → a rework event. */
export function parseRework(words: string[]): UnitEventInput | string {
  const [action, a, b, ...why] = words;
  const act = action?.toLowerCase();
  const usage = "Rework: `wire U3.7 R12.1 why`, `cut U3.7 R12.1 why`, `value R12 4k7 why`, `replace U5 TPS7A02 why`, `add R40 10k why`, `remove C7 why`, `other text`.";
  if (!act) return usage;
  const text = (xs: (string | undefined)[]) => xs.filter(Boolean).join(" ") || "(no description)";
  switch (act) {
    case "wire":
    case "cut":
      if (!a || !b) return usage;
      return { kind: "rework", action: act, from: a, to: b, text: text(why) };
    case "value":
    case "replace":
    case "add":
      if (!a) return usage;
      return { kind: "rework", action: act, ref: a, ...(b ? { value: b } : {}), text: text(why) };
    case "remove":
      if (!a) return usage;
      return { kind: "rework", action: "remove", ref: a, text: text([b, ...why]) };
    case "other":
      return { kind: "rework", action: "other", text: text([a, b, ...why]) };
    default:
      return usage;
  }
}

async function unit(rest: string, ctx: UnitCommandContext): Promise<UnitCommandResult> {
  const words = rest.split(/\s+/).filter(Boolean);
  const first = words[0]?.toLowerCase();
  if (first === "off" || first === "none") return { reply: "The cell is drawn as designed again (no unit's rework).", select: null };
  if (first === "new" || first === "create") {
    const args = words.slice(1);
    const type = (args.find((w) => (TYPES as readonly string[]).includes(w.toLowerCase()))?.toLowerCase() ?? "board") as UnitType;
    const ri = args.findIndex((w) => /^rev(ision)?$/i.test(w));
    const revision = ri >= 0 ? args[ri + 1] : undefined;
    const serial = args.find((w, i) => !(TYPES as readonly string[]).includes(w.toLowerCase()) && (ri < 0 || (i !== ri && i !== ri + 1)) && SERIAL.test(w));
    const r = await ctx.call("units.create", { type, ...(serial ? { serial } : {}), ...(revision ? { revision } : {}) });
    return { reply: `${r.message}`, actions: [{ label: r.serial, command: `/unit ${r.serial}` }, ...(type === "board" || type === "assembly" ? [{ label: "Start bring-up", command: `/bringup ${r.serial}` }] : []), { label: "Traveler", traveler: r.serial }], select: r.serial };
  }
  const serial = words[0] ?? ctx.current;
  if (!serial) return err("Which unit? `/unit SN-001`, or scan its traveler. `/units` lists them.");
  const sub = (words[0] ? words[1] : undefined)?.toLowerCase();
  const tail = words.slice(2);
  if (sub === "note" || sub === "status" || sub === "rework" || sub === "repair" || sub === "damage") {
    let event: UnitEventInput | string;
    if (sub === "note") event = tail.length ? { kind: "note", text: tail.join(" ") } : "Say what to note: `/unit SN note bench supply was set to 5 V`.";
    else if (sub === "status") {
      const st = tail[0]?.toLowerCase();
      event = st && (STATUSES as readonly string[]).includes(st) ? { kind: "status", status: st as UnitStatus, ...(tail.length > 1 ? { text: tail.slice(1).join(" ") } : {}) } : `Status is one of: ${STATUSES.join(", ")}.`;
    } else if (sub === "rework") event = parseRework(tail);
    else event = tail.length ? { kind: sub, text: tail.join(" ") } : `Say what happened: \`/unit SN ${sub} text\`.`;
    if (typeof event === "string") return err(event);
    const r = await ctx.call("units.log", { serial, event });
    return { reply: `${r.message} (logged as you in \`${UNITS_DIR}/${serial}/log.jsonl\`)`, actions: [{ label: serial, command: `/unit ${serial}` }], select: serial };
  }
  if (sub === "traveler") return { reply: `Traveler for ${serial}: opens in a new window to print.`, actions: [{ label: "Print traveler", traveler: serial }] };
  if (sub) return err(`\`/unit ${serial} ${sub}\`? ${UNIT_HELP[1]!.slice(2)}`);

  let d: UnitDetail;
  try {
    d = await ctx.call("units.get", { serial });
  } catch {
    const create = SERIAL.test(serial) ? (["board", "assembly", "cable", "part"] as const).map((t) => ({ label: `Create ${t}`, command: `/unit new ${serial} ${t}` })) : [];
    return err(`No unit **${serial}**.${create.length ? " Create it from the open cell?" : ""} \`/units\` lists the ones there are.`, create);
  }
  const bring = ctx.has("bringup");
  const [runs, dx] = bring
    ? await Promise.all([ctx.call("bringup.run.list", { serial }).catch(() => []), ctx.call("diagnosis.list", { serial }).catch(() => [])])
    : [[], []];
  const r = unitReply(d, runs, dx);
  return { ...r, actions: bring ? r.actions : r.actions.filter((a) => !("command" in a && a.command.startsWith("/bringup"))), select: serial };
}

// ---------- /bringup ----------

async function bringup(rest: string, ctx: UnitCommandContext): Promise<UnitCommandResult> {
  if (!ctx.has("bringup")) return err("Bring-up is an add-on: turn it on in Settings → Add-ons (`zhinu features on bringup`).");
  const words = rest.split(/\s+/).filter(Boolean);
  const fresh = words.some((w) => /^(new|restart|again)$/i.test(w));
  const serial = words.find((w) => !/^(new|restart|again)$/i.test(w)) ?? ctx.current;
  if (!serial) return err("Which unit? `/bringup SN-001`, or scan its traveler first.");
  let view: BringupRunView | undefined;
  if (!fresh) view = await ctx.call("bringup.run.get", { serial }).catch(() => undefined);
  const started = !view;
  if (!view) {
    try {
      view = await ctx.call("bringup.run.start", { serial });
    } catch (e) {
      const m = (e as Error).message;
      return err(/No unit/i.test(m) ? `No unit **${serial}**. \`/unit new ${serial} board\` makes it from the open cell.` : m);
    }
  }
  const steps = view.run.plan.steps.length;
  const done = Object.keys(view.results).length;
  const reply = started
    ? `**Bring-up ${view.run.id} on ${serial}**: ${steps} steps from its cell (inspect → unpowered → power → clocks → resets → interfaces). One at a time below.`
    : view.next
      ? `**Resuming bring-up ${view.run.id} on ${serial}**: ${done} of ${steps} done.`
      : `**Bring-up ${view.run.id} on ${serial}**: nothing left to do (${done} of ${steps} recorded). \`/bringup ${serial} new\` starts over.`;
  return { reply, card: { type: "bringup", serial }, select: serial };
}

// ---------- /usage ----------

export function usageReply(u: { counts: Record<string, number>; path: string; since?: string }): string {
  const rows = Object.entries(u.counts).sort((a, b) => b[1] - a[1]);
  if (!rows.length) return `No commands counted yet. Counts stay on this machine, in \`${u.path}\`.`;
  return [
    `**Commands you used**${u.since ? ` since ${u.since.slice(0, 10)}` : ""} (counted on this machine only, never sent anywhere):`,
    ...rows.map(([k, v]) => `- \`${k}\` ${v}×`),
    "",
    `The file is \`${u.path}\`: share it if you like, it holds only these counts.`,
  ].join("\n");
}

/** Run `/unit`, `/units`, `/bringup` or `/usage`. Errors from the server become the reply. */
export async function runUnitCommand(cmd: string, rest: string, ctx: UnitCommandContext): Promise<UnitCommandResult> {
  try {
    if (cmd === "usage") return { reply: usageReply(await ctx.call("chat.commandUsage", {})) };
    if (!ctx.has("units")) return err("Unit records are an add-on: turn on **Units and travelers** in Settings → Add-ons (`zhinu features on units`).");
    if (cmd === "units") return await units(rest, ctx);
    if (cmd === "unit") return await unit(rest, ctx);
    return await bringup(rest, ctx);
  } catch (e) {
    return err((e as Error).message);
  }
}
