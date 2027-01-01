/** The rules of Fine grained (Qixi Q0572), like a firewall's: each line is who, which agent and what they may; the last one is for everyone else and stays. The more exact one wins, so their order says nothing. */
import { type AgentDoor, ROOM_LIMITS, type ShownCallRow, type ToolPlace, type ToolRow } from "@zhinu/core";
import { type Choice, MAY, notHeld, paysFor, toolAgents, whichChoices, whichKey, whoChoices, whoKey, whoLabel } from "./access-rules.ts";

/** One of a few, in the page's own select. What is chosen and isn't offered any more stays there to be read. */
function Pick<T>({ label, value, all, id, set, busy, gone }: { label: string; value: T; all: Choice<T>[]; id(v: T): string; set(v: T): void; busy: boolean; gone: string }) {
  const now = id(value);
  return (
    <select aria-label={label} value={now} disabled={busy} onChange={(e) => { const c = all.find((x) => id(x.value) === e.target.value); if (c) set(c.value); }}>
      {!all.some((x) => id(x.value) === now) && <option value={now}>{gone}</option>}
      {all.map((x) => <option key={id(x.value)} value={id(x.value)}>{x.label}</option>)}
    </select>
  );
}
const Off = ({ what, busy, run }: { what: string; busy: boolean; run(): void }) => <button type="button" className="mini" disabled={busy} aria-label={`Remove the rule for ${what}`} title="Remove this rule" onClick={run}>×</button>;

/** What a Yes costs, where it is given. */
const Pays = ({ says }: { says: string | undefined }) => (says ? <small className="muted access-pays">{says}</small> : null);

export function CallRules({ door, row, there, set, busy }: { door: AgentDoor; row: ShownCallRow; there: boolean; set(r: ShownCallRow): void; busy: boolean }) {
  const who = whoChoices(door, there), at = (i: number, r: Partial<ShownCallRow["rules"][number]>) => set({ ...row, rules: row.rules.map((x, k) => (k === i ? { who: x.who, which: x.which, may: x.may, ...r } : x)) });
  return (
    <div className="access-rules" role="group" aria-label={there ? "Rules for Discord" : "Rules for Qixi's shared chats"}>
      <div className="access-rule access-head muted" aria-hidden="true"><span>Who</span><span>Which agent</span><span>May call</span><span /></div>
      {row.rules.map((r, i) => {
        const name = whoLabel(r.who, there);
        return (
          <div key={i} className="access-rule" role="group" aria-label={`Rule for ${name}`}>
            <Pick label="Who" value={r.who} all={who} id={whoKey} busy={busy} gone={`${name} (gone)`} set={(w) => at(i, { who: w })} />
            <Pick label="Which agent" value={r.which} all={whichChoices(door, r.who)} id={whichKey} busy={busy} gone={typeof r.which === "object" ? door.agents?.find((a) => a.id === (r.which as { one: string }).one)?.name ?? "One that is gone" : "Any"} set={(which) => at(i, { which })} />
            <Pick label="May call" value={r.may} all={MAY} id={String} busy={busy} gone="" set={(may) => at(i, { may })} />
            <Off what={name} busy={busy} run={() => set({ ...row, rules: row.rules.filter((_, k) => k !== i) })} />
            <Pays says={paysFor(door, row, i)} />
          </div>
        );
      })}
      {row.rules.length < ROOM_LIMITS.allowed && <div className="access-rule">
        <select aria-label="Add a rule" value="" disabled={busy} onChange={(e) => { const c = who.find((x) => whoKey(x.value) === e.target.value); if (c) set({ ...row, rules: [...row.rules, { who: c.value, which: "any", may: row.rest }] }); }}>
          <option value="">Add a rule…</option>
          {who.map((x) => <option key={whoKey(x.value)} value={whoKey(x.value)}>{x.label}</option>)}
        </select>
      </div>}
      <div className="access-rule access-rest" role="group" aria-label="Rule for everyone else">
        <b>Everyone else</b><span className="access-any">Any</span>
        <Pick label="May call" value={row.rest} all={MAY} id={String} busy={busy} gone="" set={(rest) => set({ ...row, rest })} />
        <Pays says={paysFor(door, row)} />
      </div>
      <p className="muted">The more exact rule wins. A No for an AI with a key holds over a Yes for Any.</p>
      {row.rules.some((r) => r.gone && "who" in r.who) && <p className="muted">Gone: a rule is about that one person. Somebody new of the same name gets no Yes by it, and after a No you are asked first.</p>}
    </div>
  );
}

const YES_NO: Choice<boolean>[] = [{ value: false, label: "No" }, { value: true, label: "Yes" }];
export function ToolRules({ door, row, place, label, set, busy }: { door: AgentDoor; row: ToolRow; place: ToolPlace; label: string; set(r: ToolRow): void; busy: boolean }) {
  const all = toolAgents(door, place), left = all.filter((a) => !row.rules.some((r) => r.one === a.id)), not = notHeld(door, place);
  return (
    <div className="access-rules two" role="group" aria-label={`Rules for: ${label}`}>
      <div className="access-rule access-head muted" aria-hidden="true"><span>Which agent</span><span>May use tools</span><span /></div>
      {row.rules.map((r, i) => {
        const name = all.find((a) => a.id === r.one)?.name ?? "One that is gone";
        return (
          <div key={r.one} className="access-rule" role="group" aria-label={`Rule for ${name}`}>
            <span>{name}</span>
            <Pick label="May use tools" value={r.may} all={YES_NO} id={String} busy={busy} gone="" set={(may) => set({ ...row, rules: row.rules.map((x, k) => (k === i ? { ...x, may } : x)) })} />
            <Off what={name} busy={busy} run={() => set({ ...row, rules: row.rules.filter((_, k) => k !== i) })} />
          </div>
        );
      })}
      {left.length > 0 && <div className="access-rule">
        <select aria-label="Add a rule" value="" disabled={busy} onChange={(e) => e.target.value && set({ ...row, rules: [...row.rules, { one: e.target.value, may: row.rest }] })}>
          <option value="">Add a rule…</option>
          {left.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </div>}
      <div className="access-rule" role="group" aria-label="Rule for every other agent">
        <b>Every other agent</b>
        <Pick label="May use tools" value={row.rest} all={YES_NO} id={String} busy={busy} gone="" set={(rest) => set({ ...row, rest })} />
      </div>
      {not.length > 0 && <p className="muted">Not {not.join(", ")}: {place === "me" ? "with a window of its own it goes by what its key may." : "Qixi can't tell what its tools are used for. Its key is the limit."}</p>}
    </div>
  );
}
