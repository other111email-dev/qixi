/**
 * Settings, Server (Q0082, batch 49 items 11 and 12), in both apps, for the owners of a Qixi where people
 * sign in: what needs a look, the people and which server AI each may use, the server's AIs with their keys and limits,
 * what runs now, and the machine. Every change is one session command a page makes; agents only read (server_status).
 */
import { said } from "@zhinu/core/words";
import { clockTime } from "./clock.ts";
import { type AccessLevel, type AccessLink, type AccessList, type AccessMe, AI_SPAN_NAMES, AI_SPANS, aiAmount, type AiKeyInfo, type AiLimits, type AiModelInfo, type AiOffered, type AiPersonInfo, type AiState, type AiWhere, kbPrefix, parseAiAmount, type ServerLook, type ServerState } from "@zhinu/core";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { UseBar } from "../chat/AiPicker.tsx";
import { lazyPanel } from "../lazy-panel.tsx";
import { accountText } from "./account-text.ts";
import { limitText } from "./ai-amounts.ts";
import { Asking } from "./Asking.tsx";
import { size } from "./Backups.tsx";
import { DiscordHere } from "./Discord.tsx";
import { KbsOnServer } from "./KbsOnServer.tsx";
import { inviteMessage } from "./invite-message.ts";
import { settingsSection } from "./model.ts";
import { linkUrl } from "./People.tsx";
import type { SettingsClient } from "./sections.tsx";

