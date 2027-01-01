/**
 * A shared room in the chat window (Qixi Q0122; docs/mockups/chat-shared-rooms.html): what people and their agents wrote,
 * the question whether one's own agent may answer, files as cards, and the box to write in. What others wrote is drawn by
 * the chat's Markdown, which never makes HTML of it.
 */
import { clockTime } from "../../settings/clock.ts";
import { CameraCapture, type CameraVideo } from "../../media/CameraCapture.tsx";
import { useWebcam } from "../../media/camera.ts";
import { GENERAL_ROOM, REPORT_LIMITS, ROOM_LIMITS, type RoomAbout, type RoomFile, roomFileSize, type RoomMessage, type RoomPerson, type RoomPersonAi, roomPicture, type RoomSummary, type SessionClient, type MayAll } from "@zhinu/core";
import { type CSSProperties, Fragment, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useStaysAtEnd } from "../stays-at-end.ts";
import type { ChatRoomsHost } from "../../adapters.ts";
import { plainError } from "../../plain-error.ts";
import { RoomLost, useErrorShown } from "../../shell/LostLine.tsx";
import { useMenu } from "../use-menu.ts";
import { DayLine, newDay, WhenSaid } from "../when-said.tsx";
import { ALL_SAYS, CALL } from "../../account/access-rules.ts";
import { openAccount } from "../../account/account-open.ts";
import { Markdown } from "../Markdown.tsx";
import { allOf, callChoices, callNames, callsNote, callsOld, list as listed, typedCall, withoutCalls } from "./call-list.ts";
import { attach, filmed, type Attached, bytesOf, save } from "./files.ts";
import { lazyPanel } from "../../lazy-panel.tsx";
import { UpdateConnect } from "../../add-ai/UpdateConnect.tsx";
import { AskCard } from "../../safety/AskCard.tsx";
import { boxQuote, QuoteStrip, replyItem } from "../quote.tsx";
import { copyItem, type MoreItem, MoreMenu } from "../../safety/MoreMenu.tsx";
import { safetyChanged } from "../../safety/safety-host.ts";
import { roomBoxes, sendBox, useRoomBox } from "./room-box.ts";
import { roomInk, withWords } from "./ink-to-room.ts";
import { aboutText, NEW_THREAD, readers, type RoomsState } from "./use-rooms.ts";
import { phoneLayout, touchOnly } from "../../shell/narrow.ts";

const ReportForm = lazyPanel(() => import("../../safety/ReportForm.tsx"), "ReportForm");

const PAGE = 50;

const LINES: Record<(typeof CALL)[number]["value"], string> = { off: "You still can", ask: "You say yes to each call. What is written without a call, it may read as information", yes: ALL_SAYS, rules: "Single people and single agents: in Your account" };

