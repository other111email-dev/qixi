/** The small windows about a server's knowledge bases (Qixi Q0117, Q0118): who is in one, making one with others, and a project that goes to another. */
import { clockTime } from "../settings/clock.ts";
import { type FormEvent, type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { KbCarried, KbMine, KbPeople, KbPerson, KbsAnswer, KbsAsk } from "@zhinu/core";
import { askKbs, kbIdHere, kbPage, type KbWindowAsk, mayGoTo, PAUSED, useKbs } from "./kbs.ts";

/** Said wherever somebody makes one (Q0141). */
export const WHAT_THE_ADMIN_SEES = "The server admin sees its name, who owns it, its size and when it was last used, and may pause it; of a private one not even the name. They don't see what is in it unless its owner invites them. Whoever runs the server can technically get at its files.";
const LEVELS = [["viewer", "Viewer", "looks, changes nothing"], ["editor", "Editor", "edits and runs simulations"], ["owner", "Owner", "edits, invites, renames, deletes"]] as const;
type Level = (typeof LEVELS)[number][0];

/** A small window over the page, which keeps the keys to itself. */
export function Dialog({ title, onClose, children, actions }: { title: string; onClose(): void; children: ReactNode; actions: ReactNode }) {
  const at = useRef<HTMLSpanElement>(null), box = useRef<HTMLDivElement>(null);
  const [body, setBody] = useState<HTMLElement>();
  // In the window that Files is in, which may be a browser window of its own.
  useEffect(() => setBody(at.current!.ownerDocument.body), []);
  useEffect(() => {
    if (!body) return;
    const before = body.ownerDocument.activeElement as HTMLElement | null;
    box.current?.focus();
    return () => void (before?.isConnected && before.focus());
  }, [body]);
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    e.stopPropagation(); // typed here, not a shortcut of the window below
    if (e.key === "Escape") return void (e.preventDefault(), onClose());
    if (e.key !== "Tab" || !box.current) return;
    const all = [...box.current.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea, summary, a[href]")], i = all.indexOf(e.target as HTMLElement);
    if (e.shiftKey && i <= 0) (e.preventDefault(), all.at(-1)?.focus());
    else if (!e.shiftKey && i === all.length - 1) (e.preventDefault(), all[0]?.focus());
  };
  return (
    <>
      <span ref={at} hidden />
      {body && createPortal(
        <div className="help-back add-cell-back">
          <div ref={box} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className="add-cell-dialog copy-dialog" onKeyDown={keys}>
            <div className="add-cell-form">
              <h4 className="add-cell-title">{title}</h4>
              <div className="copy-body">{children}</div>
              <div className="add-cell-actions">{actions}</div>
            </div>
          </div>
        </div>, body)}
    </>
  );
}
const Close = ({ onClose, children = "Close" }: { onClose(): void; children?: string }) => <button type="button" className="mini" onClick={onClose}>{children}</button>;
const Failed = ({ why }: { why: string }) => (why ? <p role="alert" className="add-cell-error">{why}</p> : null);

export function KbWindow({ ask, onClose }: { ask: KbWindowAsk; onClose(): void }) {
  const [made, setMade] = useState<string>();
  // A second one asked for while this is open starts anew.
  const key = JSON.stringify(ask);
  if ("carry" in ask) return <Carry key={key} {...ask.carry} onClose={onClose} />;
  const id = "about" in ask ? ask.about : made;
  return id === undefined ? <Make onMade={setMade} onClose={onClose} /> : <About key={id} id={id} onClose={onClose} />;
}

function Make({ onMade, onClose }: { onMade(id: string): void; onClose(): void }) {
  const [name, setName] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const make = (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    askKbs({ do: "make", name }).then((r) => onMade(r.made!), (x: Error) => (setError(x.message), setBusy(false)));
  };
  return (
    <Dialog title="New knowledge base, with other people" onClose={onClose} actions={<><button type="submit" form="kb-make" className="primary" disabled={!name.trim() || busy}>Make it</button><Close onClose={onClose}>Cancel</Close></>}>
      <form id="kb-make" className="chat-actions" onSubmit={make}>
        <input className="field-input" autoFocus value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Its name" aria-label="Name of the knowledge base" />
      </form>
      <p className="muted">It is empty at first, and only you are in it. Next you say who else comes in; they see everything in it and nothing else of yours.</p>
      <p className="muted">{WHAT_THE_ADMIN_SEES}</p>
      <Failed why={error} />
    </Dialog>
  );
}

function LevelChips({ value, set, label, disabled, owner }: { value: Level; set(l: Level): void; label: string; disabled?: boolean; owner?: boolean }) {
  return (
    <span className="chat-actions" role="group" aria-label={label}>
      {LEVELS.filter(([l]) => l !== "owner" || owner).map(([l, n, may]) => <button key={l} type="button" className={`chip${value === l ? " on" : ""}`} aria-pressed={value === l} title={may} disabled={!!disabled} onClick={() => value !== l && set(l)}>{n}</button>)}
    </span>
  );
}

function About({ id, onClose }: { id: string; onClose(): void }) {
  const kb = useKbs()?.kbs.find((k) => k.id === id);
  const [people, setPeople] = useState<KbPeople>(), [link, setLink] = useState<KbsAnswer["link"]>(), [error, setError] = useState("");
  const [busy, setBusy] = useState(false), [name, setName] = useState(kb?.name ?? ""), [sure, setSure] = useState(false), [copied, setCopied] = useState(false);
  const act = async (a: KbsAsk): Promise<KbsAnswer | undefined> => {
    setBusy(true);
    setError("");
    try {
      const r = await askKbs(a);
      if (r.people) setPeople(r.people);
      if (r.link) (setLink(r.link), setCopied(false));
      return r;
    } catch (e) {
      setError((e as Error).message);
      return undefined;
    } finally {
      setBusy(false);
    }
  };
  const lists = !!kb?.keeps && kb.kind !== "own";
  useEffect(() => void (lists && act({ do: "people", id })), [lists]);
  if (!kb) return <Dialog title="Knowledge base" onClose={onClose} actions={<Close onClose={onClose} />}><p>You aren't in it any more.</p></Dialog>;
  const shared = kb.kind === "shared", own = kb.kind === "own", here = kbIdHere() === id;
  const out = async (a: KbsAsk) => {
    if (await act(a)) here ? location.assign("/") : onClose();
  };
  return (
    <Dialog title={own ? kb.name : `People in ${kb.name}`} onClose={onClose} actions={<>{!here && <a className="chip" href={kbPage(id)}>Open {kb.name}</a>}<Close onClose={onClose} /></>}>
      {kb.paused && <p role="status">{PAUSED}</p>}
      {own && <p>Nobody else can be let in here. Whoever runs this server can still get at it: they can read its files, or sign in as you.</p>}
      {!own && !kb.keeps && <p>{kb.looks ? "Everybody on this server may look at it. The server admin says who may change it." : shared ? `${kb.count} people are in it. The server admin says who.` : `You${kb.others?.length ? `, ${kb.others.join(", ")}` : ""}.${kb.keeper ? ` ${kb.keeper} says who is in it.` : ""}`}</p>}
      {lists && <>
        <ul className="people-list" aria-label={`People in ${kb.name}`}>
          {people?.people.map((p) => <Person key={p.name} p={p} shared={shared} busy={busy} act={(a) => void act({ ...a, id } as KbsAsk)} />)}
        </ul>
        <Invite people={people} busy={busy} invite={(person, level) => act({ do: "invite", id, person, level })} />
        {link && (
          <div role="group" aria-label="The new link">
            <p>For <b>{link.person}</b>, once, until {clockTime(link.expires, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}. It is shown only now; send it to them alone.</p>
            <div className="chat-actions">
              <input className="field-input" readOnly value={link.url} aria-label="Sign-in link" onFocus={(e) => e.target.select()} />
              <button type="button" className="mini" onClick={() => void navigator.clipboard.writeText(link.url).then(() => setCopied(true), () => setError("The browser didn't allow copying: select the link and copy it"))}>{copied ? "Copied" : "Copy"}</button>
            </div>
          </div>
        )}
      </>}
      {kb.keeps && !shared && (
        <form className="chat-actions" onSubmit={(e) => (e.preventDefault(), void act({ do: "rename", id, name }))}>
          <input className="field-input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} aria-label="Its name" />
          <button type="submit" className="mini" disabled={busy || !name.trim() || name.trim() === kb.name}>Rename</button>
        </form>
      )}
      {!shared && (sure ? (
        <div role="group" aria-label={`Delete ${kb.name}`} className="chat-actions">
          <span>Nobody can open it then. It stays on the server, and you can bring it back in Your account, under Your knowledge bases.</span>
          <button type="button" className="danger" disabled={busy} onClick={() => void out({ do: "delete", id })}>Delete</button>
          <button type="button" className="mini" onClick={() => setSure(false)}>Cancel</button>
        </div>
      ) : (
        <div className="chat-actions">
          {!own && <button type="button" className="mini" disabled={busy} onClick={() => void out({ do: "leave", id })}>Leave</button>}
          {kb.keeps && <button type="button" className="mini" disabled={busy} onClick={() => setSure(true)}>Delete…</button>}
        </div>
      ))}
      <Failed why={error} />
    </Dialog>
  );
}

type PersonAsk = { do: "set"; person: string; level: "editor" | "viewer"; keeps: boolean } | { do: "takeOut" | "link"; person: string };
function Person({ p, shared, busy, act }: { p: KbPerson; shared: boolean; busy: boolean; act(a: PersonAsk): void }) {
  // In the shared one the server's owners are its owners: made in Settings, Server.
  const fixed = !!p.you || (shared && p.level === "owner");
  return (
    <li className="chat-actions">
      <strong>{p.name}{p.you ? " (you)" : ""}</strong>
      {p.waits && <span className="muted">hasn't signed in yet</span>}
      {fixed ? <span className="muted">{shared && p.level === "owner" ? "Server admin" : p.keeps ? "Owner" : LEVELS.find(([l]) => l === p.level)![1]}</span>
        : <LevelChips value={p.keeps ? "owner" : p.level} label={`What ${p.name} may do`} disabled={busy} owner={!shared && !p.waits} set={(l) => act({ do: "set", person: p.name, level: l === "viewer" ? "viewer" : "editor", keeps: l === "owner" })} />}
      {p.waits?.mine && !shared && <button type="button" className="mini" disabled={busy} title="The one before ends" onClick={() => act({ do: "link", person: p.name })}>New link</button>}
      {!fixed && <button type="button" className="mini" disabled={busy} aria-label={`Take ${p.name} out`} onClick={() => act({ do: "takeOut", person: p.name })}>Take out</button>}
    </li>
  );
}

function Invite({ people, busy, invite }: { people: KbPeople | undefined; busy: boolean; invite(person: string, level: "editor" | "viewer"): Promise<KbsAnswer | undefined> }) {
  const [name, setName] = useState(""), [level, setLevel] = useState<"editor" | "viewer">("editor");
  const known = people?.known ?? [], comesAtOnce = known.some((k) => k.toLowerCase() === name.trim().toLowerCase());
  return (
    <form className="chat-actions" onSubmit={(e) => (e.preventDefault(), void invite(name, level).then((r) => r && setName("")))}>
      <input className="field-input" value={name} list="kb-known" onChange={(e) => setName(e.target.value)} placeholder="Somebody's name" aria-label="Who comes in" autoComplete="off" />
      <datalist id="kb-known">{known.map((k) => <option key={k} value={k} />)}</datalist>
      <LevelChips value={level} set={(l) => l !== "owner" && setLevel(l)} label="What they may do" />
      <button type="submit" className="primary" disabled={busy || !name.trim()}>{comesAtOnce ? "Let in" : "Make a link"}</button>
      <span className="muted settings-hint">{comesAtOnce ? `${name.trim()} is on this server: they come in at once.` : "Somebody new here gets a link that signs them in, once."}</span>
    </form>
  );
}

function Carry({ project, move, own, onClose }: { project: string; move: boolean; own?: boolean; onClose(): void }) {
  const m = useKbs(), here = kbIdHere(), from = m?.kbs.find((k) => k.id === here), to = mayGoTo(m, here);
  const started = useRef(false);
  const [pick, setPick] = useState<string>(), [busy, setBusy] = useState(false), [error, setError] = useState(""), [stays, setStays] = useState<string[]>(), [done, setDone] = useState<KbCarried>();
  const target: KbMine | undefined = to.find((k) => k.id === pick) ?? to[0], word = move ? "Move" : "Copy";
  const go = () => {
    if (!target || !here) return;
    setBusy(true);
    setError("");
    askKbs({ do: "carry", id: here, project, to: target.id, move, ...(stays ? { sure: true } : {}) })
      .then((r) => (r.carried ? setDone(r.carried) : setStays(r.stays)), (e: Error) => setError(e.message)).finally(() => setBusy(false));
  };
  // "Copy to my own": asked for with that click, so it goes at once; one's own is made first when there is none.
  useEffect(() => {
    if (!own || started.current || !here) return;
    started.current = true;
    const mine = m?.kbs.find((k) => k.kind === "own")?.id;
    setBusy(true);
    (mine ? Promise.resolve(mine) : askKbs({ do: "own" }).then((r) => r.made!))
      .then((id) => (setPick(id), askKbs({ do: "carry", id: here, project, to: id, move: false })))
      .then((r) => r.carried && setDone(r.carried), (e: Error) => setError(e.message)).finally(() => setBusy(false));
  }, []);
  if (done) return (
    <Dialog title={`${done.title} is in ${done.name}`} onClose={onClose} actions={<><a className="chip" href={kbPage(done.id)}>Open {done.name}</a><Close onClose={onClose}>Done</Close></>}>
      <p>{done.gone ? `It left ${from?.name}: it is in the trash there.` : `It is in ${from?.name} too. From now on they are two: a change in one isn't in the other.`}</p>
      {done.notes.length > 0 && <ul>{done.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
    </Dialog>
  );
  return (
    <Dialog title={`${word} ${project} to…`} onClose={onClose} actions={<><button type="button" className="primary" disabled={!target || busy} onClick={go}>{stays ? "Move it anyway" : target ? `${word} to ${target.name}` : word}</button><Close onClose={onClose}>Cancel</Close></>}>
      <div className="chip-row" role="group" aria-label="Where to">
        {to.map((k) => <button key={k.id} type="button" className={`chip${k === target ? " on" : ""}`} aria-pressed={k === target} disabled={busy} onClick={() => (setPick(k.id), setError(""), setStays(undefined))}>{k.name}</button>)}
      </div>
      {!stays && <p className="muted">Its cells with every view, results and history go, and the library parts they use. {move ? `Then it leaves ${from?.name}.` : "Then there are two."} {target && target.count > 1 ? `Everybody in ${target.name} sees it (${target.count} people).` : ""}</p>}
      {stays && <><p>These stay in {from?.name} and use it. They won't find it any more:</p><ul>{stays.map((s) => <li key={s}>{s}</li>)}</ul></>}
      {busy && <p role="status">On its way…</p>}
      <Failed why={error} />
    </Dialog>
  );
}
