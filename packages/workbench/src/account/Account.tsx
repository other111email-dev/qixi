/**
 * "Your account" (Qixi Q0300, docs/mockups/account-page-batch-58.html), a window in both apps: what is a person's own, in one place.
 * It decides nothing: each part asks the server what the older places asked, and shows only what this Qixi has.
 */
import { t } from "@zhinu/core/words";
import { type AccessMe, type AiChoice, type AiMine, type AiProgram, type KbMine, kbPrefix, ownAccess, type OwnDevice, type Prefs, type ProjectInfo, DELETE_ACCOUNT_PATH, LEAVE_DAYS, SERVICE_NAME, TALK_WINDOWS } from "@zhinu/core";
import { type ReactNode, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { followAi } from "../chat/follow-ai.ts";
import { useOwnStatus } from "../chat/own-status.ts";
import { useOwnPrograms, usePrograms } from "../chat/programs.ts";
import { LinkedAccounts } from "./LinkedAccounts.tsx";
import { YourAgent } from "./YourAgent.tsx";
import { KbWindow, WHAT_THE_ADMIN_SEES } from "../kbs/KbWindow.tsx";
import { askKbs, kbIdHere, kbPage, type KbWindowAsk, lookAtKbs, useKbs, whoSees } from "../kbs/kbs.ts";
import { NewDevices } from "../kbs/NewDevices.tsx";
import { makeOwn } from "../kbs/own.ts";
import { plainError } from "../plain-error.ts";
import { goSignIn } from "../settings/go-sign-in.ts";
import { phoneLayout } from "../shell/narrow.ts";
import { comeBack, earlierOnes, newLink, signOutOthers, staysLinked, waysIn } from "../settings/leaving.ts";
import { settingsSection } from "../settings/model.ts";
import type { SettingsClient } from "../settings/sections.tsx";
import { signOut } from "../settings/sign-out.ts";
import { ConnectHere } from "../add-ai/ConnectHere.tsx";
import { type AddAiAsk, openAddAi } from "../add-ai/open.ts";
import { isOpenAi } from "../add-ai/ways.ts";
import { KEYS_PAGE, Out } from "../chat/Gemini.tsx";
import { Face } from "../shell/Face.tsx";
import { AboutChosen, ADD_AI } from "../chat/AiPicker.tsx";
import { SafetyParts } from "../safety/AccountParts.tsx";
import { accountPart } from "./account-open.ts";
import { type AiRow, aiRows, chatAis } from "./ais.ts";
import { pickedThere } from "../chat/MyComputer.tsx";
import { projectFile, saveFile } from "./project-file.ts";

const REFRESH_MS = 5000;
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
const used = (iso: string) => (new Date(iso).toDateString() === new Date().toDateString() ? "Used today" : `Last used ${day(iso)}`);

export interface AccountProps {
  client: SettingsClient;
  /** Whom this page speaks as. */
  person: string;
  toast(text: string): void;
  /** Shows Settings, at the section that was asked for. */
  openSettings(): void;
}

/** A question under a row, before something ends. */
function Sure({ label, yes, busy, onYes, onNo, children }: { label: string; yes: string; busy?: boolean; onYes(): void; onNo(): void; children: ReactNode }) {
  const no = useRef<HTMLButtonElement>(null);
  const all = useRef<HTMLDivElement>(null);
  // On a phone at the top: the message box, with the talk above it, lies over the lower part of the page, and its buttons would be under that.
  useEffect(() => {
    no.current?.focus({ preventScroll: true });
    (all.current?.closest("li") ?? all.current)?.scrollIntoView({ block: phoneLayout() ? "start" : "nearest" });
  }, []);
  return (
    <div ref={all} className="server-open" role="alertdialog" aria-label={label} onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), onNo())}>
      <p>{children}</p>
      <div className="chat-actions">
        <button type="button" className="mini" disabled={!!busy} onClick={onYes}>{yes}</button>
        <button ref={no} type="button" className="mini" onClick={onNo}>Cancel</button>
      </div>
    </div>
  );
}
function Row({ name, about, state, is, children, under }: { name: ReactNode; about?: ReactNode; state?: string | undefined; is?: "ok" | "warn" | undefined; children?: ReactNode; under?: ReactNode }) {
  return (
    <li>
      <div className="account-row">
        <div className="account-what">{name}{about && <p className="muted">{about}</p>}</div>
        {state && <span className={`account-state${is ? ` ${is}` : ""}`}>{state}</span>}
        {children}
      </div>
      {under}
    </li>
  );
}
function Part({ title, hint, part, children }: { title: string; hint?: string; part?: string; children: ReactNode }) {
  return <section className="account-part" aria-label={title} {...(part ? { "data-part": part, tabIndex: -1 } : {})}><h4>{title}</h4>{hint && <p className="muted">{hint}</p>}{children}</section>;
}
const Failed = ({ why }: { why: string }) => (why ? <p className="error" role="alert">{why}</p> : null);

