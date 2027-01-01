/**
 * "Add an AI" (Qixi Q0320): which one do you use, then only that one's ways, then only the steps of the way picked. What it sets up
 * is what the chat's own list always could (Q0080, Q0127, Q0210, Q0270); here is one path to it, by the names people know.
 */
import { type AiChoice, type AiMine, type AiProgram, CONNECT_AIS, type ConnectAi, kbAddress, type SessionClient } from "@zhinu/core";
import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { agentTakesChat } from "../account/ais.ts";
import { AGENTS, setupMessage } from "../chat/agent-forms.ts";
import { SetUp as GeminiSteps } from "../chat/Gemini.tsx";
import { NewBrowser } from "../chat/MyComputer.tsx";
import { ByHand, type Setup, setupStep, SetupState } from "../chat/OwnProgram.tsx";
import { REFRESH_MS } from "../chat/programs.ts";
import { Dialog } from "../kbs/KbWindow.tsx";
import { plainError } from "../plain-error.ts";
import { touchOnly } from "../shell/narrow.ts";
import { ALLOW_ANTIGRAVITY, ANTIGRAVITY_AS_IT_IS, type ConnectLines, connectStep, copyText, terminalAsks } from "./connect-line.ts";
import { CopyLine, UpdateConnect } from "./UpdateConnect.tsx";
import { type AddAiAsk, addAiAway } from "./open.ts";
import { CLAUDE_PHONE_HOW, CONNECT_RUNS_ON, CONNECT_SYSTEMS, isLocal, isOpenAi, type KeyOf, makers, type Mark, OPENAI, ownKind, type System, SYSTEMS, systemOf, type Way } from "./ways.ts";

type Client = Pick<SessionClient, "call" | "on" | "hello">;
interface Here { client: Client; mine: AiMine; set(m: AiMine): void; start(choice: AiChoice): void; /** Shows them round, by that AI, in the chat (Q0127). */ round(choice: AiChoice): void; /** Somebody new here (Q0540): the tour comes first. */ welcome: boolean; phone: boolean }

const sentence = (s: string) => `${s}.`.replace(/([.?!])\.$/, "$1");

