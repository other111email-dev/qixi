/**
 * Chat with an AI agent inside Zhinü (D0025). The agent runs in the session
 * server (keys never reach the browser) and uses the same tools as agents
 * connected through MCP: it can look at the design and show things on the
 * schematic. Optional: everything else works without it (D0009).
 */
import { said as inWords } from "@zhinu/core/words";
import { findSymbols, type RoomAbout, type SessionClient, type SpokenWord, type Symbology, type VoiceStatus } from "@zhinu/core";
import { type ReactNode, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useZhinu } from "./context.tsx";
import { mainLayoutWindow, openWindows } from "./cell-scope.tsx";
import { pillsInWords } from "./find-pills.ts";
import { can } from "./role.ts";
import { boxText, TOGETHER, JustAdd, openAccount, ownerPicks, aiName, noteHint, CHOOSE, noAiWords, looksOnly, phoneLayout, beginTalk, CameraCapture, Chat, isOwner, useChatAi, useNoSpeech, type ChatItem, deliverRelease, finishTalk, Markdown, MicButton, useClearTalk, plainError, talkAutoSend, ModelSettingsForm, type ShownAttachment, type SlashCommand, touchScreen, useAttachmentSrc, useTalkKey, useVoice, voiceFailed, useWebcam } from "@qixi/workbench";
import { EDIT_ACTIONS, type EditAction, type Keymap, type ReleaseCells, releaseCellsFor, showCombo, STEP_CARD_RE, subjectTitle } from "@zhinu/core";
import { UnitChip } from "./unit/UnitChip.tsx";
import { cameraUnit, unitCodeOf } from "./unit/chat-scan.ts";
import { voiceCommand } from "./voice.ts";
import { amongOthers, GUIDES, guideWalkthrough, REAL_ID } from "@zhinu/core";
import { playReal } from "./make-real.tsx";
import { commandName, help, runChatCommand } from "./chat-commands.ts";
import { type ChatAction, type ChatCard, runUnitCommand, UNIT_COMMANDS, UNIT_HELP } from "./chat-unit-commands.ts";
import { ChatCardView } from "./chat-cards.tsx";
import { StepCard } from "./step-card.tsx";

/** Tools whose result is a step card (D0493); the same list as the agent's answer check (packages/agent answer-check.ts). */
const STEP_CARD_TOOLS = new Set(["make_steps", "show_probe", "create_walkthrough", "play_walkthrough"]);
import { asBuiltStore } from "./unit/asbuilt.ts";
import { unitStore } from "./unit/store.ts";
import { useInspected } from "./inspect.ts";
import { MarkedPhoto, markedImage, type PhotoMark } from "./PhotoMarks.tsx";
import { askInChat, askStore, chipOf, type ChatRef, refAttachment } from "./ask-about.tsx";
import { showOnSchematic } from "./show.ts";
import { chatStore as store, zhinuChatHost, zhinuChatInk } from "./chat-host.ts";

/** The first thing a person sees in the chat: no model needed, so it works offline (D0035). */

/** `server`: signed in on a Qixi elsewhere, whose folders aren't this person's. */
function welcome(km: Keymap, voice = false, needsModel = false, o: { noAi?: string | undefined; looks?: boolean; server?: boolean } = {}): string {
  const k = (a: EditAction) => (km[a].length ? km[a].map((c) => `**${showCombo(c)}**`).join(" / ") : "*(no key)*");
  // Somebody invited to look (Q0079): nothing here offers them an edit.
  if (o.looks)
    return [
      "**Welcome to Zhinü.** You're here to look: open anything, and ask. You can't change the designs.",
      "",
      touchScreen ? "- tap to select · one finger to pan · pinch to zoom" : `- click to select · drag empty paper to pan · scroll to zoom · ${k("help")} all keys`,
      "- type **/why** (everything known about the selection), **/play** (walkthroughs), **/help**: no AI needed",
      ...(o.noAi ? ["", o.noAi] : ["", "Or ask: *“what does this circuit do?”*, *“why is R3 10k?”*"]),
    ].join("\n");
  // Phones and tablets: no keyboard, so the schematic shows an edit toolbar instead (D0050).
  if (touchScreen)
    return [
      `**Welcome to Zhinü.** Edit with the ${phoneLayout() ? "tools under **Select** at the bottom" : "toolbar above the schematic"}, or ask me anything.`,
      "",
      "- tap to select · one finger to pan · pinch to zoom",
      "- **＋ Part** · **Wire** · **Label** · **⚠ Check** (electrical rules)",
      ...(needsModel ? ["", `**To chat with me, first choose a model:** ${phoneLayout() ? "press ☰, then **Your account**" : `click **Model settings** over the message box`}. The toolbar works without one.`] : o.noAi ? ["", o.noAi] : []),
      "",
      "I can also do edits for you: *“add a 10k pull-up on R3”*, *“check the design”*, *“export this to KiCad”*.",
      "",
      "**From other tools:** **Add a cell…** (in the Workspace, or a window's cell list) → **Import from another tool** reads KiCad and Altium files and netlists from OrCAD, PADS, Virtuoso…",
    ].join("\n");
  return [
    "**Welcome to Zhinü.** There are no edit buttons: you use a few keys, and you can ask me anything.",
    "",
    `- ${k("addPart")} add a part · ${k("wire")} draw a wire · ${k("label")} net label`,
    `- click to select, drag to move · ${k("rotate")} rotate · ${k("remove")} delete`,
    `- ${k("ink")} draw anywhere (over any window; agents draw too) · ${k("undo")} undo · ${k("help")} all keys`,
    "- type **/check** (ready to release?), **/why** (everything known about the selection), **/play** (walkthroughs), **/help**: no model needed (to ask the model something starting with “/”, start with **//**)",
    ...(voice ? [`- 🎤 hold ${k("talk")} and talk: *“rotate”*, *“undo”*, or anything you'd type here`] : []),
    "",
    ...(needsModel ? ["", "**To chat with me, first choose a model:** click **Model settings** over the message box. The keys above work without one."] : o.noAi ? ["", o.noAi] : []),
    "",
    "Forgot a key, or want different ones? Just ask: *“how do I draw a wire?”*, *“make wire Ctrl+W”*. I can also do edits for you: *“add a 10k pull-up on R3”*, *“start a new cell called preamp”*, *“export this to KiCad”*.",
    "",
    `**From other tools:** drop KiCad or Altium files (or a netlist from OrCAD, PADS, Virtuoso…) on the window, ${o.server ? "or " : ""}pick **Add a cell…** → **Import from another tool** (in the Workspace or a window's cell list; ${k("importFrom")})${o.server ? "" : ", or ask me: *“import the Altium project in ~/Downloads/board”*"}. **Export for another tool** (${k("exportFor")}) goes the other way.`,
  ].join("\n");
}