export function AccountPage({ client, person, toast, openSettings }: AccountProps) {
  const [me, setMe] = useState<AccessMe | undefined>(client.hello.access), [error, setError] = useState("");
  const load = useCallback(() => ownAccess(client).then((m) => (setMe(m), setError("")), (e: Error) => setError(plainError(e))), [client]);
  useEffect(() => {
    void load();
    window.addEventListener("focus", load);
    // Something may have been signed out, linked or ended on another device. One that fails says nothing: the next one is soon.
    const again = setInterval(() => document.visibilityState === "visible" && void ownAccess(client).then(setMe, () => undefined), REFRESH_MS);
    return () => (window.removeEventListener("focus", load), clearInterval(again));
  }, [load]);
  // The part that was asked for comes to the top, once what is above it has its size.
  const box = useRef<HTMLDivElement>(null), wanted = useSyncExternalStore(accountPart.subscribe, accountPart.get), loaded = !!me;
  useEffect(() => {
    const at = wanted.part && box.current?.querySelector<HTMLElement>(`[data-part="${wanted.part}"]`);
    if (!at) return;
    at.scrollIntoView({ block: "start" });
    at.focus({ preventScroll: true });
  }, [wanted, loaded]);
  const name = me?.person ?? person, signedIn = me?.via === "device" && !me.device?.startsWith("app-");
  const github = me?.services?.includes("github") && !me.accounts?.some((a) => a.service === "github");
  return (
    <div className="account" ref={box} aria-label="Your account">
      <div className="account-head">
        <Face name={name} picture={me?.picture} large />
        <div>
          <h3>{name}</h3>
          {signedIn && (me.picture || github) && <p className="muted">{me.picture ? "Picture from GitHub. Whoever may see your name here may see it too." : "Link GitHub to have your picture from there."}</p>}
        </div>
      </div>
      <Failed why={error} />
      {signedIn && <SigningIn client={client} me={me} load={load} />}
      <LinkedAccounts client={client} />
      <YourAis client={client} openSettings={openSettings} />
      <YourAgent client={client} />
      <SafetyParts client={client} />
      <OnYourPhone client={client} />
      {kbPrefix() && <YourKbs />}
      {signedIn && <Browsers client={client} me={me} load={load} toast={toast} />}
      {me && <YourData client={client} me={me} />}
      {signedIn && <DeleteAccount />}
      {!client.hello.access?.rulesLater && <p className="muted"><a href="/privacy">Privacy</a>: what this Qixi keeps, and who gets it.{client.hello.access?.signIn && <> <a href="/terms">Rules</a> for writing to others.</>}</p>}
    </div>
  );
}

