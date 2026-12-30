/**
 * Settings, People and devices (Qixi Q0058), in both apps: the owner makes a one-time link for a named person, says
 * what they may do, and signs devices out; everyone else sees who they are here and can sign this device out. Only
 * a person can (the session refuses agents).
 */
import { useCallback, useEffect, useState } from "react";
import type { AccessLevel, AccessLink, AccessList, AccessMe } from "@zhinu/core";
import { lazyPanel } from "../lazy-panel.tsx";
import { onQixisComputer } from "../this-computer.ts";
import { OwnAccounts } from "./Accounts.tsx";
import type { SettingsClient } from "./sections.tsx";
import { signOut } from "./sign-out.ts";

/** Loaded when a link is made. */
const SignInCode = lazyPanel(() => import("./SignInCode.tsx"), "SignInCode", null);

const LEVELS: { id: AccessLevel; name: string; may: string }[] = [
  { id: "viewer", name: "Viewer", may: "looks at everything shared, changes nothing" },
  { id: "editor", name: "Editor", may: "edits designs and runs simulations" },
  { id: "owner", name: "Server admin", may: "everything: terminals, files, settings and people" },
];
const REFRESH_MS = 5000;
const levelName = (l: AccessLevel) => LEVELS.find((x) => x.id === l)!.name;
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
const time = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** The address to give: the Wi-Fi one the server knows, else the one this page was opened at. */
export function linkUrl(l: Pick<AccessLink, "path" | "urls">, origin: string): string {
  return l.urls[0] ?? origin + l.path;
}

function LevelChoice({ value, set, label, disabled }: { value: AccessLevel; set(l: AccessLevel): void; label: string; disabled?: boolean }) {
  return (
    <span className="chat-actions" role="group" aria-label={label}>
      {LEVELS.map((l) => <button key={l.id} type="button" className={`chip${value === l.id ? " on" : ""}`} aria-pressed={value === l.id} title={l.may} disabled={disabled} onClick={() => value !== l.id && set(l.id)}>{l.name}</button>)}
    </span>
  );
}

export function PeopleSection({ client, toast }: { client: SettingsClient; toast(text: string): void }) {
  const me = client.hello.access;
  if (!me) return <p className="muted">These designs are kept on this device: nobody else is here.</p>;
  return me.level === "owner" ? <Owner client={client} me={me} toast={toast} /> : <Me client={client} me={me} toast={toast} />;
}

function Me({ client, me, toast }: { client: SettingsClient; me: AccessMe; toast(text: string): void }) {
  return (
    <>
      <p>You're signed in as <strong>{me.person}</strong>, with the permission {levelName(me.level)}: {LEVELS.find((l) => l.id === me.level)!.may}.</p>
      <YourAccount client={client} me={me} toast={toast} />
    </>
  );
}

/** This browser, one's other ones and one's accounts: the same for everybody who signs in, on the Server page too. */
export function YourAccount({ client, me, toast }: { client: SettingsClient; me: AccessMe; toast(text: string): void }) {
  if (me.via !== "device") return null;
  return (
    <div role="group" aria-label="Your account and devices">
      {!me.device?.startsWith("app-") && <button type="button" className="mini" onClick={() => void signOut(client, toast)}>Sign this device out</button>}
      <OwnAccounts client={client} />
    </div>
  );
}

