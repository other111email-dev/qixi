/**
 * `zhinu bringup …` and `zhinu diagnose …` (D0121): bring-up checklists and
 * differential diagnosis on units from the command line, on a knowledge base
 * folder, no Zhinü session needed. The same handlers as the session (one
 * command API, D0004), with no open design: the unit's design is loaded from
 * the knowledge base.
 */
import { execFileSync } from "node:child_process";
import { type Actor, observableText, type ObservationInput } from "@zhinu/core";
import { loadDesignAt } from "@zhinu/kb-zhinu";
import { diagnosisHandlers, planText } from "@zhinu/server/diagnosis";
import { LabHostState } from "@zhinu/server/lab";

export const diagnoseUsage = `usage:
  zhinu bringup plan   <kb> <cell-dir>                the bring-up checklist for a design
  zhinu bringup start  <kb> <serial>                    start a bring-up run on a unit
  zhinu bringup show   <kb> <serial> [--id RUN]         where a run is: next step, failures, blocked steps
  zhinu bringup record <kb> <serial> <step> <check>=<value>… [--id RUN] [--status pass|fail|skipped] [--text NOTE]
                                                        record values (numbers are logged as readings); a fail opens a diagnosis
  zhinu diagnose list    <kb> <serial>
  zhinu diagnose start   <kb> <serial>                  open a diagnosis (context: --type bringup|production|field)
  zhinu diagnose show    <kb> <serial> <id>             ranked candidates, evidence, ruled out, next measurement
  zhinu diagnose observe <kb> <serial> <id> --event '<observation json>'   e.g. '{"observable":{"type":"dc_voltage","at":{"net":"+3V3"}},"state":"powered_idle","value":0.02}'
  zhinu diagnose ruleout <kb> <serial> <id> <row> --text WHY
  zhinu diagnose confirm <kb> <serial> <id> <row> --actor NAME [--status repaired|not-repaired] [--text NOTE]   a person only`;

export interface DiagnoseFlags { actor?: string; agent?: string; id?: string; status?: string; text?: string; event?: string; type?: string }

function actorOf(f: DiagnoseFlags): Actor {
  let person = f.actor ?? process.env.ZHINU_HUMAN;
  if (!person) {
    try {
      person = execFileSync("git", ["config", "user.name"], { encoding: "utf8" }).trim() || undefined;
    } catch {
      person = undefined;
    }
  }
  const model = f.agent ?? process.env.ZHINU_AGENT_MODEL;
  if (model) return { kind: "agent", id: model, model, provider: process.env.ZHINU_AGENT_PROVIDER ?? "cli", ...(person ? { onBehalfOf: person } : {}) };
  if (!person) throw new Error("can't tell who is writing: pass --actor <name> or --agent <model id>, or set git config user.name");
  return { kind: "human", id: person };
}

const say = (s: string) => console.log(s);

