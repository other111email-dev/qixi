/**
 * "Gemini, free with your Google account" (Qixi Q0210): two steps for somebody who has never heard of an API key. Get it on Google's
 * page, paste it here; the server tries it and picks the model. While it isn't finished the person's choice is already
 * Gemini, so this page is there again when they come back from Google's, also when the phone has let go of Qixi's page meanwhile.
 */
import type { AiMine, AiOwn, SessionClient } from "@zhinu/core";
import { APP_SHELL } from "@zhinu/core/get-app";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { plainError } from "../plain-error.ts";
import { boxText } from "./box-text.ts";
import { geminiAway } from "./gemini-away.ts";

/** In the lists of AIs until there is a key. */
export const GEMINI_FREE = "Gemini, free with your Google account";
/** "Get API key" on https://aistudio.google.com/docs/api-key leads there (read 2026-12-29). */
const KEYS_PAGE = "https://aistudio.google.com/apikey", TERMS = "https://aistudio.google.com/docs/terms";
/** After this a check takes long because the key is new. */
const SLOW_MS = 6000;

type Client = Pick<SessionClient, "call">;
const Out = ({ to, children, className }: { to: string; children: string; className?: string }) => <a href={to} target="_blank" rel="noopener noreferrer" {...(className ? { className } : {})}>{children}</a>;

/** What was copied, if it can be a key: one piece, not a word and not an address. */
export const keyLike = (text: string): boolean => /^[\x21-\x7e]{20,1000}$/.test(text.trim()) && !/^https?:/i.test(text.trim());

export function Gemini({ client, mine, set, first, close }: { client: Client; mine: AiMine; set(m: AiMine): void; /** A first thing to ask, for the app that is open. */ first?: string | undefined; close?: (() => void) | undefined }) {
  const own = mine.own.gemini, [again, setAgain] = useState(false);
  return (
    <div className="chat-consent" role="group" aria-label="Gemini">
      {own && !again ? <Ready client={client} mine={mine} own={own} set={set} first={first} close={close} another={() => setAgain(true)} /> : <SetUp client={client} mine={mine} set={(m) => (setAgain(false), set(m))} cancel={own && (() => setAgain(false))} />}
    </div>
  );
}