/** One room; the caller gives each its own `key`, so nothing of one is ever seen in another. `narrow`: the window's title has no room to say who reads along. */
/** `ai`: which AI answers in the person's own chat. It is shown here too, though it doesn't answer in a room (Ben, 2026-12-28: "Please have it show in both"). */
export function RoomPane({ rooms, room, head, over, narrow, ai, aiList, client }: { rooms: RoomsState; /** For the button that updates Qixi Connect. */ client?: Pick<SessionClient, "call"> | undefined; room: string; head?: ReactNode; over?: ReactNode; narrow?: boolean; ai?: ReactNode; aiList?: ReactNode }) {
  const { host } = rooms, starting = room === NEW_THREAD;
  const [read, setRead] = useState<{ room: RoomSummary; messages: RoomMessage[]; more: boolean; paused?: string }>();
  const [people, setPeople] = useState<RoomPerson[]>([]);
  const [err, setErr] = useState<string>(), errShown = useErrorShown(err);
  const list = useRef<HTMLDivElement>(null);
  const many = useRef(PAGE), asked = useRef(0), atEnd = useRef(true);

  // The people are the same in every room: for a thread that isn't there yet, any one says them.
  const at = starting ? rooms.list?.rooms[0]?.id : room, peopleAsked = useRef(0);
  const lookPeople = useCallback(() => {
    const n = ++peopleAsked.current;
    if (at !== undefined) host.call("rooms.people", { room: at }).then((p) => n === peopleAsked.current && setPeople(p), () => undefined);
  }, [host, at]);
  useEffect(() => {
    if (starting) lookPeople();
    return () => void peopleAsked.current++;
  }, [starting, lookPeople]);
  // Why one didn't answer is another thing once its Qixi Connect is updated, or back: the messages are asked for again too.
  const old = useRef(false);
  old.current = !!read?.messages.some((m) => m.turns?.some((t) => t.why !== undefined));
  const look = useCallback(() => {
    if (starting) return;
    const n = ++asked.current, seen = (list.current?.ownerDocument ?? document).visibilityState === "visible";
    host.call("rooms.read", { room, limit: many.current, seen }).then((r) => {
      if (n !== asked.current) return;
      setRead(r);
      if (seen && r.room.fresh === 0) rooms.refresh();
    }, (e: Error) => n === asked.current && setErr(plainError(e)));
    lookPeople();
  }, [host, room, starting, rooms.refresh, lookPeople]);
  useEffect(() => {
    look();
    const off = host.on((r) => (r === room || (r === "" && old.current) ? look() : r === "" && lookPeople()));
    // Written while the page was behind others: read now that somebody looks.
    const doc = list.current?.ownerDocument ?? document, back = () => doc.visibilityState === "visible" && look();
    doc.addEventListener("visibilitychange", back);
    return () => {
      asked.current++;
      off();
      doc.removeEventListener("visibilitychange", back);
    };
  }, [host, room, look]);
  useLayoutEffect(() => {
    const el = list.current;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight;
  }, [read]);
  useStaysAtEnd(list, room);
  const older = () => {
    many.current = Math.min(200, many.current + PAGE);
    const first = read?.messages[0]?.id;
    if (read && read.messages.length < 200) return look();
    // Past what is read anew at each change: put in front, as they are.
    if (first) host.call("rooms.read", { room, before: first, limit: PAGE }).then((r) => setRead((x) => x && { ...x, messages: [...r.messages, ...x.messages], more: r.more }), (e: Error) => setErr(plainError(e)));
  };

  const discord = read?.room.discord, general = room === GENERAL_ROOM, about = read?.room.about, show = about && host.show?.(about);
  const mayWrite = starting ? !!rooms.list?.mayStart : read?.room.mayWrite;
  const me = people.find((p) => p.you);
  /** Somebody's AI was called here: whoever writes here may have all of them stop. */
  const aisHere = !starting && !!mayWrite && !!read?.messages.some((m) => m.ai || m.turns?.length);
  // A thread one may only read has no box for a drawing.
  const noBox = !mayWrite && !!read;
  useEffect(() => (noBox ? roomInk.taker(room, () => (setErr("You can only read this thread. Under Only me, a drawing goes into your own chat."), false)) : undefined), [noBox, room]);
  const pause = (paused: boolean) => void host.call("rooms.ai.pause", { room, paused }).catch((e: Error) => setErr(plainError(e)));
  return (
    <div className="chat" aria-label={starting ? "New thread" : read?.room.title ?? "Shared room"} data-testid="room">
      {(head || about || narrow || discord) && (
        <div className="chat-head">
          {head}
          {narrow && !about && !discord && <span className="chat-who">Read by {readers(general ? "general" : "thread")}</span>}
          {discord && <span className="chat-who room-linked" role="note" data-testid="room-discord"><b>Linked with Discord:</b> everybody in #{discord.channel} of {discord.server} reads what is written here.{discord.trouble ? ` ${discord.trouble}.` : ""}</span>}
          {about && <span className="chat-who">About {aboutText(about)}</span>}
          {show && <button type="button" className="mini" onClick={show} title={`Shows ${aboutText(about)}`}>Show</button>}
        </div>
      )}
      <RoomLost />
      <div className="chat-middle">
        {over}
        {aiList}
        <div className="chat-list" ref={list} aria-live="polite" onScroll={(e) => { const el = e.currentTarget; atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}>
          {read?.more && <button type="button" className="mini" onClick={older}>Show older messages</button>}
          {starting && <div className="msg-info">Everyone in this knowledge base will read this thread. Its first line becomes its title.</div>}
          {read && !read.messages.length && <div className="msg-info">Nothing here yet. {general ? "Everyone on this server reads what you write here." : ""}</div>}
          {read?.messages.map((m, i) => <Fragment key={m.id}><DayLine at={newDay(read.messages, i, (x) => x.at)} /><Message m={m} {...(m === read.messages.findLast((x) => x.turns?.some((t) => t.connect === "old")) ? { client } : {})} mine={me?.ais} room={room} host={host} mayWrite={!!mayWrite} fail={setErr} blocked={look} answered={read.messages.some((x) => x.mine && x.agent && x.at > m.at)} /></Fragment>)}
          {read?.room.makesRoom && (
            <div className="msg-info" role="status">
              {read.room.makesRoom.includes("you") ? "Your oldest messages here" : "Your agent's oldest messages here"}{read.room.makesRoom.length > 1 ? ", and your agent's," : ""} make room for new ones. Keep what you still need somewhere else.{" "}
              <button type="button" className="mini" onClick={() => void host.call("rooms.mine", { knows: room }).then(look, (e: Error) => setErr(plainError(e)))}>OK</button>
            </div>
          )}
          {read?.paused !== undefined && <div className="msg-info" role="status">{read.paused} paused the AIs here: none answers.{mayWrite && <>{" "}<button type="button" className="mini" onClick={() => pause(false)}>Let them go on</button></>}</div>}
          {errShown && <div className="msg-error">{errShown}</div>}
        </div>
      </div>
      {mayWrite ? (
        <RoomBox key={room} client={client} discord={discord} rooms={rooms} room={room} people={people} begun={lookPeople} mayFile={starting || !!read?.room.mayFile} sent={() => { atEnd.current = true; setErr(undefined); }} />
      ) : read && <div className="msg-info room-readonly">You can read this thread. Writing in it needs the permission Editor.</div>}
      {(ai || aisHere || (me?.agent && rooms.list)) && <div className="chat-line" aria-label="Chat settings">{ai}{aisHere && read?.paused === undefined && <button type="button" className="chat-line-item" title="No AI answers in this room until somebody lets them go on" onClick={() => pause(true)}>Pause AIs</button>}{me?.agent && rooms.list && <WhoMenu mine={rooms.list.here ?? "ask"} listening={!!rooms.list.listening} set={(is) => void host.call("rooms.mine", {}).then((d) => host.call("rooms.mine", { access: { of: d.version ?? "", here: { ...d.access!.here, is } } })).then(rooms.refresh, (e: Error) => setErr(plainError(e)))} />}</div>}
    </div>
  );
}

/** The first row of the card "Your agents" (Q0572), where a call is made: the same words, and the rules are in Your account. */
function WhoMenu({ mine, listening, set }: { mine: MayAll | "rules"; listening: boolean; set(w: MayAll): void }) {
  const m = useMenu();
  return (
    <div className="chat-menu-anchor" ref={m.box}>
      <button type="button" className="chat-line-item" aria-haspopup="menu" aria-expanded={m.open} title={`Who may call your agents in Qixi's shared chats.${listening ? " One listens now: a call it may answer reaches it at once" : ""}`} onClick={() => m.setOpen((o) => !o)}>May call my agents: {CALL.find((x) => x.value === mine)!.label}{listening ? " · listening" : ""} ▾</button>
      {m.open && (
        <div className="chat-menu chat-menu-up chat-menu-right" role="menu" aria-label="Who may call my agents">
          {CALL.map(({ value, label }) => <button key={value} type="button" role="menuitemradio" aria-checked={value === mine} className={value === mine ? "on" : ""} onClick={() => { m.setOpen(false); if (value === "rules") openAccount("agent"); else set(value); }}><span>{label}</span><span className="muted">{LINES[value]}</span></button>)}
        </div>
      )}
    </div>
  );
}

/** A person's line breaks stay line breaks, as in the box they typed in; an agent writes Markdown. */
const lines = (m: RoomMessage) => (m.agent || m.ai || m.text.includes("```") ? m.text : m.text.replace(/([^\n])\n(?=[^\n])/g, "$1  \n"));

function Message({ m, mine, room, host, mayWrite, fail, answered, blocked, client }: { m: RoomMessage; /** The reader's own AIs. */ mine: readonly RoomPersonAi[] | undefined; room: string; host: ChatRoomsHost; mayWrite: boolean; fail(e: string): void; answered: boolean; /** Somebody was blocked: read the room again. */ blocked(): void; /** On the last message that an old Qixi Connect left unanswered: for its button. */ client?: Pick<SessionClient, "call"> | undefined }) {
  const [doing, setDoing] = useState<"back" | "report" | "block">(), [unfolded, setUnfolded] = useState(false), done = () => setDoing(undefined);
  const said = callNames(m).join("\n"), names = useMemo(() => (said ? said.split("\n") : undefined), [said]);
  const me = m.mine && !m.agent, who = m.agent ? `${m.by}'s agent` : m.by, time = clockTime(m.at);
  if (m.note) return <div className="msg-info" data-message={m.id} title={time}>{m.text}</div>;
  // Whom one blocked (Q0420): folded, and it always says that something is there.
  if (m.blocked && !unfolded) return (
    <div className="msg-info" data-message={m.id} data-testid="folded" title={time}>
      {m.removed ? "Taken back: a message" : "A message"} by {who}, {m.ai ? `an AI of ${m.ai.of}, ` : ""}whom you blocked{m.files?.length ? `, with ${m.files.length} file${m.files.length === 1 ? "" : "s"}` : ""}.{!m.removed && <>{" "}<button type="button" className="mini" onClick={() => setUnfolded(true)}>Show it</button></>}
    </div>
  );
  const from = !me && (
    <div className="room-from" style={{ "--person": `var(--person-${m.colour})` } as CSSProperties}>
      <span className="person-dot" /><b>{who}</b>{m.left && <span className="room-tag" title="Whoever has this name now is somebody else">no longer here</span>}{m.discord && <span className="room-tag" title={m.is ? `Written in Discord by ${m.is.name}, whose account there is linked` : "Written in Discord, by somebody who isn't signed in here"}>{m.is ? `${m.is.name}, from Discord` : "from Discord"}</span>}{m.edited && <span className="muted">edited</span>}{m.agent && <span className="room-tag">agent · {m.agent.program}</span>}{m.ai && <span className="room-tag" title={`An AI of ${m.ai.of}'s`}>AI · {m.ai.model}</span>}
    </div>
  );
  if (m.removed) return <div>{from}<div className="msg-info">{me ? "You took this message back." : "Taken back."}</div><WhenSaid at={m.at} /></div>;
  // One's own agents call each other only as their person said (Q0572): that is asked too.
  const calls = (m.calls ?? []).filter((c) => c.you && (c.agent || c.ai) && !me), asks = calls.filter((c) => c.state === "waiting"), call = m.mine ? undefined : calls.find((c) => c.agent);
  const yours = (c: { name: string; ai?: string; program?: string }) => c.ai?.slice(`${c.name}'s `.length) ?? c.program ?? "agent", asked = asks.map(yours).join(" and your "), to = [...new Set(asks.flatMap((c) => (c.ai ? mine?.find((a) => a.name === yours(c))?.goesTo ?? "its service" : [])))].join(" and ");
  const answer = (allow: boolean, design?: true) => void host.call("rooms.answer", { room, message: m.id, allow, ...(allow ? { text: m.text } : {}), ...(design ? { design } : {}) }).catch((e: Error) => fail(plainError(e)));
  // For this message and its one answer (Q0572); also under a call that may only talk.
  const once = (on: typeof calls) => on.some((c) => c.design === "may") && <button type="button" className="mini" title={`For this message alone, ${who} can then change what you can change, through your ${on.filter((c) => c.design === "may").map(yours).join(" and your ")}`} onClick={() => answer(true, true)}>Change designs, this once</button>;
  // Before the person says yes they see it letter for letter: Markdown has words it doesn't draw (comments, unused links).
  const raw = asks.length > 0;
  const files = m.files?.length ? <Files files={m.files} room={room} host={host} mine={!!me} raw={raw} /> : null;
  const quote = m.quote && <div className="muted room-quote">{m.quote}</div>;
  const text = m.text && (raw ? <pre className="msg room-raw">{m.text}</pre> : <Markdown className={me ? "msg msg-user" : "msg"} text={lines(m)} {...(names ? { names } : {})} />);
  // One's own agent: its answer is an AI's, and goes as such.
  const safety = host.safety?.signIn ? host.safety : undefined, own = m.mine || !!m.ai?.yours, other = !own && !m.left, whom = m.is?.name ?? m.ai?.of ?? m.by;
  const pick = (emoji: string) => void host.call("rooms.react", { room, message: m.id, emoji: m.reactions?.some((x) => x.mine && x.emoji === emoji) ? null : emoji }).catch((e: Error) => fail(plainError(e)));
  const items: MoreItem[] = [
    ...(m.text && mayWrite ? [replyItem(who, m.text, (q) => roomBoxes.set(room, (b) => { const t = `${q}${boxQuote(b.text).body}`; return t.length > ROOM_LIMITS.text ? { err: "No room for the quote: what you wrote is as long as a message may be." } : { text: t, err: undefined }; }))] : []),
    ...(m.text ? [copyItem(m.text, fail)] : []),
    ...(m.blocked ? [{ label: "Fold it again", run: () => setUnfolded(false) }] : []),
    ...(m.mayRemove ? [{ label: "Take back…", run: () => setDoing("back") }] : []),
    ...(safety && !me ? [{ label: "Report…", line: "To the server admins. You see first what goes", run: () => setDoing("report") }] : []),
    ...(safety && other && !m.blocked ? [{ label: `Block ${whom}…`, line: m.agent ? "And their agent, which wrote this" : m.ai ? "And their AI, which wrote this" : "They aren't told", run: () => setDoing("block") }] : []),
  ];
  const more = doing === "back" ? (
    <span className="room-note">Take it back, words and files?{" "}
      <button type="button" className="mini primary" onClick={() => void host.call("rooms.remove", { room, message: m.id }).catch((e: Error) => fail(plainError(e)))}>Take it back</button>{" "}
      <button type="button" className="mini" onClick={done}>Keep it</button>
    </span>
  ) : doing === "report" && safety ? (
    <ReportForm about={own ? { answer: { ai: m.ai ? `${m.by} (${m.ai.model}), in a room` : `${m.agent?.program ?? "My"} agent, in a room`, text: m.text.slice(0, REPORT_LIMITS.answer) } } : { message: { room, id: m.id } }} {...(other && (!m.discord || m.is) ? { person: whom } : {})} safety={safety} close={done} />
  ) : doing === "block" && safety ? (
    <div className="chat-consent" role="group" aria-label={`Block ${whom}?`}>
      <p><strong>Block {whom}?</strong> Their messages in rooms are folded for you; you can still open each. They can't call you or your agent, or invite you. They aren't told. Undo it in Your account.</p>
      <div className="chat-settings-actions"><button type="button" className="primary" onClick={() => void safety.call("safety.block", { message: { room, id: m.id } }).then(() => (done(), safetyChanged(), blocked()), (e: Error) => fail(plainError(e)))}>Block</button><button type="button" onClick={done}>Cancel</button></div>
    </div>
  ) : <MoreMenu items={items} {...(mayWrite ? { react: { mine: m.reactions?.find((x) => x.mine)?.emoji, pick } } : {})} />;
  const waits = m.mine && (m.calls ?? []).filter((c) => (c.agent || c.ai) && !c.you && c.state !== "yes");
  const went = [...new Set((m.turns ?? []).flatMap((t) => (t.state !== "stopped" && t.goesTo ? [t.goesTo] : [])))].join(" and ");
  const writing = (m.turns ?? []).filter((t) => t.state === "writing"), kept = (m.turns ?? []).filter((t) => t.connect), whys = [...new Set((m.turns ?? []).flatMap((t) => (t.connect ? [] : t.why ?? [])))];
  const keptNames = listed(kept.map((t) => t.name)), still = kept.some((t) => t.connect === "old");
  return (
    <div className={`room-msg${me ? " mine" : ""}`} data-message={m.id} title={me ? time : undefined}>
      {from}
      {me ? <>{files}{text}</> : <>{quote}{text}{m.helpers?.length ? (
        <details className="tool" open={raw}><summary>✓ {m.helpers.length} helper{m.helpers.length === 1 ? "" : "s"} worked on this</summary>{m.helpers.map((h, i) => <div key={i}>{h}</div>)}</details>
      ) : null}{files}</>}
      <WhenSaid at={m.at} />
      {m.reactions && (
        <div className="room-reactions">
          {m.reactions.map((x) => <button key={x.emoji} type="button" className={`chip${x.mine ? " on" : ""}`} aria-pressed={!!x.mine} disabled={!mayWrite} title={x.by.join(", ")} aria-label={`${x.emoji} ${x.by.join(", ")}`} onClick={() => pick(x.emoji)}>{x.emoji}{x.by.length > 1 ? ` ${x.by.length}` : ""}</button>)}
        </div>
      )}
      {waits && waits.length > 0 && <div className="muted room-note">{waits.map((c) => (c.state === "waiting" ? `${c.ai ?? `${c.name}'s ${c.program ?? "agent"}`} answers only if ${c.name} says yes.` : c.state === "no" ? `${c.name} said not now.` : c.home ? `Only ${c.name} can call ${c.ai}.` : c.ai ? `${c.ai} isn't open to others: ${c.name} says who may call it.` : `${c.name} lets nobody call their agent now.`)).join(" ")}</div>}
      {me && m.calls?.some((c) => c.you && c.follow) && <div className="muted room-note">Your agent gets this too, since it just answered you here.</div>}
      {[...new Set((m.calls ?? []).flatMap((c) => c.why ?? []))].map((w) => <div key={w} className="muted room-note">{w}.</div>)}
      {went && <div className="muted room-note">The newest messages here went to {went}.</div>}
      {writing.map((t) => <div key={t.member} className="muted room-note" role="status">{t.name} is writing… <button type="button" className="mini" aria-label={`Stop ${t.name}`} onClick={() => void host.call("rooms.ai.stop", { room, message: m.id, member: t.member }).catch((e: Error) => fail(plainError(e)))}>Stop</button></div>)}
      {whys.map((w) => <div key={w} className="muted room-note">{m.turns!.filter((t) => t.why === w).map((t) => t.name).join(", ")}: {w}.</div>)}
      {kept.length > 0 && <div className="chat-consent" role="note" aria-label="Why there is no answer">
        <p><strong>{still ? `${keptNames} couldn't answer here.` : `${keptNames} can answer here now.`}</strong> {still ? "Your Qixi Connect is too old for rooms: update it, then call again." : "Your Qixi Connect was updated. Call again to get an answer."}</p>
        {still && client && <UpdateConnect client={client} />}
      </div>}
      {more}
      {asks.length > 0 && (
        <div className="chat-permission" role="group" aria-label={`${who} calls your ${asked}`}>
          <div className="chat-permission-head"><b>{who} calls your {asked}</b></div>
          <div>Let {asks.length > 1 ? "them" : "it"} answer here? {asks.some((c) => c.agent) && <>Above is exactly what {asks.length > 1 ? "your agent" : "it"} gets{m.files?.length ? ", with the files" : ""}. </>}{to && <>The newest messages here, this one with them, go to {to}. </>}It uses your own {to ? "key or allowance" : "allowance"}.</div>
          <div className="chat-permission-actions"><button type="button" className="mini primary" onClick={() => answer(true)}>Talk</button>{once(asks)}<button type="button" className="mini" onClick={() => answer(false)}>No</button></div>
        </div>
      )}
      {asks.length === 0 && calls.some((c) => c.state === "yes" && c.design === "may") && <div className="room-note">{once(calls.filter((c) => c.state === "yes"))}</div>}
      {calls.some((c) => c.state === "yes" && c.design === "yes") && <div className="muted room-note">You let your {calls.filter((c) => c.design === "yes").map(yours).join(" and your ")} change designs for this message.</div>}
      {call?.state === "yes" && !answered && <div className="muted room-note">Your {call.program ?? "agent"} may answer this. It reads it when it next looks here.</div>}
    </div>
  );
}

// ---- Files --------------------------------------------------------------------------------------------------------

const ending = (n: string) => (/\.([A-Za-z0-9]{1,5})$/.exec(n)?.[1] ?? "file").toUpperCase();
export function FileCard({ name, size, onClick, open }: { name: string; size: number; onClick?: () => void; open?: boolean }) {
  return (
    <button type="button" className="room-card" title={name} aria-expanded={open} onClick={onClick}>
      <span className="room-page" aria-hidden="true"><i /><i /><i /><b>{ending(name)}</b></span>
      <span className="room-name"><span>{name.replace(/(.)\.[^.]+$/, "$1")}</span><span className="muted">{roomFileSize(size)}</span></span>
    </button>
  );
}

function Files({ files, room, host, mine, raw }: { files: RoomFile[]; room: string; host: ChatRoomsHost; mine: boolean; raw: boolean }) {
  const [open, setOpen] = useState<string>();
  /** The pictures loaded already, for opening them without asking again. */
  const got = useRef(new Map<string, string>());
  const flip = (id: string) => setOpen(open === id ? undefined : id);
  return (
    <div className={`room-files${mine ? " mine" : ""}`}>
      {files.map((f) => f.kind === "image" ? <Picture key={f.id} f={f} room={room} host={host} open={open === f.id} got={got.current} onClick={() => flip(f.id)} />
        : <FileCard key={f.id} name={f.name} size={f.size} open={open === f.id} onClick={() => flip(f.id)} />)}
      {files.map((f) => open === f.id && <FileOpen key={f.id} f={f} room={room} host={host} raw={raw} had={got.current.get(f.id)} close={() => setOpen(undefined)} />)}
    </div>
  );
}

/** What an <img> may be given of a file, or nothing: its bytes say what its name says, and it isn't too large to draw. */
const shown = (f: { name: string; data: string }): string | undefined => {
  const type = roomPicture(f.name, bytesOf(f.data));
  return type && `data:${type};base64,${f.data}`;
};

/** A picture in the talk: loaded once it is near the screen, in a box of one size, so nothing jumps when it comes. */
function Picture({ f, room, host, open, got, onClick }: { f: RoomFile; room: string; host: ChatRoomsHost; open: boolean; got: Map<string, string>; onClick(): void }) {
  const [src, setSrc] = useState<string | null>();
  const box = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let live = true;
    const load = () => host.call("rooms.file", { room, file: f.id }).then((r) => {
      if (!live) return;
      got.set(f.id, r.data);
      setSrc(shown(r) ?? null);
    }, () => live && setSrc(null));
    // The window it is in, which may be one of its own.
    const el = box.current, Sees = (el?.ownerDocument.defaultView as (Window & typeof globalThis) | null)?.IntersectionObserver;
    if (!el || !Sees) return void load(), () => void (live = false);
    const o = new Sees((e) => {
      if (!e.some((x) => x.isIntersecting)) return;
      o.disconnect();
      void load();
    }, { rootMargin: "300px" });
    o.observe(el);
    return () => {
      live = false;
      o.disconnect();
    };
  }, [host, room, f.id, got]);
  if (src === null) return <FileCard name={f.name} size={f.size} open={open} onClick={onClick} />;
  return <button type="button" ref={box} className="room-picture" title={f.name} aria-label={`Picture ${f.name}`} aria-expanded={open} onClick={onClick}>{src ? <img src={src} alt="" onError={() => setSrc(null)} /> : <span className="muted">{f.name}</span>}</button>;
}

function FileOpen({ f, room, host, raw, had, close }: { f: RoomFile; room: string; host: ChatRoomsHost; raw: boolean; had?: string | undefined; close(): void }) {
  const [data, setData] = useState<string | undefined>(had);
  const [err, setErr] = useState<string>();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (had !== undefined) return;
    let live = true;
    host.call("rooms.file", { room, file: f.id }).then((r) => live && setData(r.data), (e: Error) => live && setErr(plainError(e)));
    return () => void (live = false);
  }, [host, room, f.id, had]);
  // The kind is the server's, from the name and the first bytes together.
  const text = useMemo(() => (data !== undefined && (f.kind === "text" || f.kind === "markdown") ? new TextDecoder().decode(bytesOf(data)) : undefined), [data, f.kind]);
  const image = data !== undefined && f.kind === "image" ? shown({ name: f.name, data }) : undefined;
  return (
    <div className="room-doc" ref={box} data-testid="room-doc" aria-label={f.name}>
      {err ? <div className="msg-error">{err}</div> : data === undefined ? <span className="muted">Loading…</span>
        : f.kind === "markdown" && !raw ? <Markdown text={text!} /> : text !== undefined ? <pre>{text}</pre>
        : image ? <img src={image} alt={f.name} />
        : <span className="muted">Qixi doesn't show this kind of file, only keeps it for you. Open it only if you trust who sent it.</span>}
      <div className="chat-actions">
        <button type="button" className="mini primary" disabled={data === undefined} onClick={() => save(f.name, data!, box.current!.ownerDocument)}>Download</button>
        <button type="button" className="mini" onClick={close}>Close</button>
      </div>
    </div>
  );
}

/** A file waiting to be sent: a picture as itself. */
function Attachment({ f }: { f: Attached }) {
  const src = useMemo(() => shown(f), [f]);
  return src ? <img src={src} alt={`${f.name}, ${roomFileSize(f.size)}`} title={f.name} /> : <FileCard name={f.name} size={f.size} />;
}

// ---- The box ------------------------------------------------------------------------------------------------------

const TALLEST = 200;
function RoomBox({ rooms, room, people, begun, mayFile, sent, discord, client }: { client: Pick<SessionClient, "call"> | undefined; discord: RoomSummary["discord"] | undefined; rooms: RoomsState; room: string; people: RoomPerson[]; /** Somebody is about to be called: who can be is asked again. */ begun(): void; mayFile: boolean; sent(): void }) {
  const { host } = rooms, starting = room === NEW_THREAD, general = room === GENERAL_ROOM;
  // No button beside a phone's box says which room it writes to: the box does, also once something is in it.
  const named = !phoneLayout() ? undefined : general ? "General" : starting ? "New thread" : rooms.list?.rooms.find((r) => r.id === room)?.title ?? "Thread";
  // Kept outside this window (room-box.ts), so it is all there when the chat is drawn anew.
  const { text: kept, files, reading, busy, err, asks } = useRoomBox(room);
  // What is answered stands over the box, not in it.
  const { quote, body: text } = boxQuote(kept);
  const setErr = (e: string | undefined) => roomBoxes.set(room, () => ({ err: e }));
  const setText = (t: string) => roomBoxes.set(room, () => ({ text: quote + t }));
  const [cursor, setCursor] = useState(0);
  const [pick, setPick] = useState(0);
  const [away, setAway] = useState(false);
  // A new thread may be about what is open and selected; the person says so.
  const here: RoomAbout | undefined = starting ? host.here?.() : undefined;
  const [aboutIt, setAboutIt] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null), file = useRef<HTMLInputElement>(null);
  /** Where the cursor goes with the next text: at once, or letters typed meanwhile would land in front of it. */
  const caret = useRef<number>(undefined);
  const plus = useMenu();
  // Ready to be written in; not where that would bring up a finger's keyboard over what one came to read (Ben, 2026-12-30).
  useEffect(() => void (touchOnly() || box.current?.focus()), []);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, TALLEST)}px`;
    if (caret.current !== undefined) el.setSelectionRange(caret.current, caret.current);
    caret.current = undefined;
  }, [text]);

  const typed = away ? undefined : typedCall(text.slice(0, cursor)), choices = typed === undefined ? [] : callChoices(people, typed);
  const calling = typed !== undefined, calls = useMemo(() => callsNote(text, people), [text, people]), cant = useMemo(() => callsOld(text, people), [text, people]);
  useEffect(() => void (calling && begun()), [calling, begun]);
  const chosen = Math.min(pick, choices.length - 1);
  const put = (say: string) => {
    const from = cursor - typed!.length, next = `${text.slice(0, from)}${say} ${text.slice(cursor)}`, at = from + say.length + 1;
    setText(next);
    setCursor(at);
    setAway(true);
    box.current?.focus();
    caret.current = at;
  };
  const [camera, setCamera] = useState(false), hasCamera = useWebcam() && mayFile;
  /** `only`: in place of what waits, once these are read. */
  const add = (list: readonly File[], only = false) => {
    if (!list.length) return;
    if (starting && busy) return setErr("The thread is just starting: add it again in a moment.");
    if (!mayFile) return setErr("Adding files needs the permission Editor.");
    roomBoxes.set(room, (b) => ({ reading: b.reading + 1 }));
    // One lot after the other, each onto what is there then.
    void roomBoxes.inTurn(room, async () => {
      const r = await attach(list, () => (only ? 0 : roomBoxes.get(room).files.length));
      roomBoxes.set(room, (b) => ({ files: [...(only && r.list.length ? [] : b.files), ...r.list] }));
      setErr(r.error);
    }).catch((e: Error) => setErr(plainError(e))).finally(() => roomBoxes.set(room, (b) => ({ reading: b.reading - 1 })));
  };
  // A drawing from Draw comes in as a file added here does; drawn on and added again, it takes its own place (Q0575).
  const takeInk = useRef<Parameters<typeof roomInk.taker>[1]>(() => false);
  takeInk.current = ({ files: got, words }) => {
    if (!mayFile || (starting && busy)) return add(got), false;
    const names = new Set(got.map((f) => f.name));
    roomBoxes.set(room, (b) => ({ files: b.files.filter((f) => !names.has(f.name)), text: withWords(b.text, words, ROOM_LIMITS.text) }));
    add(got);
    return true;
  };
  useEffect(() => roomInk.taker(room, (i) => takeInk.current(i)), [room]);
  const send = async () => (quote && !text.trim() && !files.length ? undefined : sendBox(room, {
    start: starting ? async (words, l) => {
      // Without its call: a title is read by those whom nobody called too.
      const title = (withoutCalls(words.split("\n")[0]!, people).trim() || l[0]?.name || "").replace(/[#*_`>]/g, "").trim();
      return (await host.call("rooms.start", { title: title.length > 60 ? `${title.slice(0, 59)}…` : title || "Thread", ...(here && aboutIt ? { about: here } : {}) })).id;
    } : undefined,
    write: (to, words, l) => host.call("rooms.write", { room: to, text: words, ...allOf(words, people), ...(l.length ? { files: l.map(({ name, data }) => ({ name, data })) } : {}) }).catch((e: unknown) => { begun(); throw e; }),
    went: sent,
    open: rooms.open,
  }));
  return (
    <>
      {asks && host.safety && <AskCard key={JSON.stringify(asks)} asked={asks} safety={host.safety} onOk={() => { roomBoxes.set(room, () => ({ asks: undefined })); void send(); }} onNo={() => roomBoxes.set(room, () => ({ asks: undefined }))} />}
      {err && <div className="msg-error room-error" role="alert">{err}</div>}
      {here && <div className="chat-chats-filters room-about"><button type="button" className={`chip${aboutIt ? " on" : ""}`} aria-pressed={aboutIt} title="The thread gets a button that shows it" onClick={() => setAboutIt(!aboutIt)}>About {aboutText(here)}</button></div>}
      {reading > 0 && <div className="muted room-note" role="status">Getting the file ready…</div>}
      {cant.length > 0 && <div className="chat-consent chat-call" role="note" aria-label="Who can't answer">
        <p><strong>{listed(cant)} can't answer in rooms yet:</strong> update Connect.</p>
        {client && <UpdateConnect client={client} />}
      </div>}
      {calls && <div className="muted room-note room-calling" role="status">{calls}</div>}
      {files.length > 0 && (
        <div className="chat-attach" data-ink-taps aria-label="Files for your next message">
          {files.map((f, i) => <div key={i} className="room-att"><Attachment f={f} />{f.note && <span className="muted room-att-note">{f.note}</span>}<button type="button" className="mini close" aria-label={`Take ${f.name} out`} onClick={() => roomBoxes.set(room, (b) => ({ files: b.files.filter((x) => x !== f) }))}>×</button></div>)}
        </div>
      )}
      {camera && (
        <CameraCapture
          onClose={() => setCamera(false)}
          {...(mayFile ? { onVideo: async (v: CameraVideo, photos: Blob[], only: boolean) => {
            if ((only ? 0 : roomBoxes.get(room).files.length) + 1 + photos.length > ROOM_LIMITS.files) return `At most ${ROOM_LIMITS.files} files go with one message.`;
            return void add([filmed(v.blob, v.type), ...photos.map((b, i) => new File([b], `photo-${i + 1}.jpg`, { type: "image/jpeg" }))], only);
          }, videoBytes: ROOM_LIMITS.fileBytes } : {})}
          fit={ROOM_LIMITS.files - files.length}
          onDone={(l) => add(l.map((b, i) => (b instanceof File ? b : new File([b], `photo-${i + 1}.jpg`, { type: "image/jpeg" }))))}
          onScan={(t) => setText(`${text}${text && !/\s$/.test(text) ? " " : ""}${t} `.slice(0, ROOM_LIMITS.text))}
          scanHint="What it says goes into your message."
        />
      )}
      <input data-kept ref={file} type="file" multiple hidden aria-label="Attach files" onChange={(e) => { add([...(e.target.files ?? [])]); e.target.value = ""; }} />
      <form
        className="chat-input"
        onSubmit={(e) => { e.preventDefault(); void send(); }}
      >
        <QuoteStrip quote={quote} drop={() => (roomBoxes.set(room, () => ({ text })), box.current?.focus())} />
        <div className="chat-box" {...(named && text ? { "data-to": named } : {})} onClick={(e) => { if (e.target === e.currentTarget) box.current?.focus(); }}>
          {choices.length > 0 && (
            <div className="chat-menu chat-menu-up room-calls" role="listbox" aria-label="Call somebody">
              {choices.map((c, i) => <button key={c.say} type="button" role="option" aria-selected={i === chosen} className={i === chosen ? "on" : ""} onMouseDown={(e) => e.preventDefault()} onClick={() => put(c.say)}><span>{c.say}</span><span className="muted">{c.note}</span></button>)}
              {choices.some((c) => c.program) && <div className="muted room-calls-note">Qixi can't start a program on somebody's computer. An agent that isn't running reads this when its person next lets it look.</div>}
            </div>
          )}
          <textarea
            data-kept
            ref={box}
            // A thread that starts gets a box of its own: what came in here meanwhile would be gone.
            readOnly={starting && busy}
            value={text}
            rows={1}
            maxLength={ROOM_LIMITS.text - quote.length}
            aria-label="Message"
            placeholder={`${named ? `${named}: write` : "Write"} to ${readers(general ? "general" : "thread", discord)}`}
            onChange={(e) => { setText(e.target.value); setCursor(e.target.selectionStart); setAway(false); setPick(0); }}
            onSelect={(e) => setCursor(e.currentTarget.selectionStart)}
            onPaste={(e) => {
              const got = [...e.clipboardData.files];
              if (!got.length) return;
              e.preventDefault();
              add(got);
            }}
            onKeyDown={(e) => {
              if (choices.length) {
                if (e.key === "ArrowDown" || e.key === "ArrowUp") return e.preventDefault(), setPick((chosen + (e.key === "ArrowDown" ? 1 : choices.length - 1)) % choices.length);
                if (e.key === "Escape") return e.preventDefault(), e.stopPropagation(), setAway(true);
                if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) return e.preventDefault(), put(choices[chosen]!.say);
              }
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <div className="chat-box-row">
            <div className="chat-menu-anchor chat-plus" ref={plus.box}>
              <button type="button" className="mini icon-round" aria-haspopup="menu" aria-expanded={plus.open} aria-label="Add" title="Add a file, or call somebody" onClick={() => plus.setOpen((o) => !o)}>+</button>
              {plus.open && (
                <div className="chat-menu chat-menu-up" role="menu" aria-label="Add">
                  {mayFile && <button type="button" role="menuitem" onClick={() => { plus.setOpen(false); file.current?.click(); }}>Add a file or picture…</button>}
                  {hasCamera && <button type="button" role="menuitem" onClick={() => { plus.setOpen(false); setCamera(true); }}>Camera</button>}
                  <button type="button" role="menuitem" onClick={() => {
                    plus.setOpen(false);
                    const at = cursor, gap = at && !/\s/.test(text[at - 1]!) ? " " : "";
                    setText(`${text.slice(0, at)}${gap}@${text.slice(at)}`);
                    setCursor(at + gap.length + 1);
                    setAway(false);
                    box.current?.focus();
                    caret.current = at + gap.length + 1;
                  }}>Call somebody or their agent (@)</button>
                </div>
              )}
            </div>
            <span className="chat-box-spacer" />
            <button type="submit" className="icon-round primary chat-send" disabled={busy || (!text.trim() && !files.length)} aria-label="Send" title="Send (Enter)">↑</button>
          </div>
        </div>
      </form>
      <DropFiles onFiles={add} />
    </>
  );
}

/** Files dropped anywhere on the room go to its box, not to the window's import. */
function DropFiles({ onFiles }: { onFiles(f: File[]): void }) {
  const at = useRef<HTMLSpanElement>(null), live = useRef(onFiles);
  live.current = onFiles;
  useEffect(() => {
    const pane = at.current?.closest<HTMLElement>(".chat");
    if (!pane) return;
    const over = (e: DragEvent) => {
      if (![...(e.dataTransfer?.items ?? [])].some((i) => i.kind === "file")) return;
      e.preventDefault();
      e.stopPropagation();
    };
    const drop = (e: DragEvent) => {
      const f = [...(e.dataTransfer?.files ?? [])];
      if (!f.length) return;
      e.preventDefault();
      e.stopPropagation();
      live.current(f);
    };
    pane.addEventListener("dragover", over);
    pane.addEventListener("drop", drop);
    return () => {
      pane.removeEventListener("dragover", over);
      pane.removeEventListener("drop", drop);
    };
  }, []);
  return <span ref={at} hidden />;
}