/** Zhinü's own items in the shared chat: a live card (D0148: a bring-up step, a diagnosis), the phone's QR code (D0145, made by Zhinü's own qrSvg). */
type Card = Extract<ChatItem, { kind: "custom" }> & { type: "card"; data: ChatCard };
type Qr = Extract<ChatItem, { kind: "custom" }> & { type: "qr"; data: { svg: string; text: string } };
const isCard = (x: ChatItem): x is Card => x.kind === "custom" && x.type === "card";

const sameCard = (a: ChatCard, b: ChatCard) => a.type === b.type && a.serial === b.serial && (a.type !== "diagnosis" || a.id === (b as typeof a).id);
/** Show a card at the end of the chat; the same card further up is taken out, so only one copy is live. */
function addCard(card: ChatCard) {
  store.set([...store.items.filter((x) => !(isCard(x) && sameCard(x.data, card))), { kind: "custom", type: "card", data: card }]);
}
const toast = (detail: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail }));

/**
 * Zhinü's chat (D0025): the shared chat core (@qixi/workbench `Chat`, batch 9, D0227) over the session's
 * chat, with Zhinü's extras plugged in: model and voice settings, the unit chip, camera and voice, photo
 * marks, live cards, reference chips, and its slash commands as plugins (schematic, unit and phone).
 */
