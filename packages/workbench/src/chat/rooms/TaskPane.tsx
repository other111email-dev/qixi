/** The knowledge base's shared task list in the chat window (Qixi Q0125, mockup docs/mockups/chat-tasks.html): what is open, being done, to check and done, with a person's buttons. */
import { clockTime } from "../../settings/clock.ts";
import { type RoomAbout, type Task, TASK_KIND_WORDS, TASK_KINDS, TASK_LIMITS, TASK_STATES, taskWhose, type TaskChoosing, type TaskKind, type TaskMay, TASKS_PER_DAY, type TasksMethods, type TaskState, type TaskWho } from "@zhinu/core";
import { type CSSProperties, type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { plainError } from "../../plain-error.ts";
import { RoomLost, useErrorShown } from "../../shell/LostLine.tsx";
import { when } from "../ChatChats.tsx";
import { useMenu } from "../use-menu.ts";
import { type For, taskPlace, useTaskPlace } from "./task-place.ts";
import type { RoomsState } from "./use-rooms.ts";

const TABS: Record<TaskState, string> = { open: "Open", work: "Being done", check: "To check", done: "Done" };
const DO: Partial<Record<TaskMay, string>> = {
  add: "Add to the list", take: "I'll do it", over: "Take it over", finish: "It's done", accept: "Accept", give: "Give it to my agent", free: "Open for anybody", back: "Give it back", drop: "Drop it", look: "Ask my agent to check it",
};
/** The first of these a person may do is the one that stands out. */
const FIRST: readonly TaskMay[] = ["add", "take", "over", "finish", "accept"];
type More = { text?: string; kind?: TaskKind; person?: boolean; program?: string };
type List = TasksMethods["tasks.list"]["result"];

const ago = (at: string) => { const w = when(at); return /^\d+ (min|h)$/.test(w) ? `${w} ago` : w; };
const name = (w: TaskWho) => `${taskWhose(w)}${w.left && !w.you ? " (not here any more)" : ""}`;
const Name = (w: TaskWho) => { const n = name(w); return n[0]!.toUpperCase() + n.slice(1); };
const dot = (w: TaskWho) => <i className="person-dot" aria-hidden style={{ "--person": `var(--person-${w.colour})` } as CSSProperties} />;

function Who({ t }: { t: Task }) {
  const h = t.holder;
  if (h) {
    const said = h.waits ? "sent back, waits for its person" : h.fresh ? "hasn't looked at it yet" : h.agent && h.heard ? `last heard from ${ago(h.heard)}` : `since ${ago(h.since)}`;
    return <span className={`task-who${h.quiet || (h.waits && h.you) ? " bad" : ""}`}>{dot(h)}<span>{Name(h)} {h.you && !h.agent ? "are" : "is"} on it</span>{h.self && <span className="room-tag">chose it itself</span>}<span>· {h.quiet ? "gone quiet, " : ""}{said}</span></span>;
  }
  if (t.handed && t.state === "check") return <span className="task-who">{dot(t.handed.by)}<span>{Name(t.handed.by)} {t.handed.by.you && !t.handed.by.agent ? "are" : "is"} finished</span><span>· {ago(t.handed.at)}</span></span>;
  if (t.handed && t.accepted) return <span className="task-who">{dot(t.handed.by)}<span>{Name(t.handed.by)}</span><span>· accepted by {name(t.accepted.by)}, {ago(t.accepted.at)}</span></span>;
  return <span className="task-who">{t.suggested ? "Suggested by" : "From"} {name(t.by)}{t.person ? " · for a person" : ""}</span>;
}

export function TaskPane({ rooms, head, over }: { rooms: RoomsState; head?: ReactNode; over?: ReactNode }) {
  const host = rooms.host, call = host.call;
  const { tab, open, adding } = useTaskPlace(), setOpen = (id: string | undefined) => taskPlace.set({ open: id });
  const [list, setList] = useState<List>();
  const [setting, setSetting] = useState(false);
  const [err, setErr] = useState<string>(), errShown = useErrorShown(err);
  const asked = useRef(0), many = useRef<number>(TASK_LIMITS.page);
  const look = useCallback(() => {
    const n = ++asked.current;
    call("tasks.list", { state: tab, limit: many.current }).then((l) => n === asked.current && setList(l), (e: Error) => n === asked.current && setErr(plainError(e)));
  }, [call, tab]);
  useEffect(() => {
    look();
    let t: ReturnType<typeof setTimeout> | undefined;
    const off = host.onTasks?.(() => { clearTimeout(t); t = setTimeout(look, 150); });
    // "3 min ago", and who has gone quiet.
    const every = setInterval(look, 60_000);
    return () => { asked.current++; clearTimeout(t); clearInterval(every); off?.(); };
  }, [look, host]);
  const go = (s: TaskState) => { many.current = TASK_LIMITS.page; setList((l) => l && { ...l, tasks: [], more: false }); taskPlace.set({ tab: s }); };
  const act = async (t: Task, what: TaskMay, more: More = {}) => {
    try {
      const now = await call("tasks.do", { task: t.id, lease: t.lease, what, ...more });
      setErr(undefined);
      // It is shown where it is now.
      if (what !== "drop" && now.state !== tab) { go(now.state); setOpen(t.id); } else look();
    } catch (e) {
      setErr(plainError(e as Error));
      look();
    }
  };
  const ask = async (t: Task) => {
    try {
      const had = rooms.list?.rooms.find((r) => r.about?.task === t.id && !r.finished), l = t.links[0];
      const about: RoomAbout = { cell: l?.id ?? "", label: l?.label ?? "", ...(l?.part ? { part: l.part } : {}), task: t.id };
      rooms.open((had ?? (await call("rooms.start", { title: t.title.slice(0, 80), about }))).id);
    } catch (e) {
      setErr(plainError(e as Error));
    }
  };
  const mine = (p: Partial<TaskChoosing>) => void call("tasks.mine", p).then((m) => (setErr(undefined), setList((l) => l && { ...l, mine: m })), (e: Error) => setErr(plainError(e)));
  const chooses = list?.agent && list.mine.choose === "self";
  return (
    <div className="chat" aria-label="Tasks" data-testid="tasks">
      {head && <div className="chat-head">{head}<span className="chat-who">Read by everyone in this knowledge base</span></div>}
      <RoomLost />
      <div className="chat-middle">
        {over}
        <div className="chat-list">
          {chooses && <Choosing mine={list.mine} setting={setting} setSetting={setSetting} set={mine} />}
          <div className="task-tabs">
            {TASK_STATES.map((s) => <button key={s} type="button" className={`chip${s === tab ? " on" : ""}`} aria-pressed={s === tab} onClick={() => { setOpen(undefined); if (s !== tab) go(s); }}>{TABS[s]} {list?.counts[s] ?? ""}</button>)}
            <span className="chat-box-spacer" />
            {list?.mayAdd && <button type="button" className="mini" aria-expanded={adding} onClick={() => taskPlace.set({ adding: !adding })}>Add a task</button>}
          </div>
          {errShown && <div className="msg-error" role="alert">{errShown}</div>}
          {adding && <Add rooms={rooms} done={(t) => { taskPlace.closeForm(); if (t) { setErr(undefined); setOpen(undefined); if (tab === "open") look(); else go("open"); } }} />}
          {list?.tasks.map((t) => <Card key={t.id} t={t} open={open === t.id} toggle={() => setOpen(open === t.id ? undefined : t.id)} agent={!!list.agent} programs={list.agent?.programs ?? []} rooms={rooms} act={(w, m) => void act(t, w, m)} ask={() => void ask(t)} fail={setErr} />)}
          {list?.more && <button type="button" className="mini" onClick={() => { many.current += TASK_LIMITS.page; look(); }}>Show more</button>}
          {list && !list.tasks.length && <div className="msg-info">Nothing here.</div>}
        </div>
      </div>
      {list?.agent && list.mayAdd && <div className="chat-line" aria-label="Chat settings"><Takes mine={list.mine} set={(choose) => { mine({ choose }); setSetting(choose === "self"); }} /></div>}
    </div>
  );
}

function Kinds({ value, set }: { value: For; set(v: For): void }) {
  return (
    <div className="pick-row" role="group" aria-label="What kind">
      {([...TASK_KINDS, "person"] as const).map((k) => <button key={k} type="button" className={`chip${value === k ? " on" : ""}`} aria-pressed={value === k} title={k === "person" ? "It needs hands: no agent gets it" : "An agent that chooses by itself goes by this"} onClick={() => set(value === k ? undefined : k)}>{k === "person" ? "For a person" : TASK_KIND_WORDS[k]}</button>)}
    </div>
  );
}
const forWhom = (f: For) => (f === "person" ? { person: true } : f ? { kind: f } : {});

function Add({ rooms, done }: { rooms: RoomsState; done(t?: Task): void }) {
  const f = useTaskPlace().form, [err, setErr] = useState<string>(), [busy, setBusy] = useState(false);
  const first = useRef<HTMLInputElement>(null);
  const [here] = useState(() => rooms.host.here?.()), placeOf = (a: RoomAbout | undefined) => (a?.cell ? `${a.label}${a.part ? `, ${a.part}` : ""}` : undefined), place = placeOf(here);
  useEffect(() => first.current?.focus(), []);
  const send = (e: FormEvent) => {
    e.preventDefault();
    if (!f.title.trim()) return first.current?.focus();
    setBusy(true);
    const link = [f.link, here].find((a) => a && f.where === placeOf(a));
    rooms.host.call("tasks.add", {
      title: f.title, ...(f.where.trim() ? { where: f.where } : {}), ...(f.until.trim() ? { until: f.until } : {}), ...forWhom(f.kind), call: f.wish,
      ...(link ? { link: { kind: "cell", id: link.cell, label: link.label, ...(link.part ? { part: link.part } : {}) } } : {}),
    }).then(done, (x: Error) => (setBusy(false), setErr(plainError(x))));
  };
  const field = (k: "title" | "where" | "until", label: string, hint: string, max: number) => <label>{label}<input ref={k === "title" ? first : undefined} value={f[k]} maxLength={max} placeholder={hint} onChange={(e) => taskPlace.write({ [k]: e.target.value })} /></label>;
  return (
    <form className="task-form" aria-label="Add a task" onSubmit={send}>
      {field("title", "What", "Compare the footprint of D1 with its datasheet", TASK_LIMITS.title)}
      {field("where", "Where", "george-test, D1", TASK_LIMITS.where)}
      {place && f.where !== place && <div className="pick-row"><button type="button" className="chip" title="What is open now" onClick={() => taskPlace.write({ where: place, link: here })}>{place}</button></div>}
      {field("until", "Done when", "Every pad matches, or the differences are listed", TASK_LIMITS.until)}
      <Kinds value={f.kind} set={(kind) => taskPlace.write({ kind })} />
      {err && <div className="msg-error" role="alert">{err}</div>}
      <div className="chat-actions"><button type="submit" className="mini primary" disabled={busy}>Add</button><button type="button" className="mini" onClick={() => done()}>Cancel</button></div>
    </form>
  );
}

function Card({ t, open, toggle, agent, programs, rooms, act, ask, fail }: { t: Task; open: boolean; toggle(): void; agent: boolean; programs: readonly string[]; rooms: RoomsState; act(what: TaskMay, more?: More): void; ask(): void; fail(e: string): void }) {
  const half = useTaskPlace().back, back = half?.task === t.id ? half.text : undefined, setBack = (text: string | undefined) => taskPlace.set({ back: text === undefined ? undefined : { task: t.id, text } });
  const [kind, setKind] = useState<For>(t.person ? "person" : t.kind), [changes, setChanges] = useState<TasksMethods["tasks.changes"]["result"]>();
  const l = t.links[0], show = l && rooms.host.show?.({ cell: l.id, label: l.label, ...(l.part ? { part: l.part } : {}) });
  const may = (Object.keys(DO) as TaskMay[]).filter((m) => t.may.includes(m) && ((m !== "give" && m !== "look") || agent)), first = FIRST.find((m) => may.includes(m));
  // Several programs of one's own: which one is asked. One alone is "my agent", as ever.
  const [which, setWhich] = useState<TaskMay>(), names = (m: TaskMay) => (m === "give" && programs.length > 1 ? programs : m === "look" && (programs.length > 1 || (t.handed?.by.you && t.handed.by.agent)) ? t.look ?? [] : []);
  const word = (m: TaskMay) => (m === "give" && t.holder ? "Give it to my agent again" : m === "drop" && !t.suggested ? "Take it off the list" : DO[m]!);
  return (
    <div className="task">
      <button type="button" className="task-open" aria-expanded={open} onClick={toggle}><b>{t.title}</b><Who t={t} /></button>
      {open && (
        <div className="task-more">
          <dl>
            <dt>Where</dt><dd>{t.where || "This knowledge base"}{show && <> <button type="button" className="mini" onClick={show} title={`Shows ${l.part ? `${l.part} in ` : ""}${l.label}`}>Show</button></>}</dd>
            <dt>Done when</dt><dd>{t.until || "Not said"}</dd>
            {(t.kind || t.holder || t.handed) && <><dt>From</dt><dd>{name(t.by)}{t.kind ? ` · ${TASK_KIND_WORDS[t.kind].toLowerCase()}` : ""}</dd></>}
            {t.back && <><dt>Sent back</dt><dd>{t.back.text}<span className="muted"> {name(t.back.by)}, {ago(t.back.at)}</span></dd></>}
            {t.handed && <><dt>What was done</dt><dd className="task-said">{t.handed.text || "Done by hand."}</dd></>}
            {(t.state === "check" || t.state === "done") && <>
              <dt>Changes</dt><dd>{t.changes?.length ? t.changes.map((c) => `${c.count === undefined ? "Changed" : `${c.count} change${c.count === 1 ? "" : "s"} in`} ${c.label}`).join(", ") : "None"}</dd>
              <dt>Checked by Qixi</dt>
              <dd>{!t.checks ? "Checking…" : !t.checks.length ? "Nothing checked by Qixi" : t.checks.map((c, i) => <div key={i} className={c.ok ? "good" : "bad"}>{c.ok ? "✓" : "✗"} {c.name}: {c.said}<span className="muted"> {c.on}, {clockTime(c.at, { hour: "2-digit", minute: "2-digit" })}</span></div>)}</dd>
            </>}
            {!!t.asked?.length && <><dt>Asked</dt><dd>{t.asked.map(name).join(", ")}<span className="muted"> no answer yet</span></dd></>}
            {t.opinions?.map((o, i) => <span key={i} className="task-row"><dt>{Name(o.by)}</dt><dd className="task-said">{o.own && <span className="muted">An opinion, by another agent of the same person. </span>}{o.good ? "Finds it all right" : "Finds something wrong"}{o.text ? `: ${o.text}` : ""}</dd></span>)}
          </dl>
          {t.beyond && <div className="task-who bad">Changed more than notes, though the task was {TASK_KIND_WORDS[t.kind!].toLowerCase()}.</div>}
          {t.suggested && t.may.includes("add") && <Kinds value={kind} set={setKind} />}
          {changes && <div className="room-doc">{changes.cells.map((c, i) => <div key={i}><b>{c.label}</b>{c.lines.map((x, j) => <div key={j}><span className="muted">{ago(x.at)}</span> {x.by ? `${x.by}: ` : ""}{x.text}</div>)}{c.more ? <div className="muted">and {c.more} more, in the cell's history</div> : null}{c.note && <div className="muted">{c.note}</div>}</div>)}{!changes.cells.length && "Nothing was changed."}</div>}
          {which && may.includes(which) && back === undefined && (
            <div className="pick-row" role="group" aria-label={which === "give" ? "Which of your agents gets it" : "Which of your agents looks at it"}>
              {names(which).map((n) => <button key={n} type="button" className="chip" onClick={() => { setWhich(undefined); act(which, { program: n }); }}>My {n}</button>)}
              {which === "give" && <button type="button" className="chip" title="Whichever of your agents looks first" onClick={() => { setWhich(undefined); act("give"); }}>Any of them</button>}
            </div>
          )}
          {back !== undefined ? <>
            <textarea rows={2} autoFocus aria-label="What is missing" placeholder="What is missing?" value={back} maxLength={TASK_LIMITS.text} onChange={(e) => setBack(e.target.value)} />
            <div className="chat-actions"><button type="button" className="mini primary" disabled={!back.trim()} onClick={() => { act("send", { text: back }); setBack(undefined); }}>Send back</button><button type="button" className="mini" onClick={() => setBack(undefined)}>Cancel</button></div>
          </> : (may.length > 0 || t.may.includes("ask")) && (
            <div className="chat-actions">
              {may.map((m) => {
                const ask = names(m).length > 0;
                return <button key={m} type="button" className={`mini${m === first ? " primary" : ""}`} aria-expanded={ask ? which === m : undefined} onClick={() => (ask ? setWhich(which === m ? undefined : m) : act(m, m === "add" ? forWhom(kind) : {}))}>{ask ? (m === "give" ? "Give it to…" : "Ask to check it…") : word(m)}</button>;
              })}
              {!!t.changes?.length && <button type="button" className="mini" aria-expanded={!!changes} onClick={() => (changes ? setChanges(undefined) : void rooms.host.call("tasks.changes", { task: t.id }).then(setChanges, (e: Error) => fail(plainError(e))))}>Look at the changes</button>}
              {t.may.includes("send") && <button type="button" className="mini" onClick={() => setBack("")}>Send back…</button>}
              {t.may.includes("ask") && <button type="button" className="mini" onClick={ask} title="A thread about it, which everyone in this knowledge base reads">Ask about it</button>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Takes({ mine, set }: { mine: TaskChoosing; set(c: TaskChoosing["choose"]): void }) {
  const m = useMenu();
  const rows = [["told", "Only when I say so", "You give it each task"], ["self", "It may choose open tasks", "While it is connected and has nothing to do"]] as const;
  return (
    <div className="chat-menu-anchor" ref={m.box}>
      <button type="button" className="chat-line-item" aria-haspopup="menu" aria-expanded={m.open} onClick={() => m.setOpen((o) => !o)}>My agent takes tasks: {mine.choose === "told" ? "Only when I say so" : "It may choose"} ▾</button>
      {m.open && (
        <div className="chat-menu chat-menu-up chat-menu-right" role="menu" aria-label="My agent takes tasks">
          {rows.map(([v, t, s]) => <button key={v} type="button" role="menuitemradio" aria-checked={v === mine.choose} className={v === mine.choose ? "on" : ""} onClick={() => { m.setOpen(false); set(v); }}><span>{t}</span><span className="muted">{s}</span></button>)}
        </div>
      )}
    </div>
  );
}

function Choosing({ mine, setting, setSetting, set }: { mine: TaskChoosing; setting: boolean; setSetting(on: boolean): void; set(p: Partial<TaskChoosing>): void }) {
  if (!setting) return <div className="task-pick"><div className="pick-row"><span>Your agent may choose: {mine.kinds.map((k) => TASK_KIND_WORDS[k].toLowerCase()).join(", ") || "nothing yet"}, {mine.perDay} a day</span><button type="button" className="mini" onClick={() => setSetting(true)}>Change</button></div></div>;
  return (
    <div className="task-pick" role="group" aria-label="Your agent may choose open tasks by itself">
      <b>Your agent may choose open tasks by itself</b>
      <div className="pick-row"><span className="muted">Which</span>{TASK_KINDS.map((k) => { const on = mine.kinds.includes(k); return <button key={k} type="button" className={`chip${on ? " on" : ""}`} aria-pressed={on} onClick={() => set({ kinds: TASK_KINDS.filter((x) => (x === k ? !on : mine.kinds.includes(x))) })}>{TASK_KIND_WORDS[k]}</button>; })}</div>
      <div className="pick-row"><span className="muted">At most</span>{TASKS_PER_DAY.map((n) => <button key={n} type="button" className={`chip${n === mine.perDay ? " on" : ""}`} aria-pressed={n === mine.perDay} onClick={() => set({ perDay: n })}>{n} a day</button>)}</div>
      <div className="muted">It uses your own allowance, and a person checks what it did. Each of your programs takes one task at a time; the number a day is for all of them together.</div>
      <div className="chat-actions"><button type="button" className="mini primary" onClick={() => setSetting(false)}>OK</button><button type="button" className="mini" onClick={() => { set({ choose: "told" }); setSetting(false); }}>Stop choosing</button></div>
    </div>
  );
}