function Owner({ client, me, toast }: { client: SettingsClient; me: AccessMe; toast(text: string): void }) {
  const [list, setList] = useState<AccessList>();
  const [name, setName] = useState("");
  const [level, setLevel] = useState<AccessLevel>("editor");
  const [link, setLink] = useState<AccessLink>();
  const [error, setError] = useState("");
  const load = useCallback(() => client.call("access.list", {}).then(setList, (e: Error) => setError(e.message)), [client]);
  // Someone signs in or a link ends while this is open: asked again every few seconds, only while it can be seen.
  useEffect(() => {
    void load();
    const t = setInterval(() => document.visibilityState === "visible" && void load(), REFRESH_MS);
    return () => clearInterval(t);
  }, [load]);
  const act = (p: Promise<unknown>) => void p.then(() => setError(""), (e: Error) => setError(e.message)).then(load);
  const make = () => act(client.call("access.invite", { person: name, level }).then((l) => (setLink(l), setName(""))));
  const url = link && linkUrl(link, location.origin);
  const local = onQixisComputer() && !list?.lan.length;
  return (
    <>
      <p className="muted settings-hint">Give a person a link: opened once, it signs that browser in. No passwords. {me.signIn ? "Everyone signs in here, this computer too." : "On this computer nobody signs in; anyone using it is the owner."}</p>
      {local && <p className="settings-hint" role="note">{list?.hint ?? "This page is open at the computer itself: a link made here works only in browsers on this computer."}</p>}
      <form className="chat-actions" onSubmit={(e) => { e.preventDefault(); make(); }}>
        <input className="field-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Their name" aria-label="Name of the person" />
        <LevelChoice value={level} set={setLevel} label="What they may do" />
        <button type="submit" className="primary" disabled={!name.trim()}>Make a link</button>
      </form>
      <p className="muted settings-hint">{levelName(level)}: {LEVELS.find((l) => l.id === level)!.may}.</p>
      {error && <p className="error" role="alert">{error}</p>}
      {link && url && (
        <div role="group" aria-label="The new link">
          <p>For <strong>{link.person}</strong>, once, until {time(link.expires)}. It is shown only now; send it to them alone.</p>
          <div className="chat-actions">
            <input className="field-input" readOnly value={url} aria-label="Sign-in link" onFocus={(e) => e.target.select()} />
            <button type="button" className="mini" onClick={() => void navigator.clipboard.writeText(url).then(() => toast("Link copied"), () => setError("The browser didn't allow copying: select the link and copy it"))}>Copy</button>
            <button type="button" className="mini" onClick={() => setLink(undefined)}>Done</button>
          </div>
          <SignInCode key={link.id} link={link} url={url} invites={list?.invites ?? []} />
        </div>
      )}
      <h4>People</h4>
      {list && !list.people.length && <p className="muted">Nobody is here yet.</p>}
      <ul className="people-list" aria-label="People">
        {list?.people.map((p) => (
          <li key={p.name}>
            <div className="chat-actions">
              <strong>{p.name}</strong>
              <LevelChoice value={p.level} set={(l) => act(client.call("access.setLevel", { person: p.name, level: l }))} label={`What ${p.name} may do`} disabled={me.via === "device" && p.name === me.person} />
              {p.name !== me.person && <button type="button" className="mini" title="Off the list, with their devices and links. Their designs stay." aria-label={`Remove ${p.name}`} onClick={() => act(client.call("access.removePerson", { person: p.name }))}>Remove</button>}
            </div>
            <ul>
              {list.devices.filter((d) => d.person === p.name).map((d) => (
                <li key={d.id} className="chat-actions">
                  <span>{d.label}{d.current ? " (this one)" : d.connected ? " (connected)" : ""} <span className="muted">since {day(d.at)}, until {day(d.expires)}{d.idle ? `, idle since ${day(d.lastSeen)}` : ""}</span></span>
                  <button type="button" className="mini" aria-label={`Sign out ${p.name}'s ${d.label}`} onClick={() => (d.current ? void signOut(client, toast) : act(client.call("access.removeDevice", { id: d.id })))}>Sign out</button>
                </li>
              ))}
              {list.invites.filter((i) => i.person === p.name).map((i) => (
                <li key={i.id} className="chat-actions">
                  <span>Unused link <span className="muted">until {time(i.expires)}</span></span>
                  <button type="button" className="mini" aria-label={`Cancel ${p.name}'s link`} onClick={() => act(client.call("access.cancelInvite", { id: i.id }).then(() => link?.id === i.id && setLink(undefined)))}>Cancel</button>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </>
  );
}