/** The two steps. `away`: marks that the person went to Google's page, for the place these steps stand in. */
export function SetUp({ client, mine, set, cancel, away = geminiAway }: { client: Client; mine: AiMine; set(m: AiMine): void; cancel?: (() => void) | undefined; away?: Pick<typeof geminiAway, "went"> }) {
  // Without a clipboard to read (no https, some browsers, Android's web view and so the app, Q0180) the box is there from the start.
  const [box, setBox] = useState(() => typeof navigator === "undefined" || !navigator.clipboard?.readText || new RegExp(APP_SHELL).test(navigator.userAgent));
  const [key, setKey] = useState(""), [keep, setKeep] = useState(mine.own.gemini?.kept ?? true);
  const [busy, setBusy] = useState(false), [slow, setSlow] = useState(false), [error, setError] = useState("");
  const field = useRef<HTMLInputElement>(null), left = useRef(false), asked = useRef(false);
  // Once it is drawn, which may be later than the next moment. Not when it is there from the start: a phone's keyboard would jump up.
  const toBox = () => ((asked.current = true), setBox(true));
  useEffect(() => {
    if (box && asked.current) field.current?.focus();
  }, [box]);
  // Where it is known beforehand that reading is refused (a person's earlier no), no button that can't work.
  useEffect(() => {
    void Promise.resolve(navigator.permissions?.query({ name: "clipboard-read" as PermissionName })).then((p) => p?.state === "denied" && setBox(true), () => undefined);
  }, []);
  useEffect(() => {
    const away = () => (left.current = true);
    window.addEventListener("blur", away);
    return () => window.removeEventListener("blur", away);
  }, []);
  useEffect(() => {
    if (!busy) return setSlow(false);
    const t = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(t);
  }, [busy]);
  const use = async (text: string, pasted: boolean) => {
    setBusy(true);
    setError("");
    left.current = false;
    try {
      const m = await client.call("ai.own.set", { kind: "gemini", key: text.trim(), keep });
      // The key leaves the clipboard, unless they were elsewhere meanwhile and may have copied something else.
      if (pasted && !left.current) await navigator.clipboard.writeText("").catch(() => undefined);
      setKey("");
      set(m);
    } catch (e) {
      setError(`${plainError(e)}.`.replace(/([.?!])\.$/, "$1"));
    } finally {
      setBusy(false);
    }
  };
  const where = mine.hosted || !mine.computer ? "on this Qixi server" : "on this computer";
  const paste = async () => {
    setError("");
    let text: string;
    try {
      text = await navigator.clipboard.readText();
    } catch {
      toBox();
      return setError("Qixi can't read what you copied here. Hold your finger on the box, or right-click it, and choose Paste.");
    }
    if (!keyLike(text)) return setError(text.trim() ? "What you copied last isn't the key. On Google's page, press the copy button beside the key, then Paste here." : "Nothing is copied yet. On Google's page, press the copy button beside the key, then Paste here.");
    await use(text, true);
  };
  const submit = (e: FormEvent) => (e.preventDefault(), void use(key, false));
  return (
    <>
      <p>Free, but Google allows only a small amount each day. Google may use what you write, so nothing private.</p>
      <p><Out to={TERMS}>Google's terms</Out>: for people of 18 and over, "for professional or business purposes, not for consumer use". In the EEA, Switzerland and the UK only with a paid key.</p>
      <div className="agent-step">
        <strong>1. Get your key</strong>
        <p>Sign in, press the copy button beside your key, and come back. If you see projects, tap “1 key” beside Default Gemini Project first. No key at all? Press Create API key.</p>
        <div className="chat-actions" onClick={() => away.went()}><Out to={KEYS_PAGE} className="primary">Open Google's page</Out></div>
      </div>
      <div className="agent-step">
        <strong>2. Paste it here</strong>
        {box ? (
          <form onSubmit={submit}>
            <input ref={field} type="password" autoComplete="off" autoCapitalize="off" aria-label="Your Gemini key" placeholder="Your key" value={key} disabled={busy} onChange={(e) => setKey(e.target.value)} spellCheck={false} />
            <div className="chat-actions"><button type="submit" className="primary" disabled={busy || !key.trim()}>{busy ? "Checking…" : "Use it"}</button></div>
          </form>
        ) : (
          <div className="chat-actions">
            <button type="button" className="primary" disabled={busy} onClick={() => void paste()}>{busy ? "Checking…" : "Paste"}</button>
            {!busy && <button type="button" className="mini" onClick={toBox}>Use a box instead</button>}
          </div>
        )}
        {slow && <p role="status">A new key can take a minute before Google knows it. Qixi keeps trying; you don't have to do anything.</p>}
        {error && <p className="error" role="alert">{error}</p>}
      </div>
      <p className="muted">{keep ? `Your key is kept ${where} until you remove it${where === "on this computer" ? "" : "; whoever runs it could read it"}.` : `Your key is forgotten when ${where === "on this computer" ? "Qixi ends" : "you sign out"}.`}</p>
      <details>
        <summary>More about the key</summary>
        <div className="chat-actions"><button type="button" className={`chip${keep ? " on" : ""}`} aria-pressed={keep} disabled={busy} onClick={() => setKeep(!keep)}>Remember the key for next time</button></div>
        <p>
          It is used for your chats only.
          {mine.geminiAt ? ` This server sends it to ${mine.geminiAt}, not to Google itself: its admin set that.` : ""}
          {" "}A key that you pay for works too. EEA means the European Economic Area.
        </p>
      </details>
      {cancel && !busy && <div className="chat-actions"><button type="button" className="mini" onClick={cancel}>Cancel</button></div>}
    </>
  );
}

function Ready({ client, mine, own, set, first, close, another }: { client: Client; mine: AiMine; own: AiOwn; set(m: AiMine): void; first?: string | undefined; close?: (() => void) | undefined; another(): void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const send = (p: Promise<AiMine>) => {
    setBusy(true);
    p.then((m) => (set(m), setError("")), (e: Error) => setError(plainError(e))).finally(() => setBusy(false));
  };
  const words = first ?? "What can I do here?";
  return (
    <>
      <strong role="status">Gemini is ready.</strong>
      {own.unchecked && <p>Google knows your key, but was too busy to answer or today's free use is over. The first answer will show it.</p>}
      <p>Try this: {words}</p>
      <div className="chat-actions">
        <button type="button" className="primary" onClick={() => {
          boxText.set((t) => (t.trim() ? t : words));
          close?.();
        }}>Write it for me</button>
      </div>
      <label>
        Model
        <select data-kept aria-label="Model" value={own.model} disabled={busy} onChange={(e) => send(client.call("ai.own.set", { kind: "gemini", model: e.target.value }))}>
          {own.models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
      </label>
      <p className="muted">
        Free within Google's limits, with a key that you don't pay for; Google may then use what you write, so nothing private.{" "}
        {own.kept ? `Your key is kept ${mine.hosted || !mine.computer ? "on this Qixi server" : "on this computer"} until you remove it.` : "Your key is forgotten when you sign out or Qixi starts again."}
        {" "}Removing it here doesn't end it at Google: <Out to={KEYS_PAGE}>Google's page for keys</Out>
      </p>
      <div className="chat-actions">
        <button type="button" className="mini" onClick={another}>Another key…</button>
        <button type="button" className="mini" disabled={busy} onClick={() => send(client.call("ai.own.remove", { kind: "gemini" }))}>Remove the key</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}