export function AddAi({ client, at, close, chat, tour, example, models }: { client: Client; at: AddAiAsk; close(): void; chat(): void; tour(): void; example?: (() => void) | undefined; /** To the settings of this computer's own model, or of the server and its AIs. */ models(section?: "chat" | "people"): void }) {
  const [mine, setMine] = useState<AiMine>(), [error, setError] = useState("");
  const [maker, setMaker] = useState(at.maker), [way, setWay] = useState(at.way);
  const [phone] = useState(touchOnly);
  const [system, setSystem] = useState<System | undefined>(() => systemOf({ userAgent: navigator.userAgent, platform: navigator.platform }, phone));
  const load = useCallback(() => void client.call("ai.mine", {}).then((m) => (setMine(m), setError("")), (e: Error) => setError(plainError(e))), [client]);
  useEffect(() => {
    load();
    return client.on("ai", load);
  }, [client, load]);
  // Each step begins at its heading, for a keyboard and a screen reader too.
  const head = useRef<HTMLHeadingElement>(null), was = useRef(`${maker} ${way}`);
  useEffect(() => {
    const now = `${maker} ${way}`;
    if (was.current !== now) head.current?.focus();
    was.current = now;
  }, [maker, way]);

  const list = mine ? makers(mine, { phone, system }) : [];
  const m = list.find((x) => x.id === maker), one = m?.ways.length === 1 ? m.ways[0] : undefined, w = one ?? m?.ways.find((x) => x.id === way);
  // Connect asks which computer, unless one answers already.
  const asks = !!w && "connect" in w.does && !mine?.connect?.has;
  const back = w && !one ? () => setWay(undefined) : m ? () => (setMaker(undefined), setWay(undefined)) : undefined;
  const then = (go: () => void) => (choice: AiChoice) => {
    if (mine?.choice === choice) return go();
    void client.call("ai.choose", { choice }).then(go, (e: Error) => setError(plainError(e)));
  };
  const start = then(chat), round = then(tour), welcome = !!at.welcome;
  const here = mine && { client, mine, set: setMine, start, round, welcome, phone };
  return (
    <Dialog title={welcome && !m ? `Welcome to Qixi${client.hello.access?.person ? `, ${client.hello.access.person}` : ""}` : "Add an AI"} onClose={close} actions={<>{back && <button type="button" className="mini" onClick={() => (addAiAway.done(), setError(""), back())}>Back</button>}{welcome && !m && example && <button type="button" className="mini" onClick={example}>Look at an example first</button>}<button type="button" className="mini" onClick={close}>{welcome && !m ? "Later" : "Close"}</button></>}>
      <div className="add-ai" data-welcome={welcome || undefined}>
        {!mine ? <p role={error ? "alert" : "status"}>{error || "Loading…"}</p> : !m && welcome && mine.ready ? (
          <>
            <h5 ref={head} tabIndex={-1}>Your AI is ready</h5>
            <Cards><Card at="Next" title="A short tour"><p className="muted">It shows you round in the chat, one step at a time. Ask it anything on the way.</p><div className="chat-actions"><button type="button" className="primary" onClick={() => round(mine.choice)}>{ROUND}</button></div></Card></Cards>
          </>
        ) : !m ? (
          <>
            {welcome && <p>Design circuits, boards and mechanical parts here, with an AI that draws, checks and explains with you.</p>}
            <h5 ref={head} tabIndex={-1}>{welcome ? "Which AI do you use?" : "Which one do you use?"}</h5>
            <ul className="pick-list">
              {welcome && mine.server.filter((s) => !s.use.full).map((s) => <li key={s.id}><button type="button" onClick={() => void client.call("ai.choose", { choice: `server:${s.id}` }).then(setMine, (e: Error) => setError(plainError(e)))}><b>{s.name}</b><span className="muted">Shared with you here: nothing to set up</span></button></li>)}
              {list.map((x) => <li key={x.id}><button type="button" onClick={() => (setMaker(x.id), setWay(undefined))}><b>{x.name}</b><span className="muted">{x.line}</span></button></li>)}
            </ul>
            {welcome && <p className="muted">Everything can be used without an AI too. You can add one at any time in Your account.</p>}
            {isLocal(mine) && <p className="muted">A program on this computer (Claude Code, Codex, Antigravity, Copilot…) needs no key here: Settings, About says how it connects.</p>}
          </>
        ) : !w ? (
          <>
            <h5 ref={head} tabIndex={-1}>{m.name}</h5>
            <ul className="pick-list">
              {m.ways.map((x) => (
                <li key={x.id}>
                  <button type="button" onClick={() => setWay(x.id)}><b>{x.title}</b>{x.recommended && <span className="add-ai-best">Recommended</span>}<span className="muted">{phone && !("key" in x.does) && !("local" in x.does) ? "You set it up on your computer. " : ""}{x.words}</span><Marks way={x} /></button>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <>
            <h5 ref={head} tabIndex={-1}>{w.title}</h5>
            {asks && <WhichComputer system={system} set={setSystem} />}
            <p className="muted">{w.words}</p>
            <Marks way={w} />
            <Steps key={`${m.id} ${w.id} ${system}`} way={w} here={here!} name={m.name} system={system} models={models} window={() => setWay(m.ways.find((x) => "program" in x.does)?.id)} />
          </>
        )}
        {mine && error && <p className="error" role="alert">{error}</p>}
      </div>
    </Dialog>
  );
}

function Marks({ way }: { way: Way }) {
  const mark = (words: string, m: Mark | undefined) => m && <span className={m.yes ? "yes" : "no"}><b role="img" aria-label={m.yes ? "Yes:" : "No:"}>{m.yes ? "✓" : "✗"}</b> {words}{m.more}</span>;
  return way.phone || way.off ? <span className="add-ai-marks">{mark("Chat on your phone", way.phone)}{mark("Works with your computer off", way.off)}</span> : null;
}

function WhichComputer({ system, set }: { system: System | undefined; set(s: System): void }) {
  return (
    <div className="chat-actions add-ai-which" role="group" aria-label="Which computer is it for?">
      <span>Which computer is it for?</span>
      {SYSTEMS.map((s) => <button key={s.id} type="button" className={`chip${system === s.id ? " on" : ""}`} aria-pressed={system === s.id} onClick={() => set(s.id)}>{s.name}</button>)}
    </div>
  );
}

function Steps({ way, here, name, system, models, window }: { way: Way; here: Here; name: string; system: System | undefined; models(section?: "chat" | "people"): void; /** To the same program's other way. */ window(): void }) {
  const d = way.does;
  if ("key" in d) return d.key === "gemini" ? <GeminiKey here={here} /> : <Key of={d.key} name={name} here={here} />;
  if ("local" in d && here.mine.hosted) return (
    <Cards>
      <Card at="Step 1" title="Start it on the server"><p className="muted">Its program (Ollama, llama.cpp…) runs there, not on the computer you sit at.</p></Card>
      <Card at="Step 2" title="Choose it for yourself"><p className="muted">In Settings, under Chat and models, choose its model.</p><div className="chat-actions"><button type="button" className="primary" onClick={() => models("chat")}>Open Settings</button></div></Card>
      <Card at="If you like" title="Open it to others"><p className="muted">In Settings, under Server, add it as a Server AI and say who may use it. It is in their list then.</p><div className="chat-actions"><button type="button" className="mini" onClick={() => models("people")}>Open the server's AIs</button></div></Card>
    </Cards>
  );
  if ("local" in d) return <Cards><Card at="Step 1" title="Choose it in Settings"><p className="muted">Start your model's program, then choose the model under Chat and models.</p><div className="chat-actions"><button type="button" className="primary" onClick={() => models()}>Open Settings</button></div></Card></Cards>;
  if ("program" in d) return <OnComputer phone={here.phone}><Program name={d.program} inside={d.inside} here={here} {...(way.id === "claude-code" ? { more: CLAUDE_PHONE_HOW } : {})} /></OnComputer>;
  if (here.mine.connect?.has || (system && CONNECT_RUNS_ON.includes(system))) return <Connect ai={d.connect} here={here} />;
  if (!system) return null;
  return <Cards><Card at={`On ${SYSTEMS.find((s) => s.id === system)!.name}`} title="Not there yet"><p>Qixi Connect runs on {CONNECT_SYSTEMS} only for now. {CONNECT_AIS[d.connect]} works in Qixi from its own window there.</p><div className="chat-actions"><button type="button" className="primary" onClick={window}>Use its own window</button></div></Card></Cards>;
}

const Cards = ({ children }: { children: ReactNode }) => <div className="add-ai-steps">{children}</div>;
const Card = ({ at, title, children, done }: { at: string; title: string; children: ReactNode; done?: boolean }) => (
  <section className={`add-ai-step${done ? " done" : ""}`} aria-label={`${at}: ${title}`}><span className="muted">{at}</span><strong {...(done ? { role: "status" } : {})}>{title}</strong>{children}</section>
);
const ROUND = "Show me round";
/** One that answers in Qixi's chat, there to be used. */
const named = (name: string | undefined) => (name === undefined ? {} : { name });
const Ready = ({ title, words, choice, here, children }: { title: string; words: ReactNode; choice: AiChoice; here: Here; children?: ReactNode }) => (
  <Cards><Card at="Done" title={title} done><p className="muted">{words}</p><div className="chat-actions">
    <button type="button" className={here.welcome ? "primary" : "mini"} style={here.welcome ? undefined : { order: 1 }} onClick={() => here.round(choice)}>{ROUND}</button>
    <button type="button" className={here.welcome ? "mini" : "primary"} onClick={() => here.start(choice)}>Start chatting</button>{children}
  </div></Card></Cards>
);

/** What needs a computer, on a phone: where to go instead. */
function OnComputer({ phone, children }: { phone: boolean; children: ReactNode }) {
  const [show, setShow] = useState(!phone);
  if (show) return <>{children}</>;
  return (
    <Cards>
      <Card at="On your computer" title="Open Qixi there">
        <p>Open {location.host} on your computer and choose this there.</p>
        <div className="chat-actions"><button type="button" className="mini" onClick={() => setShow(true)}>Show the setup here anyway</button></div>
      </Card>
    </Cards>
  );
}

function GeminiKey({ here }: { here: Here }) {
  const own = here.mine.own.gemini, [again, setAgain] = useState(false);
  if (own && !again) return (
    <Ready title={own.unchecked ? "Your key is saved" : "Gemini is ready"} choice="own:gemini" here={here} words={own.unchecked ? "Google knows your key, but was too busy to answer or today's free use is over. The first answer will show it." : isLocal(here.mine) ? "Chat with it in Qixi." : "Chat with it in Qixi, on any device."}>
      <button type="button" className="mini" onClick={() => setAgain(true)}>Another key…</button>
    </Ready>
  );
  return <div className="add-ai-gemini"><GeminiSteps client={here.client} mine={here.mine} away={addAiAway} set={(m) => (addAiAway.done(), setAgain(false), here.set(m))} cancel={own && (() => setAgain(false))} /></div>;
}

/** Its service refused the key: said without the service's own words, which are for programmers. */
const refused = (e: unknown, service: string) => (/refused this key/.test(e instanceof Error ? e.message : "") ? `${service} doesn't accept this key. Copy it again there, so that all of it comes along, or make a new one.` : sentence(plainError(e)));

function Key({ of, name, here }: { of: Exclude<KeyOf, "gemini">; name: string; here: Here }) {
  const { client, mine, set } = here, kind = ownKind(of), held = mine.own[kind];
  // An OpenAI key and another service are kept in the same place: Qixi holds one of them for a person.
  const other = kind === "compat" && held && isOpenAi(held.baseUrl) !== (of === "openai") ? held : undefined, own = other ? undefined : held;
  const [again, setAgain] = useState(false), [address, setAddress] = useState(""), [key, setKey] = useState("");
  const [askModel, setAskModel] = useState(false), [model, setModel] = useState(""), [pickModel, setPickModel] = useState(false);
  const [keep, setKeep] = useState(held?.kept ?? true), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const maker = of === "openai" ? "OpenAI" : of === "anthropic" ? "Anthropic" : "The service", local = isLocal(mine);
  const send = async (p: Parameters<typeof set_>[0]) => {
    setBusy(true);
    setError("");
    try {
      const m = await set_(p);
      setKey("");
      setAgain(false);
      set(m);
      return m;
    } catch (e) {
      setError(refused(e, maker));
      if (/type the model's name/.test((e as Error).message)) setAskModel(true);
      return undefined;
    } finally {
      setBusy(false);
    }
  };
  const set_ = (p: { key?: string; baseUrl?: string; model?: string; keep?: boolean }) => client.call("ai.own.set", { kind, ...p });
  const use = async (e: FormEvent) => {
    e.preventDefault();
    const m = await send({ keep, ...(key.trim() ? { key: key.trim() } : {}), ...(of === "openai" ? { baseUrl: OPENAI } : of === "service" ? { baseUrl: address.trim() } : {}), ...(model.trim() ? { model: model.trim() } : {}) });
    // Such a list has models in it that can't chat, in any order, so the person says which.
    if (m && kind === "compat" && !model.trim() && (m.own.compat?.models.length ?? 0) > 1) (setPickModel(true), setModel(""));
  };
  if (own && pickModel) return (
    <Cards>
      <Card at="Step 2" title="Which model?">
        <p className="muted">The key works. These are the models it has; choose one that can chat.</p>
        <select className="field-input" aria-label="Model" value={model} disabled={busy} onChange={(e) => setModel(e.target.value)}>
          <option value="">Choose…</option>
          {own.models.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
        <div className="chat-actions"><button type="button" className="primary" disabled={busy || !model} onClick={() => void send({ model }).then((m) => m && setPickModel(false))}>Use this one</button></div>
        {error && <p className="error" role="alert">{error}</p>}
      </Card>
    </Cards>
  );
  if (own && !again) return (
    <Ready title={own.unchecked ? "Your key is saved" : `${of === "service" ? "Your model" : name} is ready`} choice={`own:${kind}`} here={here} words={<>{own.unchecked ? "Its service doesn't say whether a key is right: the first answer will show it." : local ? "Chat with it in Qixi." : "Chat with it in Qixi, on any device where you are signed in."} It uses {own.models.find((x) => x.id === own.model)?.name ?? own.model}.</>}>
      {own.models.length > 1 && <button type="button" className="mini" onClick={() => (setModel(own.model), setPickModel(true))}>Another model…</button>}
      <button type="button" className="mini" onClick={() => (setModel(""), setAddress(own.baseUrl ?? ""), setAgain(true))}>Another key…</button>
    </Ready>
  );
  const where = local ? "on this computer" : "on this Qixi server";
  return (
    <Cards>
      <Card at="Step 1" title={of === "service" ? "Give its address and your key" : `Paste your ${maker} key`}>
        <form onSubmit={(e) => void use(e)}>
          {of === "service" && <input className="field-input" aria-label="Address of the service" placeholder="https://…" value={address} disabled={busy} onChange={(e) => setAddress(e.target.value)} spellCheck={false} autoCapitalize="off" />}
          <input className="field-input" type="password" autoComplete="off" autoCapitalize="off" aria-label="Your key" placeholder="Your key" value={key} disabled={busy} onChange={(e) => setKey(e.target.value)} spellCheck={false} />
          {askModel && <input className="field-input" aria-label="The model's name" placeholder="The model's name" value={model} disabled={busy} onChange={(e) => setModel(e.target.value)} spellCheck={false} />}
          <div className="chat-actions">
            <button type="submit" className="primary" disabled={busy || (of === "service" ? !address.trim() : !key.trim())}>{busy ? "Checking…" : "Use it"}</button>
            {own && <button type="button" className="mini" disabled={busy} onClick={() => setAgain(false)}>Cancel</button>}
          </div>
        </form>
        {error && <p className="error" role="alert">{error}</p>}
        {other && <p>This takes the place of {isOpenAi(other.baseUrl) ? "your OpenAI key" : `your key for ${other.baseUrl}`}: Qixi holds one of these two for you.</p>}
        <p className="muted">
          For your chats only. {keep ? `Kept ${where} until you remove it.` : `Forgotten when ${local ? "Qixi ends" : "you sign out"}.`}{local ? "" : " Whoever runs this server could read it."}
          {of === "anthropic" && mine.anthropicAt ? ` This server sends it to ${mine.anthropicAt}, not to Anthropic itself: its owner set that.` : ""}
        </p>
        <details>
          <summary>More about the key</summary>
          <div className="chat-actions"><button type="button" className={`chip${keep ? " on" : ""}`} aria-pressed={keep} disabled={busy} onClick={() => setKeep(!keep)}>Remember the key for next time</button></div>
          {keep && !local && <p className="muted">A full backup of the server holds it too.</p>}
          {of === "service" && <p className="muted">An address on this server or on its home network can't be used, unless whoever runs it allowed that.</p>}
        </details>
      </Card>
    </Cards>
  );
}

/** The person's programs, asked again while they can be seen: whether one is in now is what somebody waits for here. */
function usePrograms(client: Client) {
  const [list, setList] = useState<AiProgram[]>([]), [lost, setLost] = useState("");
  const [newest, setNewest] = useState<{ code: string | undefined; asked: number }>();
  const load = useCallback(() => {
    const asked = Date.now();
    return client.call("ai.programs", {}).then((r) => (setList(r.programs), setNewest({ code: r.code, asked }), setLost("")), (e: Error) => setLost(sentence(plainError(e))));
  }, [client]);
  useEffect(() => {
    void load();
    const t = setInterval(() => document.visibilityState === "visible" && void load(), REFRESH_MS);
    return () => clearInterval(t);
  }, [load]);
  const end = (id: string) => client.call("ai.program.end", { id }).then((r) => setList(r.programs));
  /** A code made here that a newer one of the person's, from another window, has ended. An answer asked for before it was made says nothing of it. */
  const ended = (m: { id: string; at: number } | undefined) => !!m && !!newest?.code && newest.asked >= m.at && newest.code !== m.id && !list.some((p) => p.id === m.id);
  return { list, lost, end, load, ended };
}

/** One that has its own window (Q0127): a message to paste into it, and it connects itself. */
function Program({ name, inside, here, more }: { name: string; inside: string; here: Here; more?: string }) {
  const { client, mine, set } = here, { list, lost, end, load, ended } = usePrograms(client);
  const [setup, setSetup] = useState<Setup>(), [copied, setCopied] = useState(false), [error, setError] = useState(""), [tour, setTour] = useState(false);
  const copy = (text: string) => copyText(text, () => (setCopied(true), setError("")), setError);
  const make = () => void client.call("ai.program.code", {}).then((r) => {
    const page = r.url ? r.url.replace(/\/mcp$/, "/connect.md") : `${location.origin}${kbAddress("/connect.md")}`, text = setupMessage(page, r.code);
    setSetup({ id: r.id, text, at: Date.now() });
    setCopied(false);
    copy(text);
  }, (e: Error) => setError(sentence(plainError(e))));
  const stop = (id: string) => void end(id).then(() => setSetup(undefined), (e: Error) => setError(sentence(plainError(e))));
  const got = setup && list.find((p) => p.id === setup.id), done = !!setup && setupStep(setup.at, Date.now(), got) === "connected";
  // Whoever has no AI for Qixi's own box has this one now; anybody else keeps the one they chose there.
  const none = agentTakesChat(mine);
  useEffect(() => {
    if (done && none) void client.call("ai.choose", { choice: "program" }).then(set, () => undefined);
  }, [done]);
  const said = (error || lost) && <p className="error" role="alert">{error || lost}</p>;
  if (done) return (
    <Cards>
      <Card at="Done" title={`${name} is ready`} done>
        <p className="muted">Chat in its own window. What it draws shows up here. {more}</p>
        <div className="chat-actions"><button type="button" className="primary" onClick={() => copyText("Start the Qixi tour", () => setTour(true), () => setTour(true))}>Take the tour</button></div>
        {tour && <p role="status">Type or paste this in {inside}: <b>Start the Qixi tour</b></p>}
        <p>It calls itself {got!.name}.</p>
        <div className="chat-actions"><button type="button" className="mini" onClick={() => stop(got!.id)}>Not you? End it</button></div>
        {said}
      </Card>
    </Cards>
  );
  const others = list.filter((p) => !p.computer && p.lastSeen && p.id !== setup?.id);
  return (
    <>
      <Cards>
        <Card at="Step 1" title="Copy the message">
          <p className="muted">It asks {inside} to connect itself. It holds a code that works once, for 15 minutes. Only paste what you copied here yourself.</p>
          <div className="chat-actions"><button type="button" className="primary" onClick={make}>{setup ? "Copy a new message" : "Copy the message"}</button></div>
          {!setup && said}
        </Card>
        <Card at={`Step 2, in ${inside}`} title="Paste it and send">
          {ended(setup) ? <p role="status">This message has ended: a newer one was made in another window. Copy a new one.</p> : setup ? <><SetupState setup={setup} program={got} copied={copied} copy={() => copy(setup.text)} end={() => stop(setup.id)} />{said}</> : <p className="muted">It asks you to allow three things: reading a page on {location.host}, a command or two that connect it, and a change to its own settings. This page changes by itself when it is in.</p>}
        </Card>
      </Cards>
      {!!others.length && <p className="muted">Connected already: {others.map((p) => p.name).join(", ")}. To end one: Your account, Your AIs.</p>}
      <details>
        <summary>Set it up by hand</summary>
        <ByHand client={client} first={AGENTS.find((a) => a.name === name)?.id ?? "another"} admin={mine.computer} made={() => void load()} />
      </details>
    </>
  );
}

/** By the name its person knows, and whom their words go to. */
const THERE = { codex: { ready: "ChatGPT is ready", maker: "OpenAI" }, claude: { ready: "Claude Code is ready", maker: "Anthropic" }, antigravity: { ready: "Antigravity is ready", maker: "Google" } } as const satisfies Record<ConnectAi, object>;
/** Through Qixi Connect (Q0270, Q0470): it answers in Qixi's own chat. */
function Connect({ ai, here }: { ai: ConnectAi; here: Here }) {
  const { client, mine, set } = here, c = mine.connect, it = c?.ais.find((a) => a.ai === ai), name = CONNECT_AIS[ai];
  const { list, lost, load, ended } = usePrograms(client), [more, setMore] = useState(false), connected = !!c?.connected;
  // Its name, and that the line was used, at once and not at the next look.
  useEffect(() => void ((connected || c?.old?.length) && load()), [connected, c?.old?.length, load]);
  const [made, setMade] = useState<ConnectLines & { id: string; at: number }>(), [copied, setCopied] = useState(""), [error, setError] = useState(""), [show, setShow] = useState(!here.phone);
  const paired = !!made && list.some((p) => p.id === made.id), computers = list.filter((p) => p.computer);
  // What is on the computer comes a moment after it is connected, and again when somebody has signed in there.
  const waits = (paired || !!c?.has) && !(c?.connected && it?.state === "ready");
  useEffect(() => {
    if (!waits) return;
    const look = () => void client.call("ai.mine", {}).then(set, () => undefined), t = setInterval(() => document.visibilityState === "visible" && look(), REFRESH_MS);
    look();
    return () => clearInterval(t);
  }, [waits, client]);
  if (!c) return mine.connectNew ? <NewBrowser /> : null;
  const notRooms = c.computers?.find((x) => x.notInRooms?.includes(ai));
  if (notRooms && !more && !made) return <Cards><Card at="Now" title="Update Connect"><p role="status">{name} is there, but its Qixi Connect is too old. This page changes by itself.</p><UpdateConnect client={client} {...named(computers.find((p) => p.id === notRooms.id)?.name)} /></Card></Cards>;
  if (c.connected && it?.state === "ready" && (!more || paired)) return <Ready title={THERE[ai].ready} words={`${ai === "codex" ? "Through Codex on" : "It runs on"} ${computers.length === 1 ? computers[0]!.name : "your computer"}. It answers while that is on and awake.`} choice={`connect:${ai}`} here={here}><button type="button" className="mini" onClick={() => (setMade(undefined), setMore(true))}>Connect another computer</button></Ready>;
  const copy = (text: string) => copyText(text, () => (setCopied(text), setError("")), setError);
  // Asked for at a press: a new code ends the one before.
  const make = () => void client.call("ai.program.code", { computer: true }).then((r) => {
    const lines = connectStep(r.url ? r.url.replace(/\/mcp$/, "") : `${location.origin}${kbAddress("/")}`.replace(/\/$/, ""), r.code, r.setup);
    setMade({ ...lines, id: r.id, at: Date.now() });
    setCopied("");
    if (lines.line) copy(lines.line);
  }, (e: Error) => setError(sentence(plainError(e))));
  const line = (text: string, label: string) => <CopyLine text={text} label={label} copied={copied === text} copy={copy} />;
  // An old program can use a line too: that line is used up then, and Step 1 is there for the one that brings the new program.
  // And one from before the switch for Antigravity needs the newer program for it (Q0571).
  const switches = ai === "antigravity" ? (c.computers ?? []) : [], is = (s: "off" | "asks") => switches.some((x) => x.antigravity === s), before = !!switches.length && switches.every((x) => x.newer && !x.antigravity);
  const old = before || (paired ? !!c.old?.includes(made!.id) : !!c.old?.length), asks = !more && is("asks"), now = paired ? undefined : made;
  const gone = ended(now), over = gone || (!!now && setupStep(now.at, Date.now(), undefined) === "over"), has = c.has || paired;
  const state = more || !has ? undefined : before ? "Your computer is connected, but its Qixi Connect is from before Antigravity could be chosen here." : asks ? "Antigravity is there, and waits for your yes on that computer." : is("off") ? "Antigravity is turned off for your computer. Turn it on in Your account." : !c.connected ? (old ? c.why : paired ? `Your computer is connected. Looking for ${name}…` : (c.why ?? "Your computer isn't connected now. Is it on and awake?")) : it?.state === "signedOut" ? `Your computer is connected, but ${name} there isn't signed in. Open it there and sign in.`
    // One that says nothing of it: its person hasn't said yes there, Qixi Connect there is from before it, or it has only just been connected.
    : ai === "claude" && !it ? "Your computer is connected, but says nothing of Claude Code. It asks you there first: type ~/.local/bin/qixi-connect allow claude in a terminal there. If it doesn't know that, its Qixi Connect is an older one: make a new line below and paste it there." : `Your computer is connected, but ${name} isn't on it. Install it there and sign in.`;
  if (!show) return (
    <Cards>
      <Card at="On your computer" title="Open Qixi there">
        <p>Open {location.host} on your computer and choose this there. This page changes by itself when it is done.</p>
        {state && <p role="status">{state}</p>}
        {has && !paired && !old && !c.connected && <p>It is on, and still not connected? Type this in a terminal there: <code>~/.local/bin/qixi-connect start</code></p>}
        {asks && <p>Type this in a terminal there: <code>{ALLOW_ANTIGRAVITY}</code></p>}
        <div className="chat-actions"><button type="button" className="mini" onClick={() => setShow(true)}>Show the setup here anyway</button></div>
      </Card>
    </Cards>
  );
  // It is set up and doesn't run: after a "no" to starting by itself, or as the computer sleeps.
  const asleep = has && !paired && !old && !c.connected;
  return (
    <Cards>
      {asleep ? <Card at="On your computer" title="Start Qixi Connect">
        <p role="status">{state}</p>
        <p>If it is, type this in a terminal there. It starts now, and by itself each time you sign in to that computer:</p>
        {line("~/.local/bin/qixi-connect start", "The command that starts Qixi Connect")}
        <p className="muted">This page changes by itself.</p>
      </Card> : state && <Card at="Now" title={old ? "A newer Qixi Connect is needed" : "Nearly there"}><p role="status">{state} This page changes by itself.</p>{asks && <><p>Type this in a terminal there:</p>{line(ALLOW_ANTIGRAVITY, "The command that allows Antigravity")}</>}</Card>}
      {(!paired || old) && <>
        <Card at="Step 1, on your computer" title="Copy this line into a terminal">
          {!now ? <p className="muted">One line. It gets Qixi's small program from here, checks it and starts it. It works once, for 15 minutes.</p>
            : over ? <p role="status">{gone ? "This line has ended: a newer one was made in another window." : "This line is over: it worked for 15 minutes."}</p>
            : now.line ? <>{line(now.line, "The line for the terminal")}<p className="muted">It works once, for 15 minutes. Give it to nobody: it lets a computer work here as you.</p></>
            : <p role="alert">This Qixi can't hand out its program for your computer yet. Tell whoever runs it.</p>}
          <div className="chat-actions"><button type="button" className={(now && !over) || (has && !old) ? "mini" : "primary"} onClick={make}>{now ? "Make a new line" : old ? "Copy a new line" : has ? "Connect another computer" : "Copy the line"}</button></div>
          {now && !over && <details><summary>I have Qixi Connect already</summary><p className="muted">This only connects it and doesn't update it: the line above does both. Type <code>qixi-connect pair</code> in a terminal, and paste this when it asks:</p>{line(now.have, "The line for Qixi Connect")}</details>}
        </Card>
        {(!asleep || (now && !over)) && <Card at="Step 2, in the terminal" title="Say yes">
          <pre className="term" aria-label="What the terminal asks">{terminalAsks(location.host, client.hello.access?.person ?? "you", ai)}</pre>
          <p className="muted">{ai === "antigravity" ? "Install Antigravity there and sign in first: then it asks about it." : `No ${name} yet, or not signed in? It says what to do, then goes on by itself.`}</p>
          {now && !over && <p role="status"><strong>Waiting for your computer…</strong> This page changes by itself when it is in.</p>}
        </Card>}
      </>}
      {(error || lost) && <p className="error" role="alert">{error || lost}</p>}
      <p className="muted">Your words go to your computer, and from there to {THERE[ai].maker}. Its sign-in stays on your computer. Whoever runs this server could send work to your computer too.{ai === "antigravity" && ` ${ANTIGRAVITY_AS_IT_IS}`}</p>
    </Cards>
  );
}
