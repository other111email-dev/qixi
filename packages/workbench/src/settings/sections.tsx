/**
 * The Settings sections both tools have (batch 12 item 13, Zhinü D0295–D0297, Niulang D0047–D0048). Each is
 * built from the session (one command per change, Zhinü D0004) and what the tool passes in; each setting says
 * who it applies to (D0296). Zhinü's Features page (D0127) is the Add-ons and Agents ask sections now.
 */
import { said } from "@zhinu/core/words";
import { type ClockChoice, CLOCKS, clockWords, setClockChoice, useClockChoice } from "./clock.ts";
import { ACCOUNT_TITLE } from "../account/account-open.ts";
import { kbIdHere, kbPage } from "../kbs/kbs.ts";
import { lazyPanel } from "../lazy-panel.tsx";
import { actorLabel, type Actor, type AlwaysRule, CLAUDE_CODE_MODE_DEFAULT, CLAUDE_CODE_MODES, type ClaudeCodeMode, type CommandUsage, type FeatureInfo, type FeaturesState, PLOT_GESTURE_ACTIONS, PLOT_GESTURES, type PlotGesture, type PlotGestureAction, type Prefs, resolvePlotMouse, type SessionClient, type AccessMe, kbAddress, kbPrefix } from "@zhinu/core";
import { type ReactNode, useEffect, useState } from "react";
import { COMPANION_DEFAULTS, type CompanionSettings } from "../companion/settings.ts";
import { setKeyStripHidden, useKeyStripHidden } from "../commands/registry.ts";
import { GetSharedParts, useSharedLibrary } from "../library/GetSharedParts.tsx";
import { AGENT_MODES } from "../chat/agent-modes.ts";
import { GetApp } from "../get-app.tsx";
import { ModelSettingsForm } from "./ModelSettings.tsx";
import { NewerQixi } from "./NewerQixi.tsx";
import { ReportProblem } from "./ReportProblem.tsx";
import { Setting, type SettingsSection } from "./Settings.tsx";
import type { ShellTheme } from "../shell/ShellBar.tsx";
import { LanguageSetting } from "../shell/language.tsx";
import { ThisDevice } from "../shell/ThisDevice.tsx";

// Not on the first screen: loaded when the section is first shown.
const BackupsSection = lazyPanel(() => import("./Backups.tsx"), "BackupsSection");
const NoticesSection = lazyPanel(() => import("../notices/NoticesSection.tsx"), "NoticesSection");
const PeopleSection = lazyPanel(() => import("./People.tsx"), "PeopleSection");
const ReportsSection = lazyPanel(() => import("../safety/ReportsSection.tsx"), "ReportsSection");
const ServerSection = lazyPanel(() => import("./Server.tsx"), "ServerSection");
const AccountSection = lazyPanel(() => import("./People.tsx"), "AccountSection");
/** Owners of a Qixi where people sign in have this page; it holds People and devices too. */
const hasServerPage = (me: AccessMe | undefined): boolean => me?.level === "owner" && me.signIn;

/** What the sections need of the session (Zhinü's client, or Niulang's with its own methods too). */
export type SettingsClient = Pick<SessionClient, "call" | "on" | "hello" | "closed">;

/** What someone who isn't the owner finds in Settings (Qixi Q0058): their own choices; the rest is refused to them. */
const FOR_EVERYONE = ["account", "hotkeys", "display", "notices", "companion", "about", "plot"];
/** Whoever owns the knowledge base, on a server with several (Q0140): what is about it alone. */
const FOR_ITS_OWNER = ["addons"];

export type SettingsApp = "zhinu" | "niulang";
const APP_NAME: Record<SettingsApp, string> = { zhinu: "Zhinü", niulang: "Niulang" };

/** Which tool an add-on belongs to: Niulang's carry `app: "niulang"` (Niulang D0048); the rest are Zhinü's. */
export const appOf = (m: Pick<FeatureInfo, "app">): SettingsApp => (m.app === "niulang" ? "niulang" : "zhinu");

/** Where the source of the add-on setting is, in words (as Zhinü's Features page said it). */
const SOURCE: Record<FeaturesState["source"], string> = {
  kb: "This knowledge base's setting.",
  env: "Set by $ZHINU_FEATURES for this server; a change here is saved for the knowledge base.",
  user: "Your default (no setting in this knowledge base yet).",
  checkout: "Running from a source checkout, so every add-on is on (Zhinü D0138); nothing is saved until you change one.",
  detected: "Turned on because this knowledge base already has their data; nothing is saved until you change one.",
  default: "The bare default: every add-on off.",
};

/** The session's add-ons, live (`features.list`, then every "features" and "featuresPending" event). */
export function useFeaturesState(client: SettingsClient | undefined): FeaturesState | undefined {
  const [f, setF] = useState<FeaturesState>();
  useEffect(() => {
    if (!client) return;
    let live = true;
    client.call("features.list", {}).then((x) => live && setF(x), () => undefined);
    const offs = [client.on("features", (x) => setF(x)), client.on("featuresPending", (pending) => setF((x) => (x ? { ...x, pending } : x)))];
    return () => { live = false; offs.forEach((o) => o()); };
  }, [client]);
  return f;
}