export function ChatPanel() {
  const z = useZhinu();
  const { src, keymap } = z;
  const client = src.client;
  const selection = useInspected();
  const items = useSyncExternalStore(store.subscribe, () => store.items);
  const [error, setError] = useState<string>();
  // The person's own images (D0144) and the camera (technicians on phones).
  const [camera, setCamera] = useState(false);
  // "Scan with camera" in the + menu (D0444): reads a traveler's code and sets the unit.
  const webcam = useWebcam();
  /** Asked the first time images or voice would leave the computer (D0144, D0145). */
  const [ask, setAsk] = useState<{ what: "images" | "voice"; host: string; label: string; then: () => void }>();

  // Whose AI answers (Q0080): this computer's own for an owner, unless they chose another; else what the picker says.
  const ai = useChatAi(client, (e) => setError(plainError(e))), { status, setStatus, mine, open: settings, setOpen: setSettings } = ai;

  // ---------- Voice (D0036): hold the talk key (Space) or tap 🎤 ----------
  const voice = useVoice(client);
  useClearTalk(z.prefs?.clearTalk);
  const [voiceOk, setVoiceOk] = useState<VoiceStatus>();
  useEffect(() => {
    if (client) void client.call("voice.status", {}).then(setVoiceOk).catch(() => setVoiceOk(undefined));
  }, [client]);
  const sendRef = useRef<(t: string, spoken: boolean) => Promise<unknown>>(undefined);
  /** The chips that went with the last message, for when it comes back unsent. */
  const chips = useRef<ChatRef[]>([]);
  const commandRef = useRef<(t: string, spoken?: boolean) => Promise<void>>(undefined);
  const heard = (said: string) => {
    const t = said.trim();
    if (!t) return store.set([...store.items, { kind: "info", text: "🎤 Didn't catch that." }]);
    const action = voiceCommand(t);
    if (action) {
      // Simple commands run at once, no AI involved.
      window.dispatchEvent(new CustomEvent("zhinu-action", { detail: action }));
      store.set([...store.items, { kind: "info", text: `🎤 “${t}” → ${inWords(EDIT_ACTIONS[action].label)}` }]);
    } else void sendRef.current?.(t, true);
  };
  /**
   * Released (D0356, shared with Niulang: @qixi/workbench talk-send): with new ink, the words with each stroke's
   * chip where it was said (D0165) and the ink's pictures and words go as one message at once (or into the
   * input, with auto-send off); words alone go the words path (a spoken command, or a message).
   */
  const releaseWith = (stop: Parameters<typeof finishTalk>[0]) =>
    finishTalk(stop, { auto: talkAutoSend(z.prefs) }).then((r) => {
      // A spoken command ("undo") with nothing drawn while talking runs, and leaves the ink waiting.
      if (r.kind === "send" && !r.refs.length && voiceCommand(r.plain ?? r.text)) return heard(r.plain ?? r.text);
      // What was only pointed at (Q0530) doesn't make a command something else, with auto-send off either.
      if (r.kind === "review" && r.plain && voiceCommand(r.plain)) return heard(r.plain);
      return deliverRelease(r, {
        attachInk: (list) => zhinuChatInk.attachInk!(list), // and the chat comes up
        send: (t, refs) => {
          if (refs.length) askStore.add(refs as ChatRef[]);
          return sendRef.current?.(t, true);
        },
        review: (t, refs) => askInChat(refs as ChatRef[], t),
        words: heard,
        say: (t) => store.set([...store.items, { kind: "info", text: t }]),
      });
    }, (e: Error) => voiceFailed(store, e));
  const finishVoice = () => releaseWith(voice.stop);
  // Browser tests (dev server only): hold and release the talk key with scripted words, no microphone or transcriber.
  const releaseLive = useRef(releaseWith);
  releaseLive.current = releaseWith;
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const w = window as unknown as { qixiTalkTest?: unknown };
    w.qixiTalkTest = { start: () => beginTalk(async () => undefined), release: (text: string, words?: SpokenWord[]) => releaseLive.current(async () => ({ text, ...(words ? { words } : {}) })) };
    return () => void delete w.qixiTalkTest;
  }, []);
  const noSpeech = useNoSpeech(client, voiceOk, keymap.talk);
  const startVoice = (): Promise<void> => {
    const v = voiceOk;
    if (noSpeech.device) return Promise.resolve(noSpeech.tell());
    if (v && !v.available) {
      store.set([...store.items, { kind: "info", text: `🎤 ${v.error ?? "Voice is off."} ${v.hint ?? ""}`.trim() }]);
      return Promise.resolve();
    }
    // Audio to a cloud provider: asked once per host (D0145).
    if (v?.route.host && !v.route.allowed && client) {
      setAsk({ what: "voice", host: v.route.host, label: v.route.label, then: () => setVoiceOk({ ...v, route: { ...v.route, allowed: true } }) });
      return Promise.resolve();
    }
    return beginTalk(voice.start).catch((e: Error) => {
      store.set([...store.items, { kind: "error", text: `Microphone: ${e.message}` }], false);
    });
  };
  useTalkKey(!!voiceOk?.available && !(voiceOk.route.host && !voiceOk.route.allowed), keymap.talk, () => void startVoice(), () => void finishVoice());

  // ---------- Slash commands (D0137): plain code in the page, answered here, never sent to a model ----------

  /** What a typed command is about: reference chips (D0165) go to the command as what it's about, not as its words; counted (D0148). */
  const prep = (typed: string) => {
    const refs = typed.includes("⟨") ? askStore.take(typed) : [];
    const t = refs.length ? typed.replace(/⟨[^⟩]*⟩/g, " ").replace(/\s+/g, " ").trim() : typed;
    const name = commandName(t);
    // Counted on this machine only, to learn whether people use the commands (D0148).
    if (name) void client?.call("chat.commandUsage", { used: `/${name}` }).catch(() => undefined);
    return { refs, t, name };
  };
  /** Units, rework, bring-up, usage (units add-on). */
  const unitCommand = (name: string): SlashCommand => ({
    name,
    help: UNIT_HELP.find((l) => l.startsWith(`- \`/${name}`)) ?? "",
    async run(_args, ctx) {
      const { t, name: n } = prep(ctx.typed);
      if (!client) return { error: "Unit records need the Qixi server." };
      const current = unitStore.ctx?.unit.serial ?? asBuiltStore.serial;
      const r = await runUnitCommand(n === "bring-up" ? "bringup" : n!, t.trim().replace(/^\/[a-z-]+\s*/i, ""), { call: client.call.bind(client) as never, has: z.has, current });
      if (r.select !== undefined) asBuiltStore.select(r.select ?? undefined);
      if (r.reply) ctx.say({ kind: r.error ? "error" : "text", text: r.reply, ...(r.actions?.length ? { actions: r.actions } : {}) });
      if (r.card) addCard(r.card);
    },
  });
  /** /phone (D0145, Q0058): a one-time sign-in link for a phone of this person's own (the owner only), as a QR code to scan with the phone. */
  const phone: SlashCommand = {
    name: "phone",
    help: "a QR code that opens Zhinü on a phone on this Wi-Fi",
    async run(_args, ctx) {
      prep(ctx.typed);
      if (!client) return { error: "This page isn't connected to a Qixi server, so there is nothing for a phone to open." };
      const r = await client.call("access.phone", {});
      if (!r.enabled) return { text: r.hint };
      ctx.say({ kind: "custom", type: "qr", data: { svg: r.qrSvg, text: `${r.fingerprint ? `Scan with the phone (same Wi-Fi), or open **${r.url}**. The phone warns about the certificate once: it's Zhinü's own (SHA-256 ${r.fingerprint.slice(0, 23)}…); accept it.` : `Scan with the phone, or open **${r.url}**.`} The link works once, for a day, and signs that phone in as you; sign it out in Settings, under People and devices.` } });
    },
  };
  /** Everything else (/check, /why, /play, /help, …, and unknown commands): the design's commands (chat-commands.ts). */
  const schematic: SlashCommand = {
    name: "*",
    help: "the cell's commands (/help lists them)",
    async run(_args, ctx) {
      const { refs, t } = prep(ctx.typed);
      const project = z.project;
      const extraHelp = z.has("units") ? UNIT_HELP.filter((l) => z.has("bringup") || !l.includes("/bringup")) : ["- `/usage` how often you used each command (counted on this machine only)"];
      // What there is to type is also for whoever has no cell open yet.
      if (!project) return /^\/(help|commands)\b/i.test(t.trim()) ? { text: help(extraHelp) } : { error: "Open a cell first." };
      let systemError: string | undefined;
      const systemProblems = /^\/check/i.test(t.trim()) && z.has("system") && client
        ? await client.call("system.netlist", {}).then((r) => r.netlist.problems, (e: unknown) => ((systemError = plainError(e)), []))
        : [];
      // The workspace cells of bound parts, for /check's unverified-part rule (D0215); without a server, the other rules only.
      const releaseCells: ReleaseCells | undefined = /^\/check/i.test(t.trim()) && client
        ? await releaseCellsFor(project, (library, cell) => client.call("libraries.cell", { library, cell }).then((r) => r.cell))
        : undefined;
      // Placed parts on masked points, for /check (D0389).
      const masked = /^\/check/i.test(t.trim()) && client ? await client.call("masks.check", {}).then((r) => r.parts, () => []) : [];
      const example = /^\/(play|walkthrough)/i.test(t.trim()) && client ? await client.call("examples.of", {}).then((x) => GUIDES[x.example ?? ""], () => undefined) : undefined;
      // A walkthrough made just before /play: the server's answer above came after it, but `project` is from before the question (batch 51 item 4).
      const now = (/^\/(play|walkthrough)/i.test(t.trim()) && (await z.src.latest())) || project;
      const guide = example && guideWalkthrough(example, now);
      const r = runChatCommand(t, { project: now, ...(guide ? { guide } : {}), netlist: z.netlist, selection, systemProblems, ...(systemError ? { systemError } : {}), ...(releaseCells ? { releaseCells } : {}), ...(masked.length ? { masked } : {}), extraHelp, refs });
      if (r.reply) ctx.say({ kind: r.error ? "error" : "text", text: r.reply });
      if (r.play === REAL_ID) playReal(client, z.setPlaying);
      else if (r.play) z.setPlaying({ id: r.play, step: 0 });
      if (!r.commands?.length) return;
      if (!client) return { error: "That changes the cell, which needs the session server." };
      try {
        await client.call("dispatch", { commands: r.commands as never });
        // What a command did is a note line (.msg-info), as before the move; not an answer.
        ctx.say({ kind: "info", text: r.done ?? "Done." });
        return;
      } catch (e) {
        return { error: plainError(e) };
      }
    },
  };
  const commands: SlashCommand[] = [...[...UNIT_COMMANDS].map(unitCommand), phone, schematic];

  const owner = isOwner(client);
  const picked = mine && mine.choice !== "computer" ? mine : undefined;
  const cfg = owner && !picked ? status?.config : undefined;
  /** This computer's own AI is all there is to choose: its settings are here. Else "Your account" has which one answers. */
  const own = owner && (!mine || !ownerPicks(mine));
  const aiReady = picked ? picked.ready : !!cfg && (!!cfg.model || cfg.provider !== "openai-compatible");
  const live = useRef({ commands, status: { ready: false } as { model?: string; ready: boolean } });
  live.current = { commands, status: { ...(cfg?.model ? { model: cfg.model } : {}), ready: aiReady } };
  // Shared rooms (Qixi Q0122): what a thread is about, shown and taken from here.
  const roomsOn = z.has("rooms"), wanted = useRef<RoomAbout>(undefined);
  const where = useRef({ src, project: z.project, selection });
  where.current = { src, project: z.project, selection };
  const showWanted = () => {
    const a = wanted.current, { src: s, project } = where.current;
    if (!a || s.designId !== a.cell || !project) return;
    wanted.current = undefined;
    const part = a.part ? findSymbols(project, a.part)[0] : undefined;
    if (part) showOnSchematic({ type: "symbol", id: part.id });
    else if (a.net) showOnSchematic({ type: "net", name: a.net });
  };
  // Its cell had to open first.
  useEffect(showWanted, [src.designId, z.project]);
  const host = useMemo(() => (client ? zhinuChatHost(client, live, roomsOn ? {
    show: (a) => (where.current.src.designs.some((d) => d.id === a.cell) ? () => {
      wanted.current = a;
      window.dispatchEvent(new CustomEvent("zhinu-open-cell-front", { detail: { cell: a.cell } }));
      showWanted();
    } : undefined),
    here: () => {
      const { src: s, project, selection: sel } = where.current;
      if (!s.designId || !project) return undefined;
      const label = s.designs.find((d) => d.id === s.designId)?.label ?? s.designId;
      return { cell: s.designId, label, ...(sel?.type === "symbol" || sel?.type === "pin" ? { part: subjectTitle(project, { type: "symbol", id: sel.id }) } : sel?.type === "net" ? { net: sel.name } : {}) };
    },
  } : undefined) : undefined), [client, roomsOn]);

  if (src.mode !== "live" || !client || !host) {
    return (
      <div className="chat">
        <div className="chat-head"><span className="chat-who">{src.mode === "connecting" ? "Connecting…" : "No chat offline"}</span><UnitChip /></div>
        <div className="chat-list">
          <Markdown className="msg msg-ai chat-welcome" text={welcome(keymap)} />
          <p className="muted">The chat needs the session server (start Zhinü from the app menu or with <code>pnpm --filter @zhinu/web dev</code>). The keys above work without it.</p>
        </div>
      </div>
    );
  }

  const allow = async () => {
    const a = ask;
    if (!a) return;
    setAsk(undefined);
    await client.call("cloud.consent", { what: a.what, host: a.host });
    if (a.what === "images") {
      const s = await client.call("chat.status", {});
      setStatus(s);
      // The status the send reads is this render's: mark it allowed for the retry.
      if (status?.images) status.images.allowed = true;
    }
    a.then();
  };
  const who = picked ? aiName(picked) : cfg ? (cfg.provider === "claude-code" ? `${cfg.model || "claude-opus-5-5"} · Claude Code` : cfg.provider === "anthropic" ? `${cfg.model || "claude-opus-5-5"} · cloud` : cfg.model ? `${cfg.model} · ${/localhost|127\.0\.0\.1/.test(cfg.baseUrl ?? "") ? "local" : "remote"}` : CHOOSE) : ai.missing !== undefined ? CHOOSE : "…";

  /** The serial of a unit that the knowledge base knows by this code. */
  const unitLookup: UnitLookup | undefined = z.has("units") ? (t) => client.call("units.scan", { raw: t }).then((r) => (r.resolution.found ? r.resolution.serial : undefined)) : undefined;
  return (
    <Chat
      store={store}
      host={host}
      // The chat belongs to no cell (L7, D0456): its saved chat is read once a cell is open, not again on every focus
      // switch between cells (review fix 4; the server's carried chat, D0447, finds it again after a reload).
      historyKey={src.designId ? "zhinu" : undefined}
      historyNote="Above: this chat so far (saved in the knowledge base's chat/ folder). Asking goes on with it; ☰ has your other chats and New chat."
      {...(src.me?.id ? { person: src.me.id } : {})}
      welcome={welcome(keymap, !!voiceOk?.available, owner && !picked && !!status && !status.config.model && status.config.provider === "openai-compatible", { noAi: noAiWords(mine, ai.calls), looks: looksOnly(client), server: amongOthers(client?.hello.access) })}
      // The tour in this chat (Q0127), once an AI can answer.
      welcomeActions={aiReady ? [{ label: "Show me round", ask: "Start the Qixi tour" } satisfies ChatAction] : []}
      hideWelcome={own && settings}
      commandsReady={!!z.project}
      sendRef={sendRef}
      commandRef={commandRef}
      error={error}
      clearError={() => setError(undefined)}
      onStop={() => void client.call("chat.stop", {})}
      onModelText={(escaped) => {
        if (escaped && owner) void client.call("chat.commandUsage", { used: "//" }).catch(() => undefined);
      }}
      beforeSend={(_t, _spoken, pending, again) => {
        // The person's own images to a cloud model: asked once per host (D0144).
        const route = status?.images;
        if (route?.host && !route.allowed && pending.some((a) => a.kind === "image")) {
          setAsk({ what: "images", host: route.host, label: route.label, then: again });
          return false;
        }
        return true;
      }}
      extraAttachments={(t) => (chips.current = askStore.take(t)).map(refAttachment)}
      onNotSent={() => askStore.add(chips.current)}
      sendFailed={(e, _t, _spoken, attachments, again) => {
        const m = /^CONSENT_NEEDED (images|voice) (\S+):/.exec(e.message);
        if (!m) return false;
        // The server's backstop: put the message back and ask.
        store.pending = attachments.filter((a) => !a.title?.startsWith("Reference ⟨"));
        store.set(store.items.slice(0, -1), false);
        setAsk({ what: m[1] as "images", host: m[2]!, label: status?.images?.label ?? m[2]!, then: again });
        return true;
      }}
      insert={{ subscribe: askStore.subscribe, version: () => askStore.version, take: () => askStore.takeInsert() }}
      loadSaved={loaderFor(client)}
      attachmentExtra={(a, src) => z.has("units") && a.own && src ? <FileToUnit client={client} src={src} marks={[]} caption={a.title ?? "photo"} /> : null}
      renderActions={(list) => <Actions list={list as ChatAction[]} client={client} openFile={z.openFile} run={(c) => void commandRef.current?.(c)} ask={(t) => void sendRef.current?.(t, false)} />}
      renderItem={(it, i, all) =>
        it.kind === "custom" && it.type === "card" ? (
          <ChatCardView key={`card-${(it as Card).data.type}-${(it as Card).data.serial}-${(it as Card).data.type === "diagnosis" ? ((it as Card).data as { id: string }).id : ""}`} card={(it as Card).data} client={client} has={z.has} onCard={addCard} />
        ) : it.kind === "custom" && it.type === "qr" ? (
          <div key={i} className="msg msg-ai phone-qr">
            <div className="phone-qr-code" aria-label="QR code for the phone" dangerouslySetInnerHTML={{ __html: (it as Qr).data.svg }} />
            <Markdown text={(it as Qr).data.text} />
          </div>
        ) : it.kind === "tool" && STEP_CARD_TOOLS.has(it.name.replace(/^mcp__zhinu__/, "")) && it.result && !it.result.isError && STEP_CARD_RE.test(it.result.text) ? (
          // A step card (batch 28 e9, D0493), drawn from the tool's result, where the agent called it (after its explanation).
          <StepCard key={`steps-${i}`} client={client} cell={STEP_CARD_RE.exec(it.result.text)![1]!} walkthrough={STEP_CARD_RE.exec(it.result.text)![2]!} />
        ) : it.kind === "custom" && it.type === "steps" ? (
          <StepCard key={`steps-${i}`} client={client} {...(it.data as { cell: string; walkthrough: string })} />
        ) : it.kind === "tool" && it.name === "mark_photo" && !it.result?.isError && photoSrc(all, (it.args as { image?: string })?.image) ? (
          <PhotoWithMarks key={i} client={client} src={photoSrc(all, (it.args as { image: string }).image)!} id={(it.args as { image: string }).image} marks={(it.args as { marks: PhotoMark[] }).marks ?? []} canFile={z.has("units")} />
        ) : undefined
      }
      ai={ai}
      settingsHere={own}
      model={{ label: who, answers: aiReady, open: own && settings, onClick: () => (own ? setSettings((s) => !s) : openAccount("ais")), title: own ? "The model and the agent's identity in the cell's history. Click for the model settings." : "Answers here unless you call another AI with @. Click to pick which one, in Your account." }}
      agentChanges={{ mode: z.prefs.agentEdits ?? "direct", set: (mode) => z.setPrefs({ agentEdits: mode }) }}
      claudeCodeUsual={z.prefs.claudeCodeMode}
      whoseAi={mine?.choice}
      effort={cfg && cfg.provider !== "openai-compatible" ? cfg.effort : undefined}
      // ☰ and "Chat · <design>" are in the window's bar (D0446); the row under it only for the Unit chip, while set.
      head={<UnitChip client={client} />}
      // The chat belongs to no cell (L7, D0456): its bar says "Chat" (or its name), no "Now on:" line. Each message tells
      // the agent where the person is (D0447): the front cell, the selection, every window with its cell and page, and
      // the front cell's finds.
      focus={() => {
        const front = openWindows.front();
        const ml = mainLayoutWindow.value;
        const open = [...openWindows.get().map((w) => `${w.kind}: ${[w.place ?? w.cell, w.sheet && w.sheet !== w.place ? w.sheet : ""].filter(Boolean).join(" / ")}${w.viewOnly ? " (view only: ask or say so before changing this cell)" : ""}${w.id === front ? " (in front)" : ""}`),
          ...(ml ? [`layout: ${ml.place ?? ml.cell}${ml.viewOnly ? " (view only: ask or say so before changing this cell)" : ""}`] : [])];
        const finds = src.designId ? pillsInWords(src.designId) : [];
        return { app: "zhinu", ...(src.designId && z.project ? { design: src.designId, place: src.designs.find((d) => d.id === src.designId)?.label ?? src.designId } : {}), ...(selection && z.project ? { selection: [subjectTitle(z.project, selection)] } : {}), ...(open.length ? { open } : {}), ...(finds.length ? { finds } : {}) };
      }}
      claim={async (text, how) => {
        // A unit code typed or scanned into the chat sets the unit (D0444): plain code, no model.
        const raw = await unitCodeOf(text, how, {
          modelReady: live.current.status.ready,
          lookup: unitLookup,
        });
        if (!raw) return undefined;
        await unitStore.scan(raw, how.scanned ? "wedge" : "typed");
        return [unitSaid()];
      }}
      aboveList={own && settings && <>
        {mine && <JustAdd />}
        <div className="chat-settings">
          <ModelSettingsForm
            client={client}
            canChange={can(client, "admin")}
            onSaved={(s, v) => {
              setStatus(s);
              if (v) setVoiceOk(v);
              store.set([], false);
              // Stay open while the local server can't be reached or no model is chosen.
              setSettings(s.config.provider === "openai-compatible" && !(s.local.ok && s.config.model));
            }}
            onCancel={() => setSettings(false)}
          />
          <p className="muted">Also in Settings → Chat and models.</p>
        </div>
      </>}
      belowAttachments={
        <>
          {ask && (
            <div className="chat-consent" role="alertdialog" aria-label="Send off this computer?">
              <p>
                {ask.what === "images" ? "Your images" : "Your voice"} would go to <strong>{ask.label}</strong> ({ask.host}), off this computer, for the first time. {ask.what === "images" ? "Change it in the model settings → Images (a local model, or none) to keep them here." : "Change it in the model settings → Voice to keep audio here."}
              </p>
              <div className="chat-settings-actions">
                <button type="button" className="primary" onClick={() => void allow()}>Allow {ask.host}</button>
                <button type="button" onClick={() => setAsk(undefined)}>Not now</button>
              </div>
            </div>
          )}
          {camera && <CameraCapture onClose={() => setCamera(false)} fit={TOGETHER - store.pending.length} onDone={(shots) => void store.addImages(shots, "camera")} onVideo={store.addVideo} onScan={(t, s) => void scanned(t, s, unitLookup)} scanHint={owner ? "A unit's code sets the unit on the bench; anything else goes into your message." : "What it says goes into your message."} />}
        </>
      }
      aboveInput={<><RefChips />{noSpeech.note}</>}
      {...(webcam || touchScreen ? { onCamera: () => setCamera(true) } : {})}
      placeholder={noteHint(ai.calls, "Commands (/help)") ?? "Ask about the cell, or /help…  (Enter to send, Shift+Enter for a new line)"}
      inputExtra={
        <>
          <MicButton onPhone={z.prefs?.phoneMic} state={voice.state} status={voiceOk} dictation={noSpeech.device} talkKeys={keymap.talk.map(showCombo).join("/")} onStart={() => void startVoice()} onFinish={() => void finishVoice()} />
        </>
      }
    />
  );
}