const REFRESH_MS = 5000;
/** Loaded when a link is made. */
const SignInCode = lazyPanel(() => import("./SignInCode.tsx"), "SignInCode", null);
const LEVELS: [AccessLevel, string][] = [["editor", "Editor"], ["viewer", "Viewer"], ["owner", "Server admin"]];
const time = (iso: string) => clockTime(iso, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
/** When a device was last seen is written once a day. */
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
const since = (iso: string) => {
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  return s < 60 ? `${s} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`;
};

const hm = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
/** The server's midnight on this reader's clock, when that is another time. */
const midnightHere = (iso: string) => (hm(new Date(iso)) === "00:00" ? "" : `, ${hm(new Date(iso))} for you: its clock is set to another time zone`);


interface All {
  server: ServerState;
  ai: AiState;
  access: AccessList;
}
/** A question the server asks before it takes the last limit of an AI away; for one picked for a person it keeps the question itself (`waiting`). */
interface Ask {
  text: string;
  yes(): Promise<unknown>;
}

export function ServerSection({ client, me, toast }: { client: SettingsClient; me: AccessMe; toast(text: string): void }) {
  const [all, setAll] = useState<All>();
  const [error, setError] = useState("");
  const [asks, setAsks] = useState<Ask[]>([]);
  const [open, setOpen] = useState<string>();
  const [inviting, setInviting] = useState(false);
  const [form, setForm] = useState<AiModelInfo | "new">();
  const [leaving, setLeaving] = useState<string>();
  const load = useCallback(async () => {
    try {
      const [server, ai, access] = await Promise.all([client.call("server.state", {}), client.call("ai.state", {}), client.call("access.list", {})]);
      setAll({ server, ai, access });
    } catch (e) {
      setError((e as Error).message);
    }
  }, [client]);
  useEffect(() => {
    void load();
    const t = setInterval(() => document.visibilityState === "visible" && void load(), REFRESH_MS);
    const off = client.on("ai", () => void load());
    return () => {
      clearInterval(t);
      off();
    };
  }, [client, load]);
  const act = async (p: Promise<unknown>): Promise<boolean> => {
    try {
      await p;
      setError("");
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      void load();
    }
  };
  /** Give or take a model; when the server asks first, the question is shown. */
  const allow = async (person: string, model: string, may: boolean, sure = false) => void (await client.call("ai.person", { person, model, may, ...(sure ? { sure: true as const } : {}) }));
  const asked = async (call: (sure: { sure?: true }) => Promise<{ ask?: string }>) => {
    const r = await call({});
    if (r.ask) setAsks((l) => [...l.filter((x) => x.text !== r.ask), { text: r.ask!, yes: () => call({ sure: true }) }]);
  };
  if (!all) return error ? <p className="error" role="alert">{error}</p> : <p className="muted">Loading…</p>;
  const { server, ai, access } = all, m = server.machine, accounts = access.accounts ?? [];
  return (
    <div className="server-page">
      {error && <p className="error" role="alert">{error}</p>}
      {server.look.map((l, i) => <Look key={i} l={l} client={client} act={act} toast={toast} />)}
      {asks.map((a, i) => (
        <div key={i} className="server-look" role="alertdialog" aria-label="Without a limit?">
          <span>{a.text}</span>
          <span className="chat-actions">
            <button type="button" className="mini" onClick={() => void act(a.yes()).then(() => setAsks((l) => l.filter((x) => x !== a)))}>Yes, without a limit</button>
            <button type="button" className="mini" onClick={() => setAsks((l) => l.filter((x) => x !== a))}>No</button>
          </span>
        </div>
      ))}

      <div className="server-head"><h4>People</h4><button type="button" className="primary" onClick={() => setInviting(true)}>Invite someone…</button></div>
      {inviting && <Invite client={client} invites={access.invites} ai={ai} me={me} act={act} allow={allow} close={() => setInviting(false)} toast={toast} />}
      {access.asking && <Asking me={access.devices.find((d) => d.current)?.person} asking={access.asking} client={client} act={act} toast={toast} />}
      {access.bringing !== undefined && (
        <div className="chat-actions">
          <button type="button" className={`chip${access.bringing ? " on" : ""}`} aria-pressed={access.bringing} onClick={() => void act(client.call("access.bringing", { on: !access.bringing }))}>People may bring others</button>
          <span className="muted">{access.bringing ? "On: anybody here can invite somebody new to a knowledge base of theirs. They don't come into Global." : "Off: only server admins bring somebody new. Who is here stays, and people can still let each other in."}</span>
        </div>
      )}
      <ul className="server-list" aria-label="People">
        {access.people.map((p) => {
          const own = ai.people.find((x) => x.name === p.name), here = server.people.find((x) => x.name === p.name);
          const nowhere = !access.devices.some((d) => d.person === p.name) && !access.invites.some((i) => i.person === p.name) && !accounts.some((a) => a.person === p.name), waiting = own?.waiting ?? [];
          const mine = p.name === me.person, owner = p.level === "owner", shown = open === p.name;
          const names = ai.models.filter((x) => own?.may.includes(x.id)).map((x) => x.name);
          const top = Object.values(own?.use ?? {}).filter((u) => u.part || u.full).sort((a, b) => (b.full ? 2 : b.part!.of) - (a.full ? 2 : a.part!.of))[0];
          return (
            <li key={p.name}>
              <div className="server-line">
                <span className="server-name" title={here?.here ? "Here now" : here?.lastSeen ? `Last seen ${day(here.lastSeen)}` : "Not signed in"}><span className={`server-dot${here?.here ? " in" : ""}`} role="img" aria-label={here?.here ? "here now" : "not here"} />{p.name}{mine && <span className="muted"> (you)</span>}</span>
                {mine ? <span>Server admin</span> : p.guest ? <span className="muted" title="Somebody here brought them to a knowledge base of theirs. They don't see Global. To let them in: Your account, Global, People…">Not in Global</span> : <select aria-label={`Permissions of ${p.name}`} value={p.level} onChange={(e) => void act(client.call("access.setLevel", { person: p.name, level: e.target.value as AccessLevel }))}>{LEVELS.map(([l, n]) => <option key={l} value={l}>{n}</option>)}</select>}
                <span>Server AI: <button type="button" className="mini" aria-expanded={shown} aria-label={`What ${p.name} can use`} onClick={() => setOpen(shown ? undefined : p.name)}>{owner ? "All" : names.join(", ") || (waiting.length ? "None yet" : "None")} {shown ? "▴" : "▾"}</button></span>
                {owner ? <span className="muted">no limit</span> : ai.off ? <span className="muted">off</span> : top && <UseBar use={top} words />}
                {!mine && <button type="button" className="mini server-end" aria-label={`${nowhere ? "Remove" : "Sign out"} ${p.name}`} onClick={() => setLeaving(p.name)}>{nowhere ? "Remove…" : "Sign out…"}</button>}
              </div>
              {!owner && waiting.map((q) => (
                <div key={q.model} className="server-look" role="alertdialog" aria-label="Without a limit?">
                  <span>{q.ask} <strong>Until you answer, {p.name} can't use it.</strong></span>
                  <span className="chat-actions">
                    <button type="button" className="mini" onClick={() => void act(allow(p.name, q.model, true, true))}>{/has no limit/.test(q.ask) ? "Yes, without a limit" : "Yes"}</button>
                    <button type="button" className="mini" onClick={() => void act(allow(p.name, q.model, false))}>No</button>
                  </span>
                </div>
              ))}
              {leaving === p.name && (
                <div className="server-open" role="alertdialog" aria-label={`${nowhere ? "Remove" : "Sign out"} ${p.name}?`}>
                  {!nowhere && <p><strong>Sign out everywhere:</strong> {p.name} needs a new link to come back, and the programs they connected need a new key. Their server AI and limits stay for then.</p>}
                  <p><strong>Remove:</strong> {nowhere ? "takes" : "also takes"} {p.name} off this list, with their server AI, limits and a key of theirs kept here, and stops what they have running. Their designs stay; their chats stay on the disk, and nobody opens them here again.</p>
                  <div className="chat-actions">
                    {!nowhere && <button type="button" className="mini" onClick={() => void act(client.call("access.signOutPerson", { person: p.name })).then(() => setLeaving(undefined))}>Sign out everywhere</button>}
                    <button type="button" className="mini" onClick={() => void act(client.call("access.removePerson", { person: p.name })).then(() => setLeaving(undefined))}>Remove {p.name}</button>
                    <button type="button" className="mini" onClick={() => setLeaving(undefined)}>Cancel</button>
                  </div>
                </div>
              )}
              {shown && <PersonRow person={p.name} owner={owner} own={own} ai={ai} access={access} client={client} act={act} allow={allow} asked={asked} />}
            </li>
          );
        })}
      </ul>
      <p className="muted settings-hint">Anyone can always use their own AI, or none. That is their choice and isn't counted here.</p>
      {kbPrefix() && <KbsOnServer />}

      <div className="server-head"><h4>Server AI</h4>{!ai.off && ai.models.length > 0 && <button type="button" className="mini" onClick={() => void act(client.call("ai.off", { off: true }))}>Turn off for everyone but me</button>}</div>
      {ai.models.length > 0 && (
        <>
          <ul className="server-list" aria-label="Server AI">
            {ai.models.map((x) => {
              const key = ai.keys.find((k) => k.id === x.key);
              const save = (limits: AiLimits, everyone: number | undefined) => act(asked((sure) => client.call("ai.model.limits", { id: x.id, limits, everyone: everyone ?? null, ...sure })));
              return (
                <li key={x.id}>
                  <div className="server-line">
                    <span className="server-name"><strong>{x.name}</strong> <span className="muted">{x.where === "local" ? `Local, ${x.model}` : x.where === "anthropic" ? `Anthropic API, ${x.model}` : `${key?.name ?? "A service"}, ${x.model}`}</span></span>
                    <button type="button" className="mini server-end" aria-label={`Edit ${x.name}`} onClick={() => setForm(x)}>Edit…</button>
                  </div>
                  <div className="server-limits">
                    {AI_SPANS.map((s) => <LimitBox key={s} name={AI_SPAN_NAMES[s]} label={`${x.name}, ${AI_SPAN_NAMES[s]}`} unit={x.unit} value={x.limits[s]} hint="none" set={(n) => save(put(x.limits, s, n), x.everyone)} />)}
                    <LimitBox name="Everyone, a month" label={`${x.name}, everyone a month`} unit={x.unit} value={x.everyone} hint="none" set={(n) => save(x.limits, n)} />
                    <span className="muted">Used by everyone this month: {x.unit === "$" ? "about " : ""}{aiAmount(x.used, x.unit)}{x.unit === "$" ? "" : " tokens"}</span>
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="muted settings-hint">The first four are for each person, unless you give someone their own; an empty box is no limit. $ is worked out from the tokens used and the prices you entered, so it is about right, not exact. Set a spending limit at the provider too. Days, weeks and months start at midnight on the server{midnightHere(m.midnight)}.</p>
        </>
      )}
      {!ai.models.length && <p className="muted">None yet. Add a model, then say who may use it. Without one, people can still bring their own AI.</p>}
      {!form && <div className="chat-actions"><button type="button" className="mini" onClick={() => setForm("new")}>Add a model…</button></div>}
      {form && <ModelForm key={form === "new" ? "new" : form.id} client={client} ai={ai} model={form === "new" ? undefined : form} close={() => (setForm(undefined), void load())} reload={load} />}
      {ai.keys.length > 0 && <Keys ai={ai} client={client} act={act} />}

      <h4>Running now</h4>
      {!server.work.length && <p className="muted">Nothing.</p>}
      {server.work.length > 0 && (
        <ul className="server-list" aria-label="Running now">
          {server.work.map((w) => (
            <li key={w.id} className="server-line"><span className="server-name">{w.who ?? "Qixi"}</span><span>{w.what}{w.kind === "live" ? ", live run" : ""}</span><span className="muted">{w.since && since(w.since)}</span><button type="button" className="mini server-end" aria-label={`Stop ${w.what}`} onClick={() => void act(client.call("server.stop", { id: w.id }))}>Stop</button></li>
          ))}
        </ul>
      )}

      <DiscordHere client={client} />
      <h4>This machine</h4>
      <dl className="server-facts">
        {m.disk && <div><dt>Disk</dt><dd>{size(m.disk.free)} free</dd></div>}
        <div><dt>Memory</dt><dd>{size(m.memory.total - m.memory.free)} of {size(m.memory.total)} used</dd></div>
        {m.kb !== undefined && <div><dt>Knowledge base</dt><dd>{size(m.kb)}</dd></div>}
        {m.backup && <div><dt>Last good backup</dt><dd>{m.backup.lastGood ? time(m.backup.lastGood) : "none"}</dd></div>}
        <div><dt>Qixi</dt><dd>{m.version}</dd></div>
      </dl>
      {m.backup && <div className="chat-actions"><button type="button" className="mini" onClick={() => settingsSection.ask("backups")}>Backups…</button></div>}
    </div>
  );
}

type Act = (p: Promise<unknown>) => Promise<boolean>;

/** Niulang with Motion, even where Motion was turned off once: the examples that move need it. Says what is on now. */
async function niulangOn(client: SettingsClient, toast: (text: string) => void) {
  const said: string[] = [];
  for (const id of ["niulang", "niulang-motion"]) {
    const r = await client.call("features.set", { id, on: true });
    if (r.changed.length) said.push(r.message);
  }
  toast(said.join(" ") || "Niulang is on already.");
}

function Look({ l, client, act, toast }: { l: ServerLook; client: SettingsClient; act: Act; toast(text: string): void }) {
  const button = l.raise && l.person && l.model ? { name: "Give more for today", run: () => client.call("ai.more", { person: l.person!, model: l.model! }) }
    : l.kind === "off" ? { name: "Turn it on again", run: () => client.call("ai.off", { off: false }) }
    : l.kind === "niulang" ? { name: "Turn Niulang on", run: () => niulangOn(client, toast) }
    : undefined;
  return (
    <div className="server-look" role="group" aria-label="Needs a look">
      <strong>Needs a look</strong> <span>{l.text}</span>
      {button && <button type="button" className="mini" onClick={() => void act(button.run())}>{button.name}</button>}
      {l.kind === "backup" && <button type="button" className="mini" onClick={() => settingsSection.ask("backups")}>Backups…</button>}
    </div>
  );
}

const put = (l: AiLimits, s: keyof AiLimits, n: number | undefined): AiLimits => {
  const { [s]: _old, ...rest } = l;
  return n === undefined ? rest : { ...rest, [s]: n };
};

/** One limit: typed, then kept with Enter or when it is left. What isn't a number stays, marked. */
function LimitBox({ name, label, unit, value, hint, disabled, set }: { name: string; label: string; unit: "$" | "tokens"; value: number | undefined; hint: string; disabled?: boolean; set(n: number | undefined): void }) {
  const [text, setText] = useState<string>();
  const shown = text ?? limitText(value, unit), wrong = text !== undefined && Number.isNaN(parseAiAmount(text, unit));
  const done = () => {
    if (text === undefined || wrong) return;
    const n = parseAiAmount(text, unit);
    setText(undefined);
    if (n !== value) set(n);
  };
  return (
    <label className="server-box">
      <span>{name}</span>
      <span>{unit === "$" && "$"}<input className="field-input server-limit" aria-label={`${label}, ${unit === "$" ? "in dollars" : "in tokens"}`} aria-invalid={wrong} placeholder={hint} disabled={disabled} value={shown} onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => e.key === "Enter" && done()} />{unit === "tokens" && " tokens"}</span>
      {wrong && <span role="alert">{unit === "$" ? "Write 1000, 2 or 0.50" : "Write 1500000, 500k or 2M"}</span>}
    </label>
  );
}

function PersonRow({ person, owner, own, ai, access, client, act, allow, asked }: { person: string; owner: boolean; own: AiPersonInfo | undefined; ai: AiState; access: AccessList; client: SettingsClient; act: Act; allow(person: string, model: string, may: boolean): Promise<void>; asked(call: (sure: { sure?: true }) => Promise<{ ask?: string }>): Promise<void> }) {
  const devices = access.devices.filter((d) => d.person === person), links = access.invites.filter((i) => i.person === person);
  return (
    <div className="server-open">
      {owner ? <p className="muted">A server admin may use every server AI, without a limit.</p> : !ai.models.length ? <p className="muted">There is no server AI yet: add a model below.</p> : (
        <>
          <strong>What {person} can use, and {person}'s own limits</strong> <span className="muted">· an empty box shows everyone's limit</span>
          {ai.models.map((m) => {
            const on = !!own?.may.includes(m.id), limits = own?.own[m.id] ?? {}, use = own?.use[m.id];
            return (
              <div key={m.id} className="server-limits">
                <button type="button" className={`chip${on ? " on" : ""}`} aria-pressed={on} onClick={() => void act(allow(person, m.id, !on))}>{m.name}</button>
                {on && AI_SPANS.map((s) => <LimitBox key={s} name={said(AI_SPAN_NAMES[s])} label={`${person}, ${m.name}, ${said(AI_SPAN_NAMES[s])}`} unit={m.unit} value={limits[s]} hint={limitText(m.limits[s], m.unit) || "none"} set={(n) => void act(asked((sure) => client.call("ai.person", { person, model: m.id, limits: put(limits, s, n), ...sure })))} />)}
                {on && use && <span className="muted">Used today: {use.unit === "$" ? "about " : ""}{aiAmount(use.amount.day, use.unit)}{use.unit === "$" ? "" : " tokens"}</span>}
              </div>
            );
          })}
        </>
      )}
      <ul className="people-list" aria-label={`Where ${person} is signed in`}>
        {devices.map((d) => (
          <li key={d.id} className="chat-actions">
            <span>{d.label}{d.program ? ", a program" : ""}{d.current ? " (this one)" : d.connected ? " (connected)" : d.idle ? " (idle: not used for a while, signs nobody in)" : ""} <span className="muted">since {time(d.at)}, last seen {day(d.lastSeen)}</span></span>
            {!d.current && <button type="button" className="mini" aria-label={`Sign out ${person}'s ${d.label}`} onClick={() => void act(client.call("access.removeDevice", { id: d.id }))}>Sign out</button>}
          </li>
        ))}
        {(access.accounts ?? []).filter((a) => a.person === person).map((a) => (
          <li key={a.id} className="chat-actions">
            <span>Signs in with {accountText(a)} <span className="muted">since {time(a.at)}</span></span>
            <button type="button" className="mini" title="It no longer signs them in, and the browsers it signed in are signed out. If somebody else got into this account, use Sign out everywhere: it also ends programs and other accounts" aria-label={`End ${person}'s ${accountText(a)}`} onClick={() => void act(client.call("access.unlink", { id: a.id }))}>End</button>
          </li>
        ))}
        {links.map((i) => (
          <li key={i.id} className="chat-actions">
            <span>Unused link <span className="muted">until {time(i.expires)}</span></span>
            <button type="button" className="mini" aria-label={`Cancel ${person}'s link`} onClick={() => void act(client.call("access.cancelInvite", { id: i.id }))}>Cancel</button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Invite({ client, invites, ai, me, act, allow, close, toast }: { client: SettingsClient; invites: AccessList["invites"]; ai: AiState; me: AccessMe; act: Act; allow(person: string, model: string, may: boolean): Promise<void>; close(): void; toast(text: string): void }) {
  const [name, setName] = useState("");
  const [levelPicked, setLevel] = useState<AccessLevel>();
  const [mayPicked, setMay] = useState<string[]>();
  // Another link for somebody who is here starts with what they have.
  const here = ai.people.find((p) => p.name.toLowerCase() === name.trim().toLowerCase());
  const level = levelPicked ?? here?.level ?? "editor", has = here?.level === "owner" ? [] : (here?.may ?? []), may = mayPicked ?? has;
  const [link, setLink] = useState<AccessLink>();
  const url = link && linkUrl(link, location.origin);
  const copy = (text: string, what: string) => void navigator.clipboard.writeText(text).then(() => toast(`${what} copied`), () => toast("The browser didn't allow copying: select the link and copy it"));
  const make = (e: FormEvent) => {
    e.preventDefault();
    void act((async () => {
      const l = await client.call("access.invite", { person: name, level });
      setLink(l);
      // Only what was changed here: a link by itself takes nothing away.
      if (level !== "owner") for (const m of ai.models) if (may.includes(m.id) !== has.includes(m.id)) await allow(l.person, m.id, may.includes(m.id));
    })());
  };
  return (
    <div className="server-open" role="group" aria-label="Invite someone">
      <strong>Invite someone</strong>
      {!link || !url ? (
        <form onSubmit={make}>
          <div className="chat-actions">
            <input className="field-input" autoFocus aria-label="Their name" placeholder="Their name" value={name} onChange={(e) => setName(e.target.value)} />
            <select aria-label="Permissions" value={level} onChange={(e) => setLevel(e.target.value as AccessLevel)}>{LEVELS.map(([l, n]) => <option key={l} value={l}>{n}</option>)}</select>
            {level !== "owner" && ai.models.length > 0 && <span>Server AI: {ai.models.map((m) => { const on = may.includes(m.id); return <button key={m.id} type="button" className={`chip${on ? " on" : ""}`} aria-pressed={on} onClick={() => setMay(on ? may.filter((x) => x !== m.id) : [...may, m.id])}>{m.name}</button>; })}</span>}
          </div>
          {level === "owner" && <p className="muted">A server admin may do everything here, a terminal on this machine included.</p>}
          <div className="chat-actions">
            <button type="submit" className="primary" disabled={!name.trim()}>Make a link</button>
            <button type="button" className="mini" onClick={close}>Cancel</button>
          </div>
        </form>
      ) : (
        <>
          <p>For <strong>{link.person}</strong>, works once, until {time(link.expires)}. Shown only now; send it to them alone.</p>
          <div className="chat-actions">
            <input className="field-input" readOnly aria-label="Their link" value={url} onFocus={(e) => e.target.select()} />
            <button type="button" className="mini" onClick={() => copy(url, "Link")}>Copy link</button>
            <button type="button" className="mini" onClick={() => copy(inviteMessage({ name: link.person, url, owner: me.person, expires: time(link.expires) }), "Message")}>Copy a message with the steps</button>
            <button type="button" className="mini" onClick={close}>Done</button>
          </div>
          <SignInCode key={link.id} link={link} url={url} invites={invites} />
          {/\.ts\.net(:\d+)?\//.test(url) && <p className="muted">The message says: get Tailscale, accept your share, then open this link in the browser they'll use. The share is made in Tailscale's own admin page.</p>}
        </>
      )}
    </div>
  );
}

const WHERE: [AiWhere, string][] = [["anthropic", "Anthropic API"], ["compat", "OpenAI-compatible (a service)"], ["local", "Local (Ollama, llama.cpp, LM Studio…)"]];

function ModelForm({ client, ai, model, close, reload }: { client: SettingsClient; ai: AiState; model: AiModelInfo | undefined; close(): void; reload(): Promise<void> }) {
  const [where, setWhere] = useState<AiWhere>(model?.where ?? "anthropic");
  const keys = ai.keys.filter((k) => k.where === where);
  const [picked, setPicked] = useState<string | undefined>(model?.key);
  // The first saved key, unless "Add a key…" was picked.
  const key = picked ?? keys[0]?.id ?? "";
  const [address, setAddress] = useState(model?.where === "local" ? (model.baseUrl ?? "") : "");
  const [asked, setAsked] = useState(address);
  const [list, setList] = useState<AiOffered[]>();
  const [what, setWhat] = useState(model?.model ?? "");
  const [name, setName] = useState(model?.name ?? "");
  const [named, setNamed] = useState(!!model);
  const [price, setPrice] = useState({ in: limitText(model?.price?.in, "$"), out: limitText(model?.price?.out, "$"), cached: limitText(model?.price?.cached, "$") });
  const [fresh, setFresh] = useState({ key: "", name: "", baseUrl: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const local = where === "local", adding = !local && !key;
  const source = local ? asked : key;
  useEffect(() => {
    setList(undefined);
    if (!source) return;
    let live = true;
    client.call("ai.offered", local ? { baseUrl: source } : { key: source }).then((r) => {
      if (!live) return;
      setList(r.models);
      if (r.baseUrl) setAddress(r.baseUrl);
      setError("");
      const at = r.models.find((m) => m.id === what) ?? (model ? undefined : r.models[0]);
      if (at) (setWhat(at.id), named || setName(at.name));
    }, (e: Error) => live && (setList([]), setError(e.message)));
    return () => {
      live = false;
    };
    // Asked again only for another key or address; what is picked meanwhile stays.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, source, local]);
  const run = (p: Promise<unknown>, then: () => void) => {
    setBusy(true);
    p.then(() => (setError(""), then()), (e: Error) => setError(e.message)).finally(() => setBusy(false));
  };
  const saveKey = () => {
    if (where === "local") return;
    run(client.call("ai.key.save", { name: fresh.name.trim() || (where === "anthropic" ? "Anthropic key" : "Service key"), where, key: fresh.key, ...(where === "compat" ? { baseUrl: fresh.baseUrl } : {}) }).then(async (r) => {
      await reload();
      setPicked(r.id);
    }), () => setFresh({ key: "", name: "", baseUrl: "" }));
  };
  const prices = { in: parseAiAmount(price.in, "$"), out: parseAiAmount(price.out, "$"), cached: parseAiAmount(price.cached, "$") };
  const save = () => {
    const some = prices.in !== undefined || prices.out !== undefined;
    if (some && (prices.in === undefined || prices.out === undefined || Object.values(prices).some((x) => Number.isNaN(x)))) return setError("A price is two numbers in dollars, like 1000 or 0.50, for what goes in and what comes out; or leave both empty");
    run(client.call("ai.model.save", {
      ...(model ? { id: model.id } : {}), name: name.trim() || what, where, model: what, ...(local ? { baseUrl: address } : { key }),
      ...(some && !local ? { price: { in: prices.in!, out: prices.out!, ...(prices.cached !== undefined ? { cached: prices.cached } : {}) } } : {}),
    }), close);
  };
  return (
    <div className="server-open" role="group" aria-label={model ? `Edit ${model.name}` : "Add a model"}>
      <strong>{model ? `Edit ${model.name}` : "Add a model"}</strong>
      <div className="server-fields">
        <label>Where it runs<select aria-label="Where it runs" value={where} onChange={(e) => (setWhere(e.target.value as AiWhere), setPicked(undefined), setWhat(""), setError(""))}>{WHERE.map(([w, n]) => <option key={w} value={w}>{n}</option>)}</select></label>
        {!local && <label>Key<select aria-label="Key" value={key} onChange={(e) => setPicked(e.target.value)}>{keys.map((k) => <option key={k.id} value={k.id}>{k.name} (saved)</option>)}<option value="">Add a key…</option></select></label>}
        {local && <label>Address<input className="field-input" value={address} placeholder="http://localhost:11434" spellCheck={false} onChange={(e) => setAddress(e.target.value)} onBlur={() => setAsked(address.trim())} onKeyDown={(e) => e.key === "Enter" && setAsked(address.trim())} /></label>}
      </div>
      {adding && (
        <>
          <div className="chat-actions">
            {where === "compat" && <input className="field-input" aria-label="The service's address" placeholder="Its address, https://…" value={fresh.baseUrl} spellCheck={false} onChange={(e) => setFresh({ ...fresh, baseUrl: e.target.value })} />}
            <input className="field-input" type="password" autoComplete="off" aria-label="The key" placeholder="Paste the key" value={fresh.key} onChange={(e) => setFresh({ ...fresh, key: e.target.value })} />
            <input className="field-input" aria-label="A name for the key" placeholder="A name for it" value={fresh.name} onChange={(e) => setFresh({ ...fresh, name: e.target.value })} />
            <button type="button" className="primary" disabled={busy || !fresh.key.trim() || (where === "compat" && !fresh.baseUrl.trim())} onClick={saveKey}>{busy ? "Checking…" : "Check and save"}</button>
          </div>
          <p className="muted">Qixi asks the service whether it works, then keeps it on this server. Nobody sees it again, you included.</p>
        </>
      )}
      {!adding && source && (
        <>
          <div className="server-fields">
            <label>Model
              {list?.length ? (
                <select aria-label="Model" value={what} onChange={(e) => { setWhat(e.target.value); if (!named) setName(list.find((m) => m.id === e.target.value)?.name ?? e.target.value); }}>
                  {!list.some((m) => m.id === what) && <option value={what}>{what || "Choose…"}</option>}
                  {list.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              ) : list ? <input className="field-input" aria-label="Model" value={what} placeholder="The model's name" spellCheck={false} onChange={(e) => { setWhat(e.target.value); if (!named) setName(e.target.value); }} /> : <span className="muted">Asking which there are…</span>}
            </label>
          </div>
          {list && <p className="muted">{!list.length ? "There is no list here: type the model's name." : local ? "The models found at this address." : "The models this key can use. One key works for all of them."}</p>}
          <div className="chat-actions"><label htmlFor="server-ai-name">Name:</label><input id="server-ai-name" className="field-input" value={name} onChange={(e) => (setName(e.target.value), setNamed(true))} /><span className="muted">What people see in their list. The model above is the one they get.</span></div>
          {!local && (
            <>
              <div className="chat-actions"><span>Price in $ for a million tokens:</span>
                <label>in <input className="field-input server-limit" aria-label="Price in" value={price.in} onChange={(e) => setPrice({ ...price, in: e.target.value })} /></label>
                <label>out <input className="field-input server-limit" aria-label="Price out" value={price.out} onChange={(e) => setPrice({ ...price, out: e.target.value })} /></label>
                <label>from its cache <input className="field-input server-limit" aria-label="Price from its cache" value={price.cached} onChange={(e) => setPrice({ ...price, cached: e.target.value })} /></label></div>
              <p className="muted">From the provider's price page{where === "anthropic" ? ", where the cache's is called \"cache hits\". Left empty, it counts as a tenth of the price in; newer models cost less" : ". Left empty, what comes from its cache counts at the full price in"}. With a price, limits are in $; without, in tokens.{model && (model.unit === "$") !== (prices.in !== undefined && prices.out !== undefined) ? " This changes the unit, so its limits start empty, and you say again who may use it." : ""}</p>
            </>
          )}
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="chat-actions">
        <button type="button" className="primary" disabled={busy || adding || !source || !what} onClick={save}>{model ? "Save" : "Add"}</button>
        <button type="button" className="mini" onClick={close}>Cancel</button>
        {model && <button type="button" className="mini" disabled={busy} onClick={() => run(client.call("ai.model.remove", { id: model.id }), close)}>Remove</button>}
        {!model && <span className="muted">Nobody can use it until you say who.</span>}
      </div>
    </div>
  );
}

function Keys({ ai, client, act }: { ai: AiState; client: SettingsClient; act: Act }) {
  const [replacing, setReplacing] = useState<string>();
  const [text, setText] = useState("");
  const replace = (k: AiKeyInfo) => void act(client.call("ai.key.save", { name: k.name, where: k.where, key: text, replace: k.id })).then((ok) => {
    setText("");
    if (ok) setReplacing(undefined);
  });
  return (
    <>
      <h4>Saved keys</h4>
      <ul className="server-list" aria-label="Saved keys">
          {ai.keys.map((k) => (
            <li key={k.id} className="server-line">
              <span className="server-name"><strong>{k.name}</strong> <span className={k.works || k.unchecked ? "muted" : "error"} title={`Since ${time(k.since)}`}>{k.unchecked ? "couldn't be checked: its service doesn't say. The first answer will show it" : k.works ? "works" : `doesn't work since ${time(k.since)}`}</span></span>
              <span className="muted">{k.usedBy.length ? `used by ${k.usedBy.join(", ")}` : "not used"}</span>
                {replacing === k.id ? (
                  <span className="chat-actions">
                    <input className="field-input" type="password" autoComplete="off" aria-label="The new key" placeholder="Paste the new key" value={text} onChange={(e) => setText(e.target.value)} />
                    <button type="button" className="mini" disabled={!text.trim()} onClick={() => replace(k)}>Check and save</button>
                    <button type="button" className="mini" onClick={() => (setReplacing(undefined), setText(""))}>Cancel</button>
                  </span>
                ) : (
                  <span className="chat-actions">
                    <button type="button" className="mini" aria-label={`Replace ${k.name}`} onClick={() => setReplacing(k.id)}>Replace…</button>
                    <button type="button" className="mini" aria-label={`Remove ${k.name}`} disabled={k.usedBy.length > 0} title={k.usedBy.length ? "Models use it: remove them or give them another key first" : undefined} onClick={() => void act(client.call("ai.key.remove", { id: k.id }))}>Remove</button>
                  </span>
                )}
            </li>
          ))}
      </ul>
    </>
  );
}