export interface SharedSectionsOptions {
  app: SettingsApp;
  client: SettingsClient;
  me: Actor;
  features: FeaturesState | undefined;
  /** Agents waiting for the shared parts (useSharedAsks). */
  sharedAsks: number;
  /** People who ask to join (useJoinAsks). */
  joinAsks: number;
  /** Reports that no admin has done yet (useOpenReports). */
  reports?: number;
  /** Engineers change workspace and computer settings (Zhinü D0069). */
  admin: boolean;
  prefs: Prefs;
  setPrefs(patch: Prefs): void;
  toast(text: string): void;
  theme: { choice: ShellTheme; set(c: ShellTheme): void };
  /** The tool's keys (its HotkeyTable with its own choices), under Hotkeys. */
  hotkeys: ReactNode;
  /** The session map's view (Zhinü D0437: it is a Settings section now); the add-on's off message shows without it. */
  sessionMap?: ReactNode;
  /** More display choices of the tool's own, under Display. */
  display?: ReactNode;
  /** The tool's core, for the Add-ons section's "always on" list (Zhinü's come from the session). */
  core?: { name: string; description: string }[];
  /** Add-ons the tool has named but not built (Niulang D0006 §3): listed, with nothing to turn on. */
  planned?: { id: string; name: string }[];
}

const LOCKED = "Engineers change this (Zhinü D0069).";