/** The reference chips waiting to go with the next message (D0165): what each stands for, and × to drop it. */
function RefChips() {
  useSyncExternalStore(askStore.subscribe, () => askStore.version);
  const list = askStore.refs;
  if (!list.length) return null;
  return (
    <div className="chat-refs" aria-label="References in your next message">
      {list.map((r: ChatRef) => (
        <span key={`${r.kind}:${r.id}`} className="chip on" title={`${r.kind}${r.by ? ` by ${r.by}` : ""}: ${r.text}`}>
          {chipOf(r)}
          <button type="button" className="chip-x" aria-label={`Remove reference ${r.label}`} onClick={() => askStore.remove(r)}>×</button>
        </span>
      ))}
    </div>
  );
}

/** Buttons under a command's answer (D0148): run another command, open a knowledge base file, print a traveler. */
function Actions({ list, client, openFile, run, ask }: { list: ChatAction[]; client: SessionClient; openFile: (id: string) => void; run: (command: string) => void; ask: (text: string) => void }) {
  return (
    <div className="chat-actions">
      {list.map((a) => (
        <button
          key={a.label}
          type="button"
          className="chip"
          title={"command" in a ? a.command : "file" in a ? a.file : "ask" in a ? a.ask : "Print the traveler sheet (a new window)"}
          onClick={() => ("command" in a ? run(a.command) : "file" in a ? openFile(`disk:workspace:${a.file}`) : "ask" in a ? ask(a.ask) : void printTraveler(client, a.traveler))}
        >
          {a.label}
        </button>
      ))}
    </div>
  );
}