function SigningIn({ client, me, load }: { client: SettingsClient; me: AccessMe; load(): Promise<void> }) {
  const [ends, setEnds] = useState<string>(), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const accounts = me.accounts ?? [], all = [...new Set([...accounts.map((a) => a.service), ...(me.services ?? [])])];
  if (!all.length) return null;
  // Only a browser that is known may say whose an account is (Q0290).
  const known = !!me.devices?.length;
  const act = (method: "access.unlink" | "access.accountMine", id: string) => {
    setBusy(true);
    void client.call(method, { id }).then(() => (setError(""), setEnds(undefined)), (e: Error) => setError(plainError(e))).then(load).finally(() => setBusy(false));
  };
  return (
    <Part title="Signing in" hint="On any device, without a new link. The server admin sees which accounts these are.">
      <ul>
        {all.map((s) => {
          const a = accounts.find((x) => x.service === s), n = SERVICE_NAME[s], on = !!me.services?.includes(s);
          return a ? (
            <Row key={s} name={<><b>{n}</b>{a.name && <span className="muted"> {a.name}</span>}</>} about={a.unsure ? "Added in a browser before that one was known as yours. Is it your account? If not, unlink it" : !on && `This server has turned ${n} off, so it signs nobody in now`} state={a.unsure ? "Is it yours?" : on ? "Linked" : "Turned off here"} is={a.unsure || !on ? "warn" : "ok"} under={ends === a.id && (
              <Sure label={`Unlink ${n}?`} yes="Unlink it" busy={busy} onYes={() => act("access.unlink", a.id)} onNo={() => setEnds(undefined)}>It no longer signs you in. The browsers it signed in are signed out, but for this one.{on && waysIn(me).length === 1 ? ` Nothing else signs you in on another device then: you would need ${newLink(me)}.` : ""}</Sure>
            )}>{a.unsure && known && <button type="button" className="mini" aria-label={`${n}: yes, mine`} disabled={busy} onClick={() => act("access.accountMine", a.id)}>Yes, mine</button>}<button type="button" className="mini" aria-label={`Unlink ${n}`} onClick={() => setEnds(a.id)}>Unlink</button></Row>
          ) : (
            <Row key={s} name={<b>{n}</b>} state="Not linked"><button type="button" className="mini" onClick={() => void goSignIn(s, true).then((why) => setError(why ?? ""))}>Link {n}…</button></Row>
          );
        })}
      </ul>
      <Failed why={error} />
    </Part>
  );
}

/** How Qixi looks on a person's phone (Ben, 2026-12-30): kept with their preferences, so set on any device. */
function OnYourPhone({ client }: { client: SettingsClient }) {
  const [prefs, setPrefs] = useState<Prefs>(), [error, setError] = useState("");
  // Not said: 🎤 is there where this Qixi writes speech down itself.
  const [speaks, setSpeaks] = useState(false);
  useEffect(() => { client.call("voice.status", {}).then((v) => setSpeaks(v.available), () => undefined); }, [client]);
  // What is ticked while an answer is on its way counts: the next tick builds on it, and an older answer doesn't take it back.
  const now = useRef<Prefs | undefined>(undefined), going = useRef(0);
  const show = useCallback((p: Prefs | undefined) => setPrefs((now.current = p)), []);
  useEffect(() => {
    let live = true;
    const off = client.on("prefs", (p) => live && !going.current && show(p));
    client.call("prefs.get", {}).then((p) => live && !going.current && show(p), (e: Error) => live && setError(plainError(e)));
    return () => ((live = false), off());
  }, [client, show]);
  const set = (patch: Pick<Prefs, "clearTalk" | "phoneMic">) => {
    show({ ...now.current, ...patch } as Prefs);
    going.current++;
    let failed = "";
    void client.call("prefs.set", { prefs: patch }).catch((e: Error) => void (failed = plainError(e))).then(async () => {
      if (--going.current) return failed ? setError(failed) : undefined;
      setError(failed);
      const kept = await client.call("prefs.get", {}).catch(() => undefined);
      if (kept && !going.current) show(kept);
    });
  };
  const box = (name: string, on: boolean, change: (on: boolean) => void) => <label key={name}><input type="checkbox" checked={on} disabled={!prefs} onChange={(e) => change(e.target.checked)} /> {name}</label>;
  const clear = prefs?.clearTalk ?? [], ticked = () => now.current?.clearTalk ?? [];
  return (
    <Part title="On your phone" part="phone" hint="Goes with you to every device you sign in on.">
      <ul>
        <Row name={<b>See-through chat</b>} about="These windows show through the messages that lie over them. It reads well over drawings, less so over text." under={
          <div className="account-boxes" role="group" aria-label="See-through chat over">
            {TALK_WINDOWS.map((w) => box(w.label, clear.includes(w.id), (on) => set({ clearTalk: on ? [...ticked(), w.id] : ticked().filter((x) => x !== w.id) })))}
          </div>
        } />
        <Row name={box("Microphone beside the message box", prefs?.phoneMic ?? speaks, (phoneMic) => set({ phoneMic }))} about="Qixi's own also knows what you draw while you speak. Tablets and computers always show Qixi's." />
      </ul>
      <Failed why={error} />
    </Part>
  );
}