/** Add-ons (Zhinü D0127, D0138; Niulang D0047, D0048): this tool's, then the other tool's when the server has both. */
export function AddonsSection({ o }: { o: SharedSectionsOptions }) {
  const { features, client, admin, toast } = o;
  const [busy, setBusy] = useState<string>();
  if (!features) return <p className="muted">Loading…</p>;
  const name = (id: string) => said(features.modules.find((m) => m.id === id)?.name ?? id);
  const set = (id: string, on: boolean) => {
    setBusy(id);
    client.call("features.set", { id, on }).then((r) => toast(r.message), (e: Error) => toast(e.message)).finally(() => setBusy(undefined));
  };
  const addons = features.modules.filter((m) => !m.core);
  const mine = addons.filter((m) => appOf(m) === o.app), theirs = addons.filter((m) => appOf(m) !== o.app);
  const other: SettingsApp = o.app === "zhinu" ? "niulang" : "zhinu";
  const row = (m: FeatureInfo) => (
    <div key={m.id} className="rv feature" data-feature={m.id}>
      <div className="rv-head">
        <button
          className={`chip${m.on ? " on" : ""}`}
          aria-pressed={m.on}
          aria-label={`${said(m.name)}: ${m.on ? "on" : "off"}`}
          disabled={!admin || busy === m.id || (m.on && m.neededBy.length > 0)}
          title={m.on && m.neededBy.length ? `Needed by ${m.neededBy.map(name).join(", ")}` : m.on ? "Turn off (its data is kept)" : "Turn on"}
          onClick={() => set(m.id, !m.on)}
        >
          {m.on ? "On" : "Off"}
        </button>
        <span className="rv-kind">{said(m.name)}</span>
        {m.files > 0 && <span className="badge" title={m.on ? "Files of this add-on in the knowledge base" : "Its files are kept while it is off"}>{m.files} file{m.files > 1 ? "s" : ""}{m.on ? "" : ", kept"}</span>}
      </div>
      <div className="rv-title">{said(m.description)}</div>
      <div className="muted feature-why">
        {m.on && m.neededBy.length > 0 && <>Stays on while {m.neededBy.map(name).join(", ")} {m.neededBy.length > 1 ? "are" : "is"} on. </>}
        {m.depends.length > 0 && <>Needs {m.depends.map(name).join(", ")}. </>}
        {said(m.why)} <span title="Decision records (DECISIONS.md lists them by id)">{m.decisions.map((d) => (/^\d/.test(d) ? `D${d}` : d)).join(" ")}</span>
      </div>
    </div>
  );
  const core = o.core ?? features.modules.filter((m) => m.core && appOf(m) === o.app);
  return (
    <div className="agents features" aria-label="Add-ons">
      <Setting id="addons-all" label="Every add-on" scope="kb" {...(!admin ? { locked: LOCKED } : {})} hint={<>{SOURCE[features.source]}{features.all ? " All on, including add-ons added later." : ""} Turning one off keeps its files; they come back when it is on again.{features.file ? <> Kept in <code>{features.file}</code>, one file for Zhinü and Niulang (Niulang D0048).</> : null}</>}>
        <button className="mini" disabled={!admin || busy === "all" || !!features.all} title="Every add-on of both tools, including ones added later" onClick={() => set("all", true)}>All on</button>
        <button className="mini" disabled={!admin || busy === "all" || features.on.length === 0} title="Back to the core only; data is kept" onClick={() => set("all", false)}>All off</button>
      </Setting>
      <section aria-label={`${APP_NAME[o.app]}'s add-ons`}>
        <h4>{APP_NAME[o.app]}'s add-ons</h4>
        {mine.length ? mine.map(row) : <p className="muted">None on this server.</p>}
        {o.planned && o.planned.length > 0 && (
          <p className="muted" aria-label="Planned add-ons">Planned, nothing to turn on yet: {o.planned.map((p) => p.name).join(", ")}.</p>
        )}
      </section>
      {theirs.length > 0 && (
        <section aria-label={`${APP_NAME[other]}'s add-ons`}>
          <h4>{APP_NAME[other]}'s add-ons <span className="muted">(the same server and knowledge base)</span></h4>
          {theirs.map(row)}
        </section>
      )}
      <section aria-label="Core (always on)">
        <h4>Core (always on)</h4>
        {core.map((m) => (
          <div key={m.name} className="rv feature">
            <div className="rv-head"><span className="rv-kind">{said(m.name)}</span></div>
            <div className="rv-title">{said(m.description)}</div>
          </div>
        ))}
        <p className="muted">Also from the command line: <code>zhinu features list|on|off &lt;id&gt;</code> (<code>on all</code> covers Niulang's too).</p>
      </section>
    </div>
  );
}

/** Agents' requests to turn add-ons on or off (Zhinü D0127): they wait here for a person. */
export function AgentsAskSection({ o }: { o: SharedSectionsOptions }) {
  const f = o.features;
  const name = (id: string) => f?.modules.find((m) => m.id === id)?.name ?? id;
  const decide = (id: string, allow: boolean) => void o.client.call("features.decide", { id, allow }).catch((e: Error) => o.toast(e.message));
  const [shared] = useSharedLibrary(o.client as SessionClient);
  const parts = shared?.asks.length ? <GetSharedParts client={o.client as SessionClient} toast={o.toast} /> : null;
  if (!f?.pending.length) return parts ?? <p className="muted">No agent is asking for anything. When one asks to turn an add-on on or off, or to get shared parts, it waits here for you.</p>;
  return (
    <section aria-label="Agents ask">
      {parts}
      {f.pending.map((p) => (
        <div key={p.id} className="rv">
          <div className="rv-title">
            {actorLabel(p.by)} asks to turn <strong>{name(p.feature)}</strong> {p.on ? "on" : "off"}.{p.why ? ` “${p.why}”` : ""}
          </div>
          <div className="rv-head">
            <button className="primary" disabled={!o.admin} onClick={() => decide(p.id, true)}>Allow</button>
            <button className="mini" onClick={() => decide(p.id, false)}>Refuse</button>
          </div>
        </div>
      ))}
      <p className="muted">The add-on is for everyone in this knowledge base.{o.admin ? "" : ` ${LOCKED}`}</p>
    </section>
  );
}

/** Chat and models: the chat model, the image model, speech to text (Zhinü D0025, D0144, D0145). */
export function ChatSection({ o }: { o: SharedSectionsOptions }) {
  return (
    <>
      <Setting id="chat-model" label="Chat model, images and voice" scope="computer" {...(!o.admin ? { locked: LOCKED } : {})} hint="The same for both tools: their chats run in the one session.">
        <div className="chat-settings settings-chat">
          <ModelSettingsForm client={o.client} canChange={o.admin} onSaved={() => o.toast("Chat and models saved.")} />
        </div>
      </Setting>
      <Setting id="talk-send" label="Talking while drawing" scope="person" hint="Hold Space (the talk key) and talk while you draw. On release, the words and the new drawing go to the chat together (Zhinü D0356).">
        <label><input type="checkbox" checked={o.prefs.talkSend !== "review"} onChange={(e) => o.setPrefs({ talkSend: e.target.checked ? "auto" : "review" })} /> Send at once when I let go (off: put the words in the input to read first)</label>
      </Setting>
    </>
  );
}

/**
 * Agents (Qixi Q0015): the two modes, each named so their "auto"s read apart: "Design changes" (Zhinü's own, D0380:
 * auto / propose) and "Claude Code" (its permission mode for new chats: ask / accept edits / auto / plan; default auto,
 * Ben 2026-12-08). Then the knowledge base's "Always for this folder" answers, each removable.
 */
export function AgentsSection({ o }: { o: SharedSectionsOptions }) {
  const [always, setAlways] = useState<AlwaysRule[]>();
  const [err, setErr] = useState<string>();
  useEffect(() => {
    let live = true;
    o.client.call("agents.always", {}).then((r) => live && setAlways(r), (e: Error) => live && setErr(e.message));
    return () => {
      live = false;
    };
  }, [o.client]);
  const mode: ClaudeCodeMode = o.prefs.claudeCodeMode ?? CLAUDE_CODE_MODE_DEFAULT;
  return (
    <>
      <Setting id="agent-changes" label="Design changes" scope="person" hint="Both tools; every agent. Auto: what the agent makes is kept as it goes, still marked as its own and unverified until you check it; undo takes it back. Propose: the agent proposes, you accept: each change waits, dashed, for ✓ or ✕ on its row in the Workspace. Lab supplies, console sends and anything leaving the computer ask either way (Zhinü D0380).">
        <select value={o.prefs.agentEdits ?? "direct"} onChange={(e) => o.setPrefs({ agentEdits: e.target.value as "propose" | "direct" })} aria-label="Design changes">
          {AGENT_MODES.map((m) => <option key={m.value} value={m.value}>{said(m.label)}: {said(m.line)}</option>)}
        </select>
      </Setting>
      <Setting id="agent-libraries" label="Arduino libraries" scope="person" hint="When a program an agent works on needs a library that isn't on this computer. Ask me first: the chat shows what it is, who made it, its licence and size and why it is needed, and waits for your answer. Go ahead: the agent downloads it. Either way it comes from Arduino's own list, is checked against it and goes into your Arduino folder. No agent tool can change this (Zhinü D0540).">
        <select value={o.prefs.agentLibraries ?? "ask"} onChange={(e) => o.setPrefs({ agentLibraries: e.target.value as "ask" | "go" })} aria-label="Arduino libraries">
          <option value="ask">Ask me first</option>
          <option value="go">Go ahead</option>
        </select>
      </Setting>
      <Setting id="claude-code-mode" label="Claude Code" scope="person" hint="When the chat model is Claude Code: its own mode for new chats (each chat can change its own: click the name of the model under the message box). Whatever the mode, design files change only through Zhinü's commands, and anything leaving the computer asks (Qixi Q0015).">
        <select value={mode} onChange={(e) => o.setPrefs({ claudeCodeMode: e.target.value as ClaudeCodeMode })} aria-label="Claude Code mode for new chats">
          {CLAUDE_CODE_MODES.map((m) => <option key={m.value} value={m.value}>{said(m.label)}: {said(m.line)}</option>)}
        </select>
      </Setting>
      <Setting id="claude-code-always" label="Always for this folder" scope="person" hint="Claude Code's file requests you answered with “Always for this folder” in a chat: they no longer ask you in that folder, in any of your chats in this knowledge base. Yours only, kept on this computer (claude-code-always.json in the settings folder), never in the knowledge base. Commands, the web and design files always ask.">
        {err ? <p className="muted">{err}</p> : !always ? <p className="muted">Loading…</p> : !always.length ? <p className="muted">None yet.</p> : (
          <ul className="agents-always" aria-label="Always allowed folders">
            {always.map((r) => (
              <li key={`${r.folder}\u0000${r.scope}`}>
                <span><code>{r.scope}</code> in <code>{r.folder === "." ? "the whole knowledge base" : `${r.folder}/`}</code>{r.by ? <span className="muted"> · {r.by}{r.at ? `, ${r.at.slice(0, 10)}` : ""}</span> : null}</span>
                <button type="button" className="mini" aria-label={`Remove ${r.scope} in ${r.folder}`} onClick={() => o.client.call("agents.always", { remove: { folder: r.folder, scope: r.scope } }).then(setAlways, (e: Error) => setErr(e.message))}>Remove</button>
              </li>
            ))}
          </ul>
        )}
      </Setting>
    </>
  );
}

/** Hotkeys: the tool's keys (click to rebind; the Shift+? index stays) and the key strip (D0262). */
export function HotkeysSection({ o }: { o: SharedSectionsOptions }) {
  const hidden = useKeyStripHidden();
  return (
    <>
      <Setting id="key-strip" label="Key strip" scope="browser" hint="Words and keys for what you are doing, under the schematic, the layout and the 3D view. Its × hides it; Shift+? or here brings it back. Shift+? also finds any command by its words.">
        <label className="settings-switch">
          <input type="checkbox" role="switch" checked={!hidden} onChange={(e) => setKeyStripHidden(!e.target.checked)} aria-label="Show the key strip" />
          {hidden ? "Hidden" : "Shown"}
        </label>
      </Setting>
      <Setting id="keys" label="Keys" scope="person" hint="Click a key, then press the new one. Or ask in the chat: “make wire Ctrl+W”.">
        {o.hotkeys}
      </Setting>
    </>
  );
}

function Clock() {
  const now = useClockChoice();
  return (
    <Setting id="clock" label="Clock" scope="browser" hint="Auto goes by your browser's language. A page can't see your system's own 12 or 24 hour switch.">
      <select value={now} onChange={(e) => setClockChoice(e.target.value as ClockChoice)} aria-label="Clock">
        {CLOCKS.map((c) => <option key={c} value={c}>{clockWords(c)}</option>)}
      </select>
    </Setting>
  );
}

/** Display: the theme, and the tool's own choices (Zhinü: page, selection, agents' ink, the info panel). */
export function DisplaySection({ o }: { o: SharedSectionsOptions }) {
  const ink = o.prefs.agentInk ?? {};
  return (
    <>
      <Setting id="theme" label="Theme" scope="browser">
        <select value={o.theme.choice} onChange={(e) => o.theme.set(e.target.value as ShellTheme)} aria-label="Theme">
          <option value="system">Same as the system</option>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
        </select>
      </Setting>
      <LanguageSetting />
      <Clock />
      <ThisDevice />
      <Setting id="agent-ink" label="Agents' drawings" scope="person" hint="What agents draw stays saved either way (Zhinü D0128).">
        <label><input type="checkbox" checked={!ink.hidden} onChange={(e) => o.setPrefs({ agentInk: { ...ink, hidden: !e.target.checked } })} /> Show them</label>
        <label><input type="checkbox" checked={ink.rough ?? true} onChange={(e) => o.setPrefs({ agentInk: { ...ink, rough: e.target.checked } })} /> Slightly hand-drawn</label>
        <label>
          New strokes
          <select value={ink.playback ?? "live"} onChange={(e) => o.setPrefs({ agentInk: { ...ink, playback: e.target.value as "live" | "instant" } })} aria-label="How new agent strokes appear">
            <option value="live">drawn stroke by stroke</option>
            <option value="instant">shown at once</option>
          </select>
        </label>
      </Setting>
      {o.display}
    </>
  );
}

// ---------- Plot (Zhinü D0501, batch 30 e7): the Plot window's mouse, moved here from its bar ----------

const PLOT_ACTION_NAMES: Record<PlotGestureAction, string> = { zoom: "Zoom (follows the Zoom buttons)", zoomX: "Zoom X", zoomY: "Zoom Y", zoomXY: "Zoom X and Y", pan: "Pan (follows the Pan buttons)", panX: "Pan X", panY: "Pan Y", panXY: "Pan freely", box: "Box zoom (follows the Zoom buttons)", boxX: "Box zoom X", boxY: "Box zoom Y", boxXY: "Box zoom X and Y", none: "Nothing" };

/**
 * Plot (Zhinü D0501; Ben: "this mouse settings belongs in "Settings" button in overall top toolbar. don't want
 * settings be scattered"): what each wheel and drag does in the Plot window, per person. With Measure on (M),
 * a left click or drag measures instead.
 */
export function PlotSection({ o }: { o: SharedSectionsOptions }) {
  const current = o.prefs.plotMouse ?? {};
  const m = resolvePlotMouse(current);
  const set = (g: PlotGesture, a: PlotGestureAction) => o.setPrefs({ plotMouse: { ...current, [g]: a } });
  return (
    <Setting id="plot-mouse" label="Mouse in the Plot window" scope="person" hint="Every plot, for you; your agent can change it too. Hovering a Zoom or Pan button in the Plot window names its gesture. With Measure on (M), a click or drag measures.">
      <table className="settings-plot-mouse">
        <tbody>
          {(Object.keys(PLOT_GESTURES) as PlotGesture[]).map((g) => (
            <tr key={g}>
              <th scope="row">{said(PLOT_GESTURES[g])}</th>
              <td>
                <select aria-label={`${said(PLOT_GESTURES[g])} does`} value={m[g]} onChange={(e) => set(g, e.target.value as PlotGestureAction)}>
                  {PLOT_GESTURE_ACTIONS.filter((a) => !(g.endsWith("Wheel") || g === "wheel") || !a.startsWith("box")).map((a) => <option key={a} value={a}>{PLOT_ACTION_NAMES[a]}</option>)}
                </select>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button className="mini" onClick={() => o.setPrefs({ plotMouse: {} })} disabled={!Object.keys(current).length}>Defaults</button>
    </Setting>
  );
}

/** The session map (Zhinü D0078, moved here by D0437): the add-on `session-map`; "what leaves this computer" is on top of it. */
export function SessionMapSection({ o }: { o: SharedSectionsOptions }) {
  if (!o.features) return <p className="muted">Loading…</p>;
  if (!o.features.on.includes("session-map")) return <p className="muted" role="status">The session map is an add-on that is off: turn it on under Add-ons, or with: zhinu features on session-map</p>;
  return <div className="settings-session-map">{o.sessionMap}</div>;
}

/** The companion's settings (Zhinü D0131, D0147; Niulang D0021): one set per person, both tools. */
export function CompanionSection({ o }: { o: SharedSectionsOptions }) {
  const on = o.features?.on.includes("companion");
  const c: CompanionSettings = { ...COMPANION_DEFAULTS, ...(o.prefs.companion ?? {}) };
  const set = (patch: Partial<CompanionSettings>) => o.setPrefs({ companion: { ...c, ...patch } });
  const num = (v: string, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(Number(v)) || 0));
  return (
    <>
      <p className="muted">{on ? "The companion is on (its add-on, for everyone in this knowledge base: Add-ons)." : "The companion's add-on is off in this knowledge base: turn it on under Add-ons. These are kept for when it is."}</p>
      <Setting id="breaks" label="Breaks" scope="person" hint="One break timer per person, whichever tool is open.">
        <label>Suggest a break after <input className="field-input help-num" type="number" min={0} max={120} value={c.breakEvery} onChange={(e) => set({ breakEvery: num(e.target.value, 0, 120) })} aria-label="Minutes before a break (0: never)" /> minutes (0: never)</label>
        <label>for <input className="field-input help-num" type="number" min={1} max={30} value={c.breakLength} onChange={(e) => set({ breakLength: num(e.target.value, 1, 30) })} aria-label="Break length in minutes" /> minutes</label>
      </Setting>
      <Setting id="night" label="Night" scope="person" hint="Asleep between these hours (equal hours: no night).">
        <label>from <input className="field-input help-num" type="number" min={0} max={23} value={c.nightFrom} onChange={(e) => set({ nightFrom: num(e.target.value, 0, 23) })} aria-label="Night from (hour)" /></label>
        <label>to <input className="field-input help-num" type="number" min={0} max={23} value={c.nightTo} onChange={(e) => set({ nightTo: num(e.target.value, 0, 23) })} aria-label="Night to (hour)" /></label>
      </Setting>
      <Setting id="companion-scene" label="Scene" scope="person">
        <label><input type="checkbox" checked={c.roam} onChange={(e) => set({ roam: e.target.checked })} /> Wanders over the app</label>
        <label><input type="checkbox" checked={c.animate} onChange={(e) => set({ animate: e.target.checked })} /> Animated (reduced motion turns it off anyway)</label>
        <label><input type="checkbox" checked={c.weather} onChange={(e) => set({ weather: e.target.checked })} /> Weather (made up here, never from the network)</label>
        <label><input type="checkbox" checked={c.sky} onChange={(e) => set({ sky: e.target.checked })} /> The scene as the background</label>
        <label>
          Seasons
          <select value={c.hemisphere} onChange={(e) => set({ hemisphere: e.target.value as CompanionSettings["hemisphere"] })} aria-label="Hemisphere">
            <option value="auto">guessed from the time zone</option>
            <option value="north">northern hemisphere</option>
            <option value="south">southern hemisphere</option>
          </select>
        </label>
      </Setting>
    </>
  );
}

/** Workspace: where it is and who you are (read-only). */
export function KbSection({ o, extra }: { o: SharedSectionsOptions; extra?: ReactNode }) {
  const file = o.features?.file;
  const path = file?.replace(/[\\/]_kb[\\/]features\.json$/, "");
  const role = o.client.hello.role ?? "engineer";
  return (
    <>
      <Setting id="kb-path" label="Knowledge base" scope="kb" hint="The knowledge base this server opened ($ZHINU_KB, or the folder chosen at first run). Read-only here.">
        {path ? <code>{path}</code> : <span className="muted">This server has no knowledge base.</span>}
      </Setting>
      <Setting id="who" label="Who you are" scope="person" hint="Every change you make is recorded as yours (Zhinü D0016). Read-only here.">
        <span>{o.me.kind === "human" ? o.me.id : actorLabel(o.me)}</span> · <span>{role === "technician" ? "Technician: browse, comment, mark probes and record measurements" : "Engineer: can change everything"}</span>
      </Setting>
      {extra}
    </>
  );
}

/** How often you typed each chat command (Zhinü D0148): counted on this computer only, never sent anywhere. */
export function UsageSection({ o }: { o: SharedSectionsOptions }) {
  const [u, setU] = useState<CommandUsage>();
  useEffect(() => void o.client.call("chat.commandUsage", {}).then(setU, () => undefined), [o.client]);
  if (!u) return <p className="muted">Loading…</p>;
  const rows = Object.entries(u.counts).sort((a, b) => b[1] - a[1]);
  return (
    <Setting id="command-usage" label="Chat commands you used" scope="computer" hint={<>Counted on this computer only{u.since ? ` since ${u.since.slice(0, 10)}` : ""}, never sent anywhere: <code>{u.path}</code>. Share it if you like; it holds only these counts.</>}>
      {rows.length ? (
        <div className="chat-actions" aria-label="Chat commands you used">{rows.map(([k, n]) => <span key={k} className="chip">{k} {n}×</span>)}</div>
      ) : (
        <span className="muted">None yet. Type <code>/help</code> in the chat for the commands that need no model.</span>
      )}
    </Setting>
  );
}

/** licenses/index.json as the server sends it (/api/licenses; packages/server/src/licenses.ts). */
interface LicenceIndex {
  about: string;
  occt: string;
  files: { file: string; title: string; covers: string; source: string }[];
}

/** /api/about as the server sends it (packages/server/src/about.ts, Q0056). */
interface QixiAbout {
  licence: string;
  version: string | null;
  source: string;
  licenceText: string;
  notice: string;
}

/** Qixi's own licence line (Q0056), shown even when the server can't say more. */
export const QIXI_LICENCE_LINE = "Qixi is free software under the GNU AGPL, version 3 or later.";

/** The Open CASCADE exception's one condition: a prominent notice (THIRD-PARTY-NOTICES §2). Shown even without the list. */
export const OCCT_NOTICE = "Qixi uses Open CASCADE Technology (OCCT).";

/**
 * About (batch 39 n3, Q0056): which tool this is, Qixi's own licence (AGPL-3.0-or-later), "your designs are yours",
 * the source of this copy, the Open CASCADE notice, and the licence list. The texts come from this computer's Qixi
 * server (`/api/about`, `/api/licenses`), so they open with no network (D0009); the source is only a link.
 */
export function AboutSection({ o }: { o: SharedSectionsOptions }) {
  const [index, setIndex] = useState<LicenceIndex | null>();
  const [qixi, setQixi] = useState<QixiAbout | null>();
  useEffect(() => {
    let live = true;
    fetch(kbAddress("/api/licenses"))
      .then((r) => (r.ok ? (r.json() as Promise<LicenceIndex>) : null))
      .then((x) => live && setIndex(x), () => live && setIndex(null));
    fetch(kbAddress("/api/about"))
      .then((r) => (r.ok ? (r.json() as Promise<QixiAbout>) : null))
      .then((x) => live && setQixi(x), () => live && setQixi(null));
    return () => { live = false; };
  }, []);
  const other = o.app === "zhinu" ? "Niulang" : "Zhinü";
  return (
    <div className="about" data-app={o.app}>
      <p className="about-name">
        <strong>{o.app === "zhinu" ? "织女 Zhinü" : "牛郎 Niulang"}</strong>, part of 七夕 Qixi with {other}
        {qixi?.version ? <>, version {qixi.version}</> : " (beta)"}.
      </p>
      {(o.client.hello.access?.level ?? "owner") === "owner" && <NewerQixi client={o.client} />}
      <GetApp />
      <ReportProblem app={o.app} client={o.client} />
      <div className="about-licence" role="group" aria-label="Qixi's licence">
        <p>
          <strong>{QIXI_LICENCE_LINE}</strong>{" "}
          <a href={kbAddress(qixi?.licenceText ?? "/api/about/license")} target="_blank" rel="noopener">Read the licence</a>
          {" · "}
          <a href={kbAddress(qixi?.notice ?? "/api/about/notice")} target="_blank" rel="noopener">Notice</a>
        </p>
        <p>
          <strong>Your designs are yours.</strong> What you make with Qixi (schematics, boards, mechanical parts, knowledge bases, exports, fab files) isn't covered by Qixi's licence. Qixi's own content that it copies into your designs (templates, the fab technology files, its generic parts) is CC0, free to use anywhere; the Notice lists it, and third-party content keeps its own licence.
        </p>
        {qixi && (
          <p className="about-source">
            Source{qixi.version ? ` of ${qixi.version}` : ""}:{" "}
            <a href={qixi.source} target="_blank" rel="noopener noreferrer">{qixi.source.replace(/^https:\/\//, "")}</a>
          </p>
        )}
      </div>
      <p className="about-occt">
        <strong>{OCCT_NOTICE}</strong> Niulang's solid modelling and reading STEP files are based on facilities provided by the Open CASCADE Technology software, under the LGPL-2.1 with the Open CASCADE exception.
      </p>
      <h4>Third-party licences</h4>
      <p>
        <a className="about-link" href={kbAddress("/api/licenses/page")} target="_blank" rel="noopener">Open the licence list</a>
        <span className="muted"> (on this computer; no network needed)</span>
      </p>
      {index === undefined && <p className="muted">Loading…</p>}
      {index === null && <p className="muted">This build has no licence list.</p>}
      {index && (
        <>
          <p className="muted settings-hint">{index.about}</p>
          <ul className="about-licences" aria-label="Licence texts">
            {index.files.map((f) => (
              <li key={f.file}>
                <a href={kbAddress(`/api/licenses/${encodeURIComponent(f.file)}`)} target="_blank" rel="noopener">{f.title}</a>
                <div className="muted settings-hint">{f.covers}</div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/**
 * The shared sections in order, each with the words it is found by; the tool adds its own (`extra`, by
 * where they go: { after: "chat", section }).
 */
export function sharedSections(o: SharedSectionsOptions, extra: { after: string; section: SettingsSection }[] = []): SettingsSection[] {
  // The server's own pages are in its shared knowledge base: its AI and its backups are that one's (Q0119).
  const elsewhere = !!kbPrefix() && kbIdHere() !== "shared";
  const base: SettingsSection[] = [
    { id: "addons", title: "Add-ons", words: ["features", "modules", "plugins", "on", "off", "all", "core", "niulang", "zhinu", "lab", "faults", "companion", "session map", "layout"], render: () => <AddonsSection o={o} /> },
    { id: "agents-ask", title: "Agents ask", words: ["requests", "allow", "refuse", "approve", "permission", "agent"], ...((o.features?.pending.length ?? 0) + o.sharedAsks ? { badge: (o.features?.pending.length ?? 0) + o.sharedAsks } : {}), render: () => <AgentsAskSection o={o} /> },
    { id: "chat", title: "Chat and models", words: ["ai", "model", "provider", "claude", "ollama", "local", "anthropic", "llm", "images", "vision", "voice", "speech", "whisper", "microphone", "key", "talk", "space", "send", "drawing", "ink"], render: () => <ChatSection o={o} /> },
    { id: "agents", title: "Agents", words: ["agent", "design changes", "auto", "propose", "manual", "claude code", "mode", "ask", "accept edits", "plan", "permission", "allow", "always", "folder"], render: () => <AgentsSection o={o} /> },
    { id: "hotkeys", title: "Hotkeys", words: ["keys", "keyboard", "shortcuts", "bindings", "rebind", "key strip", "strip", "find a command"], render: () => <HotkeysSection o={o} /> },
    { id: "display", title: "Display", words: ["theme", "dark", "light", "colours", "colors", "look", "ink", "drawings", "agents", "page", "selection", "lasso", "box", "info panel", "fields", "grid", "background", "dots", "layout", "computer", "turn", "side", "upright", "pop out", "app"], render: () => <DisplaySection o={o} /> },
    // Notifications go to somebody who signed in (Q0260): elsewhere there is nothing to set.
    ...(o.client.hello.access?.via === "device" ? [{ id: "notices", title: "Notifications", words: ["notifications", "notify", "push", "tell me", "ready", "phone", "lock screen", "alert", "sound", "calls", "off"], render: () => <NoticesSection /> }] : []),
    { id: "companion", title: "Companion", words: ["breaks", "timer", "night", "sleep", "weather", "sky", "roam", "animation", "seasons", "hemisphere", "pet"], render: () => <CompanionSection o={o} /> },
    { id: "kb", title: "Knowledge base", words: ["kb", "path", "folder", "knowledge base", "who", "me", "role", "engineer", "technician", "user"], render: () => <KbSection o={o} /> },
    // What is a person's own, in its own window (Q0300); on a server with several, the knowledge bases they are in too.
    { id: "account", title: ACCOUNT_TITLE, words: ["account", "profile", "picture", "me", "sign in", "sign out", "login", "google", "github", "link", "ai", "key", "gemini", "codex", "computer", "browser", "device", "phone", "download", "export", ...(kbPrefix() ? ["knowledge base", "private", "own", "shared", "global", "people", "invite", "together", "new", "switch", "leave", "rename", "deleted", "bring back"] : [])], render: () => <AccountSection me={o.client.hello.access} /> },
    // Where people sign in, an owner has them on the Server page, with the AI each may use.
    hasServerPage(o.client.hello.access)
      ? { id: "people", title: "Server", words: ["server", "people", "devices", "share", "invite", "link", "sign in", "sign out", "login", "phone", "device", "owner", "edit", "view", "access", "who may connect", "remove", "ai", "key", "model", "limit", "credits", "running", "jobs", "stop", "disk", "memory", "backup", "status", "ask", "join", "asks", "waiting"], ...(o.joinAsks ? { badge: o.joinAsks } : {}), render: () => elsewhere ? <p>The server's people, AI and backups are in <a href={kbPage("shared")}>Global</a>: open Settings, Server there.</p> : <ServerSection client={o.client} me={o.client.hello.access!} toast={o.toast} /> }
      : { id: "people", title: "People and devices", words: ["share", "invite", "link", "sign in", "sign out", "login", "phone", "device", "owner", "editor", "viewer", "access", "who may connect", "remove"], render: () => <PeopleSection client={o.client} toast={o.toast} /> },
    ...(hasServerPage(o.client.hello.access) ? [{ id: "reports", title: "Reports", words: ["report", "reports", "abuse", "harassment", "spam", "rules", "block", "remove", "message", "moderation"], ...(o.reports ? { badge: o.reports } : {}), render: () => <ReportsSection client={o.client} /> }] : []),
    // A Qixi on a server only (Q0065).
    ...(o.client.hello.access?.backups && !elsewhere ? [{ id: "backups", title: "Backups", words: ["backup", "copy", "download", "restore", "disk", "save", "safe", "keys", "server"], render: () => <BackupsSection client={o.client} /> }] : []),
    { id: "session-map", title: "Session map", words: ["who is connected", "models", "what leaves this computer", "cloud", "privacy", "audio", "voice", "wires", "agents", "connections"], render: () => <SessionMapSection o={o} /> },
    { id: "usage", title: "Usage", words: ["chat commands", "counts", "statistics", "slash"], render: () => <UsageSection o={o} /> },
    { id: "about", title: "About", words: ["about", "app", "install", "home screen", "phone", "licences", "licenses", "licence", "license", "agpl", "gpl", "source", "source code", "version", "credits", "open source", "third-party", "notices", "open cascade", "occt", "newer", "update", "upgrade", "release", "report", "problem", "bug", "error", "crash", "issue", "feedback"], render: () => <AboutSection o={o} /> },
  ];
  for (const e of extra) {
    const i = base.findIndex((s) => s.id === e.after);
    base.splice(i < 0 ? base.length : i + 1, 0, e.section);
  }
  const me = o.client.hello.access;
  return me && me.level !== "owner" ? base.filter((s) => FOR_EVERYONE.includes(s.id) || (me.keeps && FOR_ITS_OWNER.includes(s.id))) : base;
}