export async function runDiagnose(cmd: "bringup" | "diagnose", args: string[], f: DiagnoseFlags): Promise<number> {
  const [sub, kb, a, b, ...rest] = args;
  if (!sub || !kb) return (say(diagnoseUsage), sub ? 1 : 0);
  const lab = new LabHostState({ workspace: () => kb, open: () => undefined, pendingChanged: () => {}, changed: () => {} });
  const h = diagnosisHandlers({
    workspace: () => kb,
    open: () => undefined,
    flush: () => {},
    lab: lab.handlers() as never,
    // On the command line the person running it is at the bench: an agent's action is refused (no one to approve it here).
    approve: async (actor, _i, _a, summary) => {
      if (actor.kind !== "human") throw new Error(`Not done: "${summary}" needs a person's approval; run it in a Zhinü session (Lab panel) instead`);
    },
    showProbe: async () => {
      throw new Error("no schematic to show probes on (command line)");
    },
    changed: () => {},
  });
  const client = { actor: actorOf(f) };
  try {
    if (cmd === "bringup") {
      switch (sub) {
        case "plan": {
          if (!a) return (say(diagnoseUsage), 1);
          const p = loadDesignAt(kb, a);
          if (!p) return (say(`No Zhinü design at ${a} in ${kb}`), 1);
          const { bringupPlan } = await import("@zhinu/core");
          say(planText(bringupPlan(p)));
          return 0;
        }
        case "start":
          if (!a) return (say(diagnoseUsage), 1);
          say((await h["bringup.run.start"]({ serial: a }, client)).text);
          return 0;
        case "show":
          if (!a) return (say(diagnoseUsage), 1);
          say((await h["bringup.run.get"]({ serial: a, ...(f.id ? { id: f.id } : {}) }, client)).text);
          return 0;
        case "record": {
          if (!a || !b) return (say(diagnoseUsage), 1);
          const id = f.id ?? (await h["bringup.run.get"]({ serial: a }, client)).run.id;
          const values = rest.map((x) => {
            const [c, v] = x.split("=");
            if (c === undefined || v === undefined) throw new Error(`"${x}": give values as <check>=<value>, e.g. 0=3.29`);
            const n = Number(v);
            return { check: Number(c), value: v.trim() !== "" && Number.isFinite(n) ? n : v };
          });
          const st = f.status as "pass" | "fail" | "skipped" | undefined;
          const r = await h["bringup.run.record"]({ serial: a, id, step: b, ...(values.length ? { values } : {}), ...(st ? { status: st } : {}), ...(f.text ? { note: f.text } : {}) }, client);
          say(`${b}: ${r.status ?? "not judged yet (checks still to do)"}`);
          say(r.text);
          if (r.diagnosis) say(`\n${r.diagnosis.text}`);
          return r.status === "fail" ? 2 : 0;
        }
      }
    } else {
      switch (sub) {
        case "list": {
          if (!a) return (say(diagnoseUsage), 1);
          const l = await h["diagnosis.list"]({ serial: a }, client);
          say(l.map((d) => `${d.id}: ${d.observations} observation(s)${d.top ? `, top ${d.top.title} ${Math.round(d.top.probability * 100)} %` : ""}${d.confirmed ? `, confirmed ${d.confirmed.row ?? ""} by ${d.confirmed.by}` : ""}${d.closed ? " (closed)" : ""}`).join("\n") || "No diagnoses.");
          return 0;
        }
        case "start": {
          if (!a) return (say(diagnoseUsage), 1);
          const ctx = f.type as "bringup" | "production" | "field" | undefined;
          say((await h["diagnosis.start"]({ serial: a, ...(ctx ? { context: ctx } : {}) }, client)).text);
          return 0;
        }
        case "show":
          if (!a || !b) return (say(diagnoseUsage), 1);
          say((await h["diagnosis.get"]({ serial: a, id: b }, client)).text);
          return 0;
        case "observe": {
          if (!a || !b || !f.event) return (say(diagnoseUsage), 1);
          const raw = JSON.parse(f.event) as ObservationInput | ObservationInput[];
          const obs = Array.isArray(raw) ? raw : [raw];
          const v = await h["diagnosis.observe"]({ serial: a, id: b, observations: obs }, client);
          say(`Recorded ${obs.map((o) => observableText(o.observable)).join(", ")}.\n${v.text}`);
          return 0;
        }
        case "ruleout": {
          const row = rest[0];
          if (!a || !b || !row || !f.text) return (say(diagnoseUsage), 1);
          say((await h["diagnosis.ruleOut"]({ serial: a, id: b, row, why: f.text }, client)).text);
          return 0;
        }
        case "confirm": {
          const row = rest[0];
          if (!a || !b || !row) return (say(diagnoseUsage), 1);
          // Only a person confirms a root cause (D0016): say who explicitly, not the git user by default, and never as an agent.
          if (f.agent || process.env.ZHINU_AGENT_MODEL) throw new Error("an agent can't confirm a root cause; the person runs this with --actor <name>");
          if (!f.actor) throw new Error("confirming a root cause needs the person's name: --actor <name>");
          say((await h["diagnosis.confirm"]({ serial: a, id: b, row, repaired: f.status !== "not-repaired", ...(f.text ? { note: f.text } : {}) }, client)).text);
          return 0;
        }
      }
    }
    say(diagnoseUsage);
    return 1;
  } finally {
    lab.close();
  }
}