function YourAis({ client, openSettings }: { client: SettingsClient; openSettings(): void }) {
  const [mine, setMine] = useState<AiMine>();
  const [error, setError] = useState(""), [open, setOpen] = useState<string>(), [busy, setBusy] = useState(false);
  const fail = (e: Error) => setError(plainError(e));
  useEffect(() => followAi(client, { mine: setMine, status: () => undefined, failed: () => undefined, missing: fail }).stop, [client]);
  const status = useOwnStatus(client, mine), [programs, setPrograms] = usePrograms(client, mine, true, fail), theirs = useOwnPrograms(client, programs);
  const act = (p: Promise<unknown>) => {
    setBusy(true);
    p.then(() => (setError(""), setOpen(undefined)), fail).finally(() => setBusy(false));
  };
  const rows = mine ? aiRows(mine, programs, status) : [];
  const picks = mine ? chatAis(mine, programs, status) : [], now = mine && pickedThere(mine);
  const under = (r: AiRow) => {
    if (open !== r.key || !r.can || r.can.does === "settings") return undefined;
    const no = () => setOpen(undefined), can = r.can;
    if (can.does === "disconnect") return (
      <Sure label={`Disconnect ${r.name}?`} yes="Disconnect it" busy={busy} onNo={no} onYes={() => act(client.call("ai.program.end", { id: can.id }).then((l) => setPrograms(l.programs)))}>
        {can.computer ? "It no longer answers in your chat, and its key ends. To use it again, connect that computer again." : "Its key ends at once. To use it again, connect it again."}
      </Sure>
    );
    const own = mine!.own[can.kind]!, where = mine!.computer && !mine!.hosted ? "on this computer" : "on this server";
    const again: AddAiAsk = can.kind === "gemini" ? { maker: "gemini", way: "key" } : can.kind === "anthropic" ? { maker: "claude", way: "key" } : isOpenAi(own.baseUrl) ? { maker: "chatgpt", way: "key" } : { maker: "another", way: "service" };
    const model = (id: string) => {
      setBusy(true);
      client.call("ai.own.set", { kind: can.kind, model: id }).then((m) => (setMine(m), setError("")), fail).finally(() => setBusy(false));
    };
    return (
      <div className="server-open" role="group" aria-label={`Manage ${r.name}`} onKeyDown={(e) => e.key === "Escape" && no()}>
        <label className="account-model">
          Model{" "}
          {own.models.length ? (
            <select data-kept aria-label="Model" value={own.model} disabled={busy} onChange={(e) => model(e.target.value)}>
              {!own.models.some((m) => m.id === own.model) && <option value={own.model}>{own.model}</option>}
              {own.models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          ) : <b>{own.model}</b>}
        </label>
        <p className="muted">
          For your chats only. The key is {own.kept ? `kept ${where} until you remove it` : `forgotten when ${where === t("on this computer") ? "Qixi ends" : "you sign out"}`}.
          {can.kind === "gemini" && <> Removing it here doesn't end it at Google: <Out to={KEYS_PAGE}>Google's page for keys</Out></>}
        </p>
        <div className="chat-actions">
          <button type="button" className="mini" onClick={() => openAddAi(again)}>Another key…</button>
          <button type="button" className="mini" disabled={busy} onClick={() => act(client.call("ai.own.remove", { kind: can.kind }).then(setMine))}>Remove the key</button>
          <button type="button" className="mini" onClick={no}>Close</button>
        </div>
      </div>
    );
  };
  return (
    <Part title="Your AIs" part="ais">
      {!mine && !error && <p className="muted">Asking…</p>}
      {mine && !rows.length && <p>{mine.gone === undefined ? "None yet." : `Server AI: ${mine.gone} isn't open to you now.`} Everything but the chat works without one.</p>}
      {mine && picks.length > 0 && <label className="account-model">
        Default AI{" "}
        <select data-kept aria-label="Default AI" value={now} disabled={busy} onChange={(e) => act(client.call("ai.choose", { choice: e.target.value as AiChoice }).then(setMine))}>
          {!picks.some((x) => x.choice === now) && now !== "none" && <option value={now}>{now === "computer" ? "Asking…" : "One that isn't there now"}</option>}
          {picks.map((x) => <option key={x.choice} value={x.choice} disabled={!!x.why && x.choice !== now}>{x.label}{x.why ? ` (${x.why})` : ""}</option>)}
          <option value="none">No AI</option>
        </select>
      </label>}
      {mine && picks.length > 0 && <>
        <p className="muted">{now === "none" ? "In Only me a message is a note to yourself, until you call an AI with @." : now === "program" && theirs?.length === 0 ? "It can't be called from Only me now: chat with it in its own window." : "Its @ is filled in for you in Only me. Delete it to write a note to yourself, or call another."}</p>
        <AboutChosen client={client} mine={mine} busy={busy} set={(p) => act(p.then(setMine))} />
      </>}
      {rows.length > 0 && <ul>
        {rows.map((r) => (
          <Row key={r.key} name={<b>{r.name}</b>} about={r.about} state={r.state} is={r.is} under={<>{r.computer && <ConnectHere client={client} id={r.key} at={r.computer} done={setPrograms} />}{under(r)}</>}>
            {r.can?.does === "settings" ? <button type="button" className="mini" aria-label={`Settings of ${r.name}`} onClick={() => (settingsSection.ask("chat"), openSettings())}>Settings…</button>
              : r.can && <button type="button" className="mini" aria-expanded={open === r.key} aria-label={`${r.can.does === "manage" ? "Manage" : "Disconnect"} ${r.name}`} onClick={() => setOpen(open === r.key ? undefined : r.key)}>{r.can.does === "manage" ? "Manage…" : "Disconnect"}</button>}
          </Row>
        ))}
      </ul>}
      <Failed why={error} />
      <div className="chat-actions"><button type="button" className="primary" onClick={() => openAddAi()}>{ADD_AI}</button></div>
    </Part>
  );
}

const role = (k: KbMine) => `${k.keeps ? "You own it" : k.level === "viewer" ? "You may look" : "You may edit"}${k.paused ? ", paused" : ""}`;
function YourKbs() {
  const m = useKbs(), [ask, setAsk] = useState<KbWindowAsk>(), [error, setError] = useState("");
  const act = (p: Promise<unknown>) => void p.then(() => setError(""), (e: Error) => setError(e.message));
  useEffect(lookAtKbs, []);
  return (
    <Part title="Your knowledge bases" part="kbs" hint="Who may see or change one is set in that knowledge base.">
      {!m ? <p className="muted">Asking…</p> : <>
        <ul aria-label="Your knowledge bases">
          {m.kbs.map((k) => (
            <Row key={k.id} name={<b>{k.name}</b>} about={`${whoSees(k)}${k.id === kbIdHere() ? ". You are here" : ""}`} state={role(k)}>
              {k.id !== kbIdHere() && <a className="chip" href={kbPage(k.id)} aria-label={`Open ${k.name}`}>Open</a>}
              <button type="button" className="mini" aria-label={k.keeps && k.kind !== "own" ? `People in ${k.name}` : `About ${k.name}`} onClick={() => setAsk({ about: k.id })}>{k.keeps && k.kind !== "own" ? "People…" : "About…"}</button>
            </Row>
          ))}
        </ul>
        <div className="chat-actions">
          <button type="button" className="mini" onClick={() => setAsk({ make: true })}>New knowledge base…</button>
          {!m.kbs.some((k) => k.kind === "own") && <button type="button" className="mini" onClick={() => act(makeOwn())}>New, only for me</button>}
        </div>
        <p className="muted settings-hint">{WHAT_THE_ADMIN_SEES}</p>
        {m.deleted.length > 0 && <>
          <h4>Deleted</h4>
          <ul aria-label="Deleted knowledge bases">
            {m.deleted.map((k) => <Row key={k.id} name={k.name} about={day(k.at)}><button type="button" className="mini" aria-label={`Bring ${k.name} back`} onClick={() => act(askKbs({ do: "bringBack", id: k.id }))}>Bring back</button></Row>)}
          </ul>
        </>}
        <Failed why={error} />
        {ask && <KbWindow ask={ask} onClose={() => setAsk(undefined)} />}
      </>}
    </Part>
  );
}

function Browsers({ client, me, load, toast }: { client: SettingsClient; me: AccessMe; load(): Promise<void>; toast(text: string): void }) {
  const [sure, setSure] = useState<string>(), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const all: OwnDevice[] = me.devices ?? [], others = all.filter((d) => !d.current), here = all.find((d) => d.current), { now, earlier } = earlierOnes(others), shown = [...now, ...earlier];
  const out = async (ids: string[]) => {
    setBusy(true);
    setError(await signOutOthers(ids, (id) => client.call("access.signOutOwn", { id }), async () => (await ownAccess(client)).devices ?? []));
    setSure(undefined);
    if (kbPrefix()) lookAtKbs(); // "Is this you?" may have been about one of them
    await load();
    setBusy(false);
  };
  const back = comeBack(me);
  /** What ends with it may have changed since the page asked: a "Yes, mine" just above, say. */
  const ask = (which: string) => (setSure(which), void load());
  const leave = () => {
    setBusy(true);
    void signOut(client, (why) => (setSure(undefined), toast(why))).finally(() => setBusy(false));
  };
  const what = "It has to sign in again. Your linked accounts stay. Keys for programs that were made there may end.";
  const when = (d: OwnDevice) => (d.connected ? "Qixi is open there now" : used(d.lastSeen));
  const one = (d: OwnDevice) => (
    <Row key={d.id} name={<b>{d.label}</b>} about={`${when(d)}. Signed in ${day(d.at)}`} under={sure === d.id && <Sure label={`Sign ${d.label} out?`} yes="Sign it out" busy={busy} onYes={() => void out([d.id])} onNo={() => setSure(undefined)}><b>{d.label}. {when(d)}.</b> {d.connected && "You may be using it. "}{what}{staysLinked([d]) && ` ${staysLinked([d])}`}</Sure>}>
      <button type="button" className="mini" aria-label={`Sign out ${d.label}, ${when(d)}`} onClick={() => ask(d.id)}>Sign out</button>
    </Row>
  );
  return (
    <Part title="Where you're signed in">
      <NewDevices />
      <ul aria-label="Your browsers">
        <Row name={<><b>{here?.label ?? "This browser"}</b><span className="muted"> this one</span></>} under={sure === "here" && <Sure label="Sign out here?" yes="Sign out" busy={busy} onYes={leave} onNo={() => setSure(undefined)}>{back ?? "This browser has to sign in again"}.</Sure>}><button type="button" className="mini" aria-label="Sign out here" disabled={busy} onClick={() => (back ? ask("here") : leave())}>Sign out</button></Row>
        {now.map(one)}
      </ul>
      {earlier.length > 0 && <details className="account-earlier" open={earlier.some((d) => d.id === sure) || undefined}>
        <summary>Earlier sign-ins ({earlier.length})</summary>
        <p className="muted">Often the same device, from before its cookies were deleted. You needn't do anything: one that nobody uses for 30 days ends by itself.</p>
        <ul aria-label="Earlier sign-ins">{earlier.map(one)}</ul>
      </details>}
      {!all.length && <p className="muted">Your other browsers aren't shown in one that is new.</p>}
      {shown.length > 0 && (sure === "all" ? <Sure label="Sign out everywhere else?" yes="Sign them out" busy={busy} onYes={() => void out(shown.map((d) => d.id))} onNo={() => setSure(undefined)}>All your other browsers have to sign in again, your phone too. Your linked accounts stay, and so does this browser. Keys for programs that were made there may end.{staysLinked(shown) && ` ${staysLinked(shown)}`}</Sure>
        : <div className="chat-actions"><button type="button" className="mini" onClick={() => ask("all")}>Sign out everywhere else</button></div>)}
      <Failed why={error} />
    </Part>
  );
}

function YourData({ client, me }: { client: SettingsClient; me: AccessMe }) {
  const m = useKbs(), here = m?.kbs.find((k) => k.id === kbIdHere()), rest = m?.kbs.filter((k) => k.keeps && k !== here) ?? [];
  // Where there is one knowledge base it is the owner's; on a server with several, whoever owns the one the page is in.
  const mine = kbPrefix() ? !!here?.keeps : me.level === "owner";
  const [open, setOpen] = useState(false), [projects, setProjects] = useState<ProjectInfo[]>(), [busy, setBusy] = useState<string>(), [error, setError] = useState(""), [done, setDone] = useState("");
  const gone = useRef(false);
  useEffect(() => ((gone.current = false), () => void (gone.current = true)), []);
  if (!mine && !rest.length) return null;
  const show = () => {
    setOpen(!open);
    if (mine && !open) void client.call("projects.list", {}).then(setProjects, (e: Error) => setError(plainError(e)));
  };
  const get = (p: ProjectInfo) => {
    setBusy(p.folder);
    setDone("");
    projectFile(client, p.folder, { gone: () => gone.current }).then((r) => {
      if (!r) return;
      saveFile(r.made.name, r.file);
      setError("");
      setDone(`${r.made.name} is in your downloads.`);
    }, (e: Error) => setError(plainError(e))).finally(() => setBusy(undefined));
  };
  return (
    <Part title="Your data">
      <div className="chat-actions"><button type="button" className="mini" aria-expanded={open} onClick={show}>Download my designs…</button></div>
      {open && <>
        <p className="muted">One file for each project, with its history. Another Qixi opens it: Add a cell…, From another Qixi. Chats aren't in it.</p>
        {mine && <ul aria-label={here ? `Projects in ${here.name}` : "Projects"}>
          {projects?.map((p) => <Row key={p.folder} name={p.title}><button type="button" className="mini" disabled={!!busy} aria-label={`Download ${p.title}`} onClick={() => get(p)}>{busy === p.folder ? "Making the file…" : "Download"}</button></Row>)}
        </ul>}
        {mine && projects?.length === 0 && <p className="muted">There are no projects here yet.</p>}
        {rest.length > 0 && <p>What is in another one, you download there: {rest.map((k, i) => <span key={k.id}>{i > 0 && ", "}<a href={kbPage(k.id)}>{k.name}</a></span>)}.</p>}
        {done && <p role="status">{done}</p>}
      </>}
      <Failed why={error} />
    </Part>
  );
}

/** The server's own page does it (Q0400): it works as well for somebody who is in no knowledge base, and is where app stores link to. */
function DeleteAccount() {
  const here = !!kbPrefix();
  return (
    <Part title="Delete your account" part="delete" hint={here ? `First you see what goes and what stays. For ${LEAVE_DAYS} days you can still keep it.` : "On this Qixi the server admin does that. Read what goes and what stays."}>
      <div className="chat-actions"><button type="button" className="mini" onClick={() => location.assign(DELETE_ACCOUNT_PATH)}>{here ? "Delete my account…" : "How that works"}</button></div>
    </Part>
  );
}