/** A unit's traveler sheet in a new window to print (plain HTML with the serial as a QR code, D0119). */
async function printTraveler(client: SessionClient, serial: string) {
  try {
    const t = await client.call("units.traveler", { serial });
    const url = URL.createObjectURL(new Blob([t.html], { type: "text/html" }));
    if (!window.open(url, "_blank")) toast("Your browser blocked the traveler window; allow pop-ups for this page.");
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (e) {
    toast((e as Error).message);
  }
}

/** Thumbnails and words of what was shown with a message (D0074); saved images are fetched once. */
const thumbs = new Map<string, Promise<string>>();
const loadSaved = (client: SessionClient, path: string): Promise<string> => {
  let p = thumbs.get(path);
  if (!p) thumbs.set(path, (p = client.call("chat.attachment", { path }).then((r) => `data:${r.mediaType};base64,${r.data}`)));
  // A video isn't kept for another look: it is megabytes.
  p.then((d) => d.startsWith("data:video/") && thumbs.delete(path), () => thumbs.delete(path));
  return p;
};
/** Saved thumbnails for one connection (stable, so a thumbnail is fetched once). */
const loaders = new WeakMap<SessionClient, (path: string) => Promise<string>>();
/** What the chat says once a code was looked up. */
function unitSaid(): { kind: "info" | "error"; text: string; shown: true } {
  const ctx = unitStore.ctx;
  if (unitStore.error || !ctx) return { kind: "error", text: `Unit: ${unitStore.error ?? "not found"}`, shown: true };
  return { kind: "info", text: `Unit on the bench: ${ctx.unit.serial}${ctx.unit.revision ? ` rev ${ctx.unit.revision}` : ""}${ctx.warnings.length ? ` (⚠ ${ctx.warnings[0]})` : ""}. The chat knows it now; the Unit chip above has the details.`, shown: true };
}
/** A code that the camera read (Q0390): a unit's sets the unit, any other's words go into the box, also when the unit can't be set. Nothing is opened or sent by it. */
async function scanned(text: string, symbology: Symbology | undefined, lookup: UnitLookup | undefined): Promise<void> {
  const raw = await cameraUnit(text, lookup);
  if (raw) await unitStore.scan(raw, "camera", symbology);
  if (!raw || unitStore.error) return boxText.add(text);
  store.set([...store.items, unitSaid()]);
}
type UnitLookup = (raw: string) => Promise<string | undefined>;

const loaderFor = (client: SessionClient) => {
  let f = loaders.get(client);
  if (!f) loaders.set(client, (f = (path: string) => loadSaved(client, path)));
  return f;
};

/** The image an id names, from the messages shown (D0144). */
function photoSrc(items: ChatItem[], id: string | undefined): ShownAttachment | undefined {
  if (!id) return undefined;
  for (const it of items) if (it.kind === "user") for (const a of it.attachments ?? []) if (a.id === id && (a.src || a.saved)) return a;
  return undefined;
}

/** An agent's mark_photo: the photo with its marks, which can be filed in the unit's record. */
function PhotoWithMarks({ client, src: shown, id, marks, canFile }: { client: SessionClient; src: ShownAttachment; id: string; marks: PhotoMark[]; canFile: boolean }) {
  const src = useAttachmentSrc(shown, loaderFor(client));
  if (!src) return <div className="muted">🖼 marks on {id}</div>;
  return (
    <div className="msg msg-ai photo-answer" aria-label={`Marks on ${id}`}>
      <MarkedPhoto src={src} marks={marks} alt={`${shown.title ?? id}, marked by the agent`} />
      <div className="photo-marks-list muted">{marks.map((m) => m.label).filter(Boolean).join(" · ") || `${marks.length} mark${marks.length === 1 ? "" : "s"}`} (marked by the AI)</div>
      {canFile && <FileToUnit client={client} src={src} marks={marks} caption={`${shown.title ?? "photo"}${marks.some((m) => m.label) ? `: ${marks.flatMap((m) => (m.label ? [m.label] : [])).join(", ")}` : ""}`} />}
    </div>
  );
}

/** One tap files the photo (with any marks drawn in) in the unit's record (D0144; units add-on). */
function FileToUnit({ client, src, marks, caption }: { client: SessionClient; src: string; marks: PhotoMark[]; caption: string }) {
  const [done, setDone] = useState<string>();
  const unit = useSyncExternalStore((f) => asBuiltStore.subscribe(f), () => asBuiltStore.serial);
  const file = async () => {
    const serial = unit ?? window.prompt("File this photo in which unit? (serial)")?.trim();
    if (!serial) return;
    try {
      const r = await client.call("units.photo", { serial, image: await markedImage(src, marks), caption });
      setDone(r.message);
    } catch (e) {
      setDone(`Not filed: ${(e as Error).message}`);
    }
  };
  return done ? <div className="muted">{done}</div> : <button type="button" className="mini" onClick={() => void file()}>{unit ? `File in ${unit}` : "File in a unit…"}</button>;
}
