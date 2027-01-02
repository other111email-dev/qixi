/**
 * Built-in chat (D0025). Each human's browser gets its own conversation with
 * a chat agent that runs here, in the session server, so API keys stay on
 * this machine and never reach the browser. The agent joins the session as
 * its own client (in process), as an agent actor acting for that human.
 *
 * The chosen provider/model is kept in ~/.config/zhinu/chat.json (or
 * $ZHINU_CONFIG_DIR). No secrets are stored: Anthropic credentials come from
 * the SDK's environment variables or `ant auth login` profile, an optional
 * key for a hosted OpenAI-compatible server from ZHINU_OPENAI_API_KEY.
 */
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
/** Biggest PDF kept from a chat message, in bytes (the workbench's PDF_MAX; batch 32 review, Y finding 5). */
export const CHAT_FILE_MAX = 40_000_000;
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { isOf, type Named } from "./access/store.ts";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, normalize, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { anthropicCredentials, ChatAgent, type ChatImage, type ChatModel, claudeCodeStatus, createModel, createViewer, DEFAULT_CONFIG, imageModelConfig, type ModelAccess, probeOpenAICompat, providerLabel, SessionLink, whereOf } from "@zhinu/agent";
import { computerGoesTo } from "./ai/goes-to.ts";
import { type AiAsk, type AiChoice, type AlwaysFile, type AlwaysRule, type ChatAgentState, CLAUDE_CODE_MODE_DEFAULT, type ClaudeCodeMode, describePermission, guardedPath, needsAiOk, offersFor, parseAlwaysFile, type PermissionAnswer, type PermissionRequest, ruleCovers, WRITE_TOOLS } from "@zhinu/core";
import type { ContextPart, PermissionAsk, PermissionReply } from "@zhinu/agent";
import { NO_PICTURES } from "./connect/offer.ts";
import { type Actor, Anchor, type ChatAttachment, type ChatConfig, type ChatEvent, type ChatStatus, connectSession, type DataRoute, type ImageModelConfig, type SavedAttachment, type SocketCtor } from "@zhinu/core";
import type { AskNews } from "./notices/answer-news.ts";
import { z } from "zod";
import { cellIdNow, cellIndexOnce, relKey, isInside } from "@zhinu/kb-host";

const ConfigSchema = z.object({
  provider: z.enum(["openai-compatible", "anthropic", "claude-code"]),
  model: z.string().max(200),
  baseUrl: z.url().optional(),
  effort: z.enum(["low", "medium", "high", "xhigh", "max"]).optional(),
  claudeCodeAccess: z.enum(["read", "edit"]).optional(),
  images: z.object({ via: z.enum(["chat", "claude-code", "anthropic", "openai-compatible", "none"]), model: z.string().max(200).optional(), baseUrl: z.url().optional() }).optional(),
});

/** What an image model is asked about each of the person's images (D0144). */
export const DESCRIBE_PROMPT = `Describe this image for another AI model that can't see it. It is helping an electronics engineer or technician in a schematic editor.
Say what it shows (a board photo, a screenshot, a schematic drawing, a label, a part…). Copy exactly any text you can read: part numbers, markings, reference designators (R12, U3), values, labels, error messages. For a board: which parts and areas are visible, anything that looks damaged, reworked, missing or wrong. For a schematic: its parts with values and how they connect. Say where things are in the picture (top left, centre…) so they can be pointed at. Be factual and brief; say when you can't read something.`;

/** The MCP bridge in this monorepo (run with the same Node; it strips TypeScript types itself). */
const MCP_MAIN = fileURLToPath(new URL("../../mcp/src/main.ts", import.meta.url));
/**
 * Inside the desktop app (the installed Qixi, Q0051) `process.execPath` is Qixi's Electron: the bridge runs on it as
 * Node (batch 40 c2), or it would start a second Qixi, which hands over to this one and quits. With sign-in on it finds
 * its token in this server's `server.json` (Q0058): it is told the folder, never the token (Claude Code's command line
 * holds this, and other accounts can read a command line).
 */
const bridgeEnv = () => {
  const cfg = process.env["ZHINU_CONFIG_DIR"];
  const env = { ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: "1" } : {}), ...(cfg ? { ZHINU_CONFIG_DIR: cfg } : {}) };
  return Object.keys(env).length ? { env } : {};
};

/** The repository the server runs in, for Claude Code to work in. */
function repoRoot(): string {
  try {
    return execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
  } catch {
    return process.cwd();
  }
}

/**
 * Which model answers a window's chat, and how it is reached (Q0080): the choice of whoever runs this Qixi for
 * their own chats (chat.json, D0025), or for a person on a server the AI they picked. The key is never in it: `access`
 * makes the calls.
 */
export interface ChatRoute {
  /** Another one: the conversation starts again with the new model. */
  key: string;
  config: ChatConfig;
  /** The owner's own choice on this computer: Claude Code and its tools, and models by the environment's keys. */
  computer: boolean;
  access?: ModelAccess;
  /** Whom it goes to (Q0420), for one that isn't this computer's own choice; undefined: nothing leaves this computer or its network. */
  to?: AiAsk | undefined;
  /**
   * The AI on the person's own computer (Q0270) instead of a model the server asks. It gets the words they typed and nothing else:
   * no cell's name, no earlier conversation, no pictures (those may hold other people's words).
   */
  own?: (/** The chat, the same for every message in it. */ chat: string, /** This conversation, for `placeOf`. */ id: string) => ChatModel & { answeredBy(): string };
}

/** What the chat says to someone who picked no AI, or has none to pick. */
export const NO_AI = "Your chat has no AI: pick one in Your account, or add your own there. Everything else in Qixi works without one";

interface Conversation {
  route: ChatRoute;
  /** Images are being described before the message goes to the chat model (D0144). */
  preparing?: AbortController | undefined;
  agent: ChatAgent;
  model: ChatModel;
  /** Person + design: where its Claude Code conversation is remembered for after a restart (D0155). */
  resumeKey?: string;
  link: SessionLink;
  actor: Actor;
  person: string;
  /** Claude Code's mode for this chat (Qixi Q0015): the person's default when it started, then the chat's menu. */
  mode: ClaudeCodeMode;
  /** Cards waiting for the person, by id. */
  waiting: Map<string, { request: PermissionRequest; answer(a: PermissionAnswer, by: string): void; cancel(): void }>;
  /** "Allow for this chat" answers: the kinds of request (`scope`, in a folder) that no longer ask in this chat. */
  allowed: Set<string>;
  /** Sends to the window it was last asked from, and keeps the cards with that exchange. */
  tell?: (e: ChatEvent) => void;
  /** When the conversation began (ms): connections opened later can't answer its cards (review fix 3). */
  since: number;
  /** The connection whose chat it is now; another one after its person came back (Q0250). */
  window: string;
  /** The connection the last question was asked from: its agent works there until the answer is over, whatever the page that came after has open. */
  askedIn: string;
  /** What its agent joins the session with, and its AI is called with: they find the connection it is asked from now by it (`placeOf`). */
  id: string;
  /** Another connection took it over that didn't show it is the page that asked: it may say no to Claude Code's cards, not yes (Q0250). */
  unproved?: boolean;
}

/**
 * "Always for this folder" answers (Qixi Q0015, review fix 5): per person, on this computer, in the config folder's
 * `claude-code-always.json` (schemaVersion 1), by knowledge base (its real path). Never in the knowledge base: a shared
 * or cloned one would bring someone else's answers. Only the person who gave a rule sees it and is covered by it.
 */
export class AlwaysRules {
  private file: string;
  private kb: () => string;
  private idOf: (person: string) => string | undefined;
  constructor(file: string, kb: () => string, idOf: (person: string) => string | undefined = () => undefined) {
    this.idOf = idOf;
    this.file = file;
    this.kb = kb;
  }
  private all(): AlwaysFile {
    let text: string | undefined;
    try {
      text = readFileSync(this.file, "utf8");
    } catch {
      text = undefined;
    }
    return parseAlwaysFile(text);
  }
  /** A rule of an earlier person of the name isn't used, nor thrown away. */
  private theirs = (r: AlwaysRule, person: string) => r.by === person && r.person === this.idOf(person);
  /** The person's rules for this knowledge base. */
  list(person: string): AlwaysRule[] {
    return (this.all().kbs[this.kb()] ?? []).filter((r) => this.theirs(r, person));
  }
  private write(rules: AlwaysRule[]) {
    const f = this.all();
    f.kbs[this.kb()] = rules;
    mkdirSync(join(this.file, ".."), { recursive: true });
    writeFileSync(this.file, `${JSON.stringify(f, null, 2)}\n`);
  }
  add(rule: AlwaysRule) {
    const id = this.idOf(rule.by), r = { ...rule, ...(id === undefined ? {} : { person: id }) };
    const rest = (this.all().kbs[this.kb()] ?? []).filter((x) => !(x.folder === r.folder && x.scope === r.scope && this.theirs(x, r.by)));
    this.write([...rest, r]);
  }
  remove(person: string, folder: string, scope: string): AlwaysRule[] {
    this.write((this.all().kbs[this.kb()] ?? []).filter((x) => !(x.folder === folder && x.scope === scope && this.theirs(x, person))));
    return this.list(person);
  }
  /** Their account is deleted (Q0400): every rule they gave, in every knowledge base. */
  forget(who: Named) {
    const f = this.all(), kbs = Object.fromEntries(Object.entries(f.kbs).map(([kb, rules]) => [kb, rules.filter((r) => !isOf(r, who))]));
    if (JSON.stringify(kbs) !== JSON.stringify(f.kbs)) writeFileSync(this.file, `${JSON.stringify({ ...f, kbs }, null, 2)}\n`);
  }
}

/** A path's real place: symlinks followed as far as the path exists, `~` expanded (review fix 7). */
export function realPath(path: string, base: string): string {
  const p = path === "~" ? homedir() : path.startsWith("~/") ? join(homedir(), path.slice(2)) : isAbsolute(path) ? path : resolve(base, path);
  let head = resolve(p);
  const rest: string[] = [];
  for (;;) {
    try {
      return join(realpathSync(head), ...rest.reverse());
    } catch {
      const up = dirname(head);
      if (up === head) return resolve(p);
      rest.push(basename(head));
      head = up;
    }
  }
}

/** Sets up scratch/ in the knowledge base for Claude Code's own files (Qixi Q0015): git-ignored by its own .gitignore. */
export function ensureScratch(kb: string) {
  const dir = join(kb, "scratch");
  if (existsSync(join(dir, ".gitignore"))) return;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, ".gitignore"), "# Claude Code's scratch files in the Qixi chat (Q0015): never kept in git.\n*\n");
}

/** What a client may attach (D0074): a few images of a few MB each, a PDF (D0509), a short video with its pictures (Q0390). */
const AttachmentsSchema = z
  .array(
    z.object({
      title: z.string().max(200).optional(),
      image: z.object({ mediaType: z.enum(["image/png", "image/jpeg"]), data: z.string().max(8_000_000).regex(/^[A-Za-z0-9+/=]*$/) }).optional(),
      text: z.string().max(20_000).optional(),
      anchors: z.array(Anchor).max(200).optional(),
      overlays: z.array(z.string()).max(500).optional(),
      video: z.object({ mediaType: z.enum(["video/mp4", "video/webm"]), data: z.string().max(12_100_000).regex(/^[A-Za-z0-9+/=]*$/) }).optional(),
      kind: z.enum(["image", "file"]).optional(),
      // One that is too large is told so (`keepSent`), so its size isn't refused here.
      file: z.object({ name: z.string().max(200), mediaType: z.literal("application/pdf"), data: z.string().regex(/^[A-Za-z0-9+/=]*$/) }).optional(),
      id: z.string().regex(/^[\w-]{1,40}$/).optional(),
      source: z.enum(["paste", "drop", "file", "camera"]).optional(),
      codes: z.array(z.object({ text: z.string().max(4000), symbology: z.string().max(40).optional() })).max(20).optional(),
    }),
  )
  .max(8);

export const checkAttachments = (a: unknown): ChatAttachment[] => (a === undefined ? [] : (AttachmentsSchema.parse(a) as ChatAttachment[]));

/** Where a chat keeps what a person sent, by id, until the server restarts (D0144; PDFs: batch 32 g11, D0509). */
export interface SentStore {
  files: Map<string, { data: string; name: string; person: string }>;
  images: Map<string, { image: ChatImage; person: string; title?: string }>;
}

/**
 * Keep a message's PDFs and images by id for the tools that read them, and take the PDFs' bytes out of the message.
 * The page chooses the ids, so an id another person's attachment already has gets a fresh one (nobody replaces
 * someone else's), and a PDF over CHAT_FILE_MAX isn't kept (the workbench refuses those; a client that doesn't is
 * refused here): batch 32 review, Y finding 5. withAttachments names the ids as they are after this.
 */
export function keepSent(attachments: ChatAttachment[], person: string, store: SentStore): void {
  for (const a of attachments) {
    const owner = (id: string) => (store.files.get(id) ?? store.images.get(id))?.person;
    if (a.id && (a.file || a.image) && owner(a.id) !== undefined && owner(a.id) !== person) a.id = `${a.kind === "file" ? "pdf" : "img"}-${randomUUID().slice(0, 8)}`;
    if (a.kind === "file" && a.id && a.file) {
      a.title ??= a.file.name;
      if (a.file.data.length > Math.ceil(CHAT_FILE_MAX / 3) * 4) {
        a.text = `${a.text ? `${a.text}\n` : ""}This PDF is over ${CHAT_FILE_MAX / 1e6} MB, so it wasn't kept: ask the person for its path on this computer instead.`;
        delete a.file;
        delete a.id;
        continue;
      }
      store.files.set(a.id, { data: a.file.data, name: a.file.name, person });
      while (store.files.size > 20) store.files.delete(store.files.keys().next().value!);
      delete a.file; // the bytes stay here, not in the model's message or the transcript
      continue;
    }
    if (a.kind !== "image" || !a.id || !a.image) continue;
    store.images.set(a.id, { image: a.image, person, ...(a.title ? { title: a.title } : {}) });
    while (store.images.size > 40) store.images.delete(store.images.keys().next().value!);
  }
}

/** What a person sent, only for them or an agent acting for them (`person`: personOf the caller, undefined for neither). */
export function sentTo<T extends { person: string }>(entry: T | undefined, person: string | undefined): T | undefined {
  return entry && person !== undefined && entry.person === person ? entry : undefined;
}

/**
 * Keep the chat transcript small (D0057): each image becomes a file in the
 * design's chat/attachments/ folder and the transcript keeps only its path.
 */
export function saveAttachments(chatDir: string, at: string, attachments: ChatAttachment[]): SavedAttachment[] {
  return attachments.map((a, i) => {
    const out: SavedAttachment = { ...(a.title ? { title: a.title } : {}), ...(a.text ? { text: a.text } : {}), ...(a.anchors?.length ? { anchors: a.anchors } : {}), ...(a.kind ? { kind: a.kind } : {}), ...(a.id ? { id: a.id } : {}), ...(a.source ? { source: a.source } : {}), ...(a.codes?.length ? { codes: a.codes } : {}) };
    if (a.image) {
      const name = `attachments/${at.replace(/[:.]/g, "-")}-${i}.${a.image.mediaType === "image/png" ? "png" : "jpg"}`;
      mkdirSync(join(chatDir, "attachments"), { recursive: true });
      writeFileSync(join(chatDir, name), Buffer.from(a.image.data, "base64"));
      out.image = name;
      if (a.video) writeFileSync(join(chatDir, (out.video = name.replace(/\.\w+$/, a.video.mediaType === "video/mp4" ? ".mp4" : ".webm"))), Buffer.from(a.video.data, "base64"));
    }
    return out;
  });
}

/** An image or a video saved with the chat; only files under chat/attachments/. */
export function readAttachment(chatDir: string, path: string): { mediaType: string; data: string } {
  const file = normalize(join(chatDir, path));
  if (!isInside(file, join(chatDir, "attachments")) || !/\.(png|jpe?g|mp4|webm)$/i.test(file) || !existsSync(file)) throw new Error(`No such chat attachment: ${path}`);
  return { mediaType: /\.png$/i.test(file) ? "image/png" : /\.mp4$/i.test(file) ? "video/mp4" : /\.webm$/i.test(file) ? "video/webm" : "image/jpeg", data: readFileSync(file).toString("base64") };
}

/**
 * The words that go with what the person showed (D0074): every model gets
 * them, so ink reaches models without vision, and the anchors let the agent
 * act on exactly what was marked.
 */
export function withAttachments(text: string, attachments: ChatAttachment[]): string {
  if (!attachments.length) return text;
  const blocks = attachments.map((a, i) => {
    const lines = a.kind === "file" && !a.id
      ? [`[PDF from the person (${a.source === "drop" ? "dropped in" : "attached"}): ${a.file?.name ?? a.title ?? "a PDF"}, not kept.]`]
      : a.kind === "file"
      ? [`[PDF ${a.id ?? ""} from the person (${a.source === "drop" ? "dropped in" : "attached"}): ${a.file?.name ?? a.title ?? "a PDF"}. Look at it with look_at_original (image: "${a.id ?? ""}"); to port a schematic, read schematic_porting_guide. Kept until the server restarts.]`]
      : a.kind === "image"
      ? [`[Image${a.id ? ` ${a.id}` : ""} from the person (${a.source === "camera" ? "a photo just taken with the camera" : a.source === "paste" ? "pasted" : a.source === "drop" ? "dropped in" : "attached"}): ${a.title ?? "image"}${a.image ? ", the picture is with this message" : ""}]`]
      : [`[Shown to you with this message${attachments.length > 1 ? ` (${i + 1})` : ""}: ${a.title ?? "the person's view"}${a.image ? ", with a picture" : ""}]`];
    if (a.text) lines.push(a.text);
    if (a.anchors?.length) lines.push(`Anchors of what it marks: ${JSON.stringify(a.anchors)}`);
    return lines.join("\n");
  });
  return `${text}\n\n${blocks.join("\n\n")}`;
}

/** Before the name of a chat, where its agent says whom it follows (hello `follow`): its window may be another one by then (Q0250). */
export const CHAT_OF = "chat:";

export class ChatHost {
  private file: string;
  /** The model for a window's chat; none: its person has no AI. Default: this computer's own choice, for everyone. */
  routeOf: (window: string, chat?: string, /** Called by a message, instead of the one they chose (Q0450). */ ai?: AiChoice) => ChatRoute | undefined = () => this.computer();
  /** Why a window has none, in its person's words. */
  whyNone: (window: string, ai?: AiChoice) => string = () => NO_AI;
  /** Throws unless this person said OK to what they write going there (Q0420). Asked before every way out of here. `picture`: the host that they allowed pictures to before. The session sets it. */
  mayGo: (person: string, to: AiAsk | undefined, picture?: string) => void = (_p, to) => {
    if (to) throw needsAiOk(to);
  };
  /** Whom a route's words go to, and the pictures that its person adds. */
  goesTo = (r: ChatRoute): AiAsk | undefined => (r.computer ? computerGoesTo(r.config) : r.to);
  picturesGoTo(r: ChatRoute): AiAsk | undefined {
    const i = r.access ? "chat" : imageModelConfig(r.config);
    return i === "none" ? undefined : i === "chat" ? this.goesTo(r) : computerGoesTo(i);
  }
  /** Somebody took their OK back: what goes there for them now ends. */
  holdBack(): void {
    for (const [window, c] of [...this.conversations]) {
      try {
        this.mayGo(c.person, this.goesTo(c.route));
      } catch {
        this.drop(window);
      }
    }
  }
  /** This computer's own choice (chat.json). */
  computer = (): ChatRoute => ({ key: "computer", config: this.config, computer: true });
  /** The connection a window's agent joins the session with: as its person, never as more. Default: one for all. */
  socketFor: (askedIn: string, window: string) => SocketCtor = () => this.socket;
  /** Each person's Claude Code conversation per design, so a chat picks up again after a server restart or page reload (D0155). */
  private resumeFile: string;
  private config: ChatConfig;
  private conversations = new Map<string, Conversation>();
  private socket: SocketCtor;
  private rpcUrl: () => string | undefined;
  /**
   * Extra system context for a person's agent, read on every message (the unit on their bench, D0070). `window`: the
   * connection the conversation belongs to, so it can name the person's *other* windows (D0290) and say what is open
   * in this one.
   */
  contextFor: (person: string, window: string) => ContextPart[] = () => [];
  /** The knowledge base the chat's Claude Code works in (Qixi Q0015); none: the repository, as before. */
  kb: () => string | undefined = () => undefined;
  /** The person's default Claude Code mode for new chats (Settings → Agents, Qixi Q0015). */
  defaultMode: (person: string) => ClaudeCodeMode = () => CLAUDE_CODE_MODE_DEFAULT;
  /**
   * Cards and answers go to every window of the person in this chat (Qixi Q0015), not only the one that asked: the
   * session sends them on. Default: the asking window only.
   */
  fanOut: (clientId: string, e: ChatEvent, emit: (e: ChatEvent) => void) => void = (_c, e, emit) => emit(e);
  /** Qixi runs on a server (Q0059): this computer is the server's, not the one its owner sits at. */
  onServer = false;
  /** Whether a window's agent may start programs of this computer by itself (ngspice for a debug tree): the owner's. */
  programsFor: (window: string) => boolean = () => true;
  /** Sends to one window outside an answer (askPerson). */
  toWindow: (window: string, e: ChatEvent) => void = () => undefined;
  /** The windows showing the same chat as `window`, itself among them. */
  windowsOf: (window: string) => string[] = (w) => [w];
  /** Requests of agents that the server holds until their person answers (D0540), by id. */
  private readonly held = new Map<string, { window: string; person: string; since: number; asker?: string; /** The asker is this chat's own AI, which can't open a connection. */ own?: boolean; request: PermissionRequest; answer(a: PermissionAnswer | "cancelled", by?: string): void }>();
  /** A card came or went (the session map's "1 waiting"). */
  onWaiting: () => void = () => undefined;
  /** For notifications (Q0260): an agent asks its person something. How answers end is told in session.ts. */
  asked: (q: AskNews) => void = () => undefined;
  readonly always: AlwaysRules;

  /** `rpcUrl`: where external processes (Claude Code's MCP bridge) reach this session. */
  private readonly configDir: string;
  /** The settings folder as it is written and as it really is (it may be a link). */
  private settingsAt = (): string[] => [...new Set([this.configDir, realPath(this.configDir, this.configDir)])];
  /** Which person of a name what they allow is kept for (store.ts, rightsOf). */
  idOf: (person: string) => string | undefined = () => undefined;
  /** A window's conversation was let go. */
  dropped: (clientId: string, chat: string) => void = () => undefined;

  constructor(socket: SocketCtor, rpcUrl: () => string | undefined, configDir = process.env.ZHINU_CONFIG_DIR ?? join(homedir(), ".config", "zhinu")) {
    this.socket = socket;
    this.rpcUrl = rpcUrl;
    this.configDir = resolve(configDir);
    this.file = join(configDir, "chat.json");
    this.resumeFile = join(configDir, "claude-code-chats.json");
    this.always = new AlwaysRules(join(configDir, "claude-code-always.json"), () => {
      const kb = this.kb();
      return kb ? realPath(kb, kb) : "(no knowledge base)";
    }, (person) => this.idOf(person));
    let saved: unknown;
    try {
      saved = JSON.parse(readFileSync(this.file, "utf8"));
    } catch {
      saved = undefined;
    }
    const parsed = ConfigSchema.safeParse(saved);
    this.config = parsed.success ? (parsed.data as ChatConfig) : { ...DEFAULT_CONFIG };
  }

  private actorFor(human: Actor, route: ChatRoute): Actor {
    return {
      kind: "agent",
      id: `chat-${randomUUID().slice(0, 8)}`,
      model: route.config.model || (route.config.provider === "openai-compatible" ? "unknown" : "claude-opus-5-5"),
      provider: labelOf(route),
      onBehalfOf: human.id,
      // Never more rights than the person it answers (D0069).
      ...(human.role ? { role: human.role } : {}),
    };
  }

  /**
   * The chat's status. `fresh` (after the person saves the settings): Claude Code is asked again and the reply waits for
   * it. Otherwise (every page load asks) the reply never waits on Claude Code (F13, Q0054): it carries the last answer,
   * and a check runs in the background; `claudeCode.checking` says one is running (Settings asks again when it ends).
   */
  async status(allowed: (host: string) => boolean = () => true, opts: { fresh?: boolean; route?: ChatRoute | undefined } = {}): Promise<ChatStatus> {
    const route = "route" in opts ? opts.route : this.computer();
    if (!route?.computer) {
      // Someone else's window: their own model, and nothing of this computer's (its addresses, keys, Claude Code).
      const images = route ? this.imagesRoute(route) : undefined;
      if (images?.host) images.allowed = allowed(images.host);
      return { config: { provider: route?.config.provider ?? "openai-compatible", model: route?.config.model ?? "" }, anthropic: { credentials: "profile-or-none" }, local: { ok: false, models: [] }, claudeCode: { installed: false, loggedIn: false }, ...(images ? { images } : {}) };
    }
    const probeUrl = this.config.images?.via === "openai-compatible" && this.config.provider !== "openai-compatible" ? this.config.images.baseUrl ?? DEFAULT_CONFIG.baseUrl! : this.config.baseUrl ?? DEFAULT_CONFIG.baseUrl!;
    // The local server's probe has its own 1.5 s limit (probeOpenAICompat) and answers in milliseconds when it runs.
    const local = this.config.provider === "openai-compatible" || this.config.baseUrl || this.config.images?.via === "openai-compatible" ? await probeOpenAICompat(probeUrl, process.env.ZHINU_OPENAI_API_KEY) : { ok: false, models: [] };
    const images = this.imagesRoute();
    if (images.host) images.allowed = allowed(images.host);
    const claudeCode = opts.fresh ? await this.claudeCode.refresh() : this.claudeCode.peek();
    return { ...(this.onServer ? { onServer: true as const } : {}), config: this.config, anthropic: { credentials: anthropicCredentials() }, local, claudeCode, images };
  }

  /** Claude Code's install and login (`claude auth status`, 2.1–5.2 s each in batch 41's baseline), kept and refreshed in the background. */
  readonly claudeCode = new ClaudeCodeCheck();

  /** Where the person's own images go now (D0144), before asking whether they may. */
  imagesRoute(route: ChatRoute = this.computer()): DataRoute & { via: ImageModelConfig["via"] } {
    if (route.access) return { via: "chat", where: route.access.host ? "cloud" : "local", label: route.access.name, ...(route.access.host ? { host: route.access.host } : {}), allowed: true };
    const r = imageModelConfig(route.config);
    if (r === "none") return { via: "none", where: "off", label: "no image model (plain code only)", allowed: true };
    const cfg = r === "chat" ? route.config : r;
    const configured = cfg.provider !== "openai-compatible" || !!cfg.model;
    if (!configured) return { via: r === "chat" ? "chat" : cfg.provider, where: "off", label: "no model chosen", allowed: true };
    const w = whereOf(cfg);
    const who = cfg.provider === "claude-code" ? `Claude (${cfg.model || "claude-opus-5-5"}) via Claude Code` : cfg.provider === "anthropic" ? `Claude (${cfg.model || "claude-opus-5-5"}) via the Anthropic API` : `${cfg.model} (${w.where})`;
    return { via: r === "chat" ? "chat" : cfg.provider, where: w.where, label: r === "chat" ? `the chat model, ${who}` : who, ...(w.where === "cloud" ? { host: w.host } : {}), allowed: true };
  }

  /** The image model's config when it isn't the chat model (for the session map). */
  imageModel(): ChatConfig | "chat" | "none" {
    return imageModelConfig(this.config);
  }

  /** The person's recent images by the page's id (D0144), for agent tools that point at, file or read one. */
  private recent = new Map<string, { image: ChatImage; person: string; title?: string }>();
  image(id: string): { image: ChatImage; person: string; title?: string } | undefined {
    return this.recent.get(id);
  }

  /** The person's recent PDFs by the page's id (batch 32 g11, D0509): what look_at_original and compare_to_original read. */
  private recentFiles = new Map<string, { data: string; name: string; person: string }>();
  sentFile(id: string): { data: string; name: string; person: string } | undefined {
    return this.recentFiles.get(id);
  }

  /**
   * Have the image model describe one image (D0144). The text goes to the chat model with the
   * message, labelled as written by that model.
   */
  async describe(image: ChatImage, person: string, note?: string, route: ChatRoute = this.computer(), stop?: AbortSignal): Promise<{ text: string; actor: Actor }> {
    const r = imageModelConfig(route.config);
    if (r === "none") throw new Error("No image model (Model settings → Images: none)");
    return this.look(r === "chat" ? route : { ...this.computer(), config: r }, `${DESCRIBE_PROMPT}${note ? `\n\nWhat else is known about it: ${note}` : ""}`, image, person, "You describe images in words for another model.", undefined, stop);
  }

  /** One picture, one question, one answer from `cfg`, with no tools and nothing kept. */
  private async look(route: ChatRoute, prompt: string, image: ChatImage, person: string, system: string, timeoutMs = 120_000, stop?: AbortSignal): Promise<{ text: string; actor: Actor }> {
    const cfg = route.config;
    this.mayGo(person, this.goesTo(route), route.computer ? whereOf(cfg).host : route.access?.host);
    const model = createViewer(cfg, tmpdir(), route.access, this.onServer); // throws if not configured
    let text = "", blind = "";
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    const stopped = () => ctl.abort();
    stop?.addEventListener("abort", stopped, { once: true });
    try {
      await model.send(prompt, {
        system,
        tools: [],
        runTool: async () => ({ text: "No tools here.", isError: true }),
        emit: (e) => {
          if (e.type === "text") text += e.text;
          else if (e.type === "info" && /image|picture/i.test(e.text)) blind = e.text;
          else if (e.type === "error") throw new Error(e.text);
        },
        signal: ctl.signal,
        maxSteps: 1,
      }, [image]);
    } finally {
      clearTimeout(timer);
      stop?.removeEventListener("abort", stopped);
      model.close?.(); // used once: don't leave a Claude Code process waiting (D0155)
    }
    if (blind) throw new Error(`The model can't see pictures: ${blind}`);
    return { text, actor: { kind: "agent", id: `vision-${randomUUID().slice(0, 8)}`, model: cfg.model || "claude-opus-5-5", provider: labelOf(route).replace("via Zhinü chat", "via Zhinü (image model)"), onBehalfOf: person } };
  }

  /**
   * One question, one text answer from a model, with no tools and nothing kept (Q0040's second look). Replaceable in
   * tests (a stub provider: `vi.spyOn(ChatHost.prototype, "askOnce")`).
   */
  async askOnce(cfg: ChatConfig, prompt: string, system: string, signal: AbortSignal, access?: ModelAccess): Promise<string> {
    const model = createViewer(cfg, tmpdir(), access, this.onServer); // throws if not configured
    let text = "";
    try {
      await model.send(prompt, {
        system,
        tools: [],
        runTool: async () => ({ text: "No tools here.", isError: true }),
        emit: (e) => {
          if (e.type === "text") text += e.text;
          else if (e.type === "error") throw new Error(e.text);
        },
        signal,
        maxSteps: 1,
      });
    } finally {
      model.close?.();
    }
    return text;
  }

  /**
   * The verifying model (Q0040): the chat's provider, `model` or the chat's own; refused when none is set up or when it
   * is one of `authors` (an agent never verifies its own work). Its actor acts for `person`.
   */
  verifier(person: string, model?: string, route: ChatRoute = this.computer()): { cfg: ChatConfig; access?: ModelAccess; actor: Actor & { kind: "agent" }; /** Throws once its person said no. */ may(): void } {
    // An AI picked from the server's or their own is that one model: another name on the same key would be nobody's choice.
    if (route.access && model && model !== route.config.model) throw new Error(`Your AI now is ${route.access.name}: pick another in Your account for a second look by another model`);
    const cfg: ChatConfig = { ...route.config, ...(model ? { model } : {}) };
    const id = cfg.model || (cfg.provider === "openai-compatible" ? "" : "claude-opus-5-5");
    if (!id) throw new Error("No model is set up (Model settings): a person verifies instead, as before (a second model is a power feature, Q0040)");
    const may = () => this.mayGo(person, this.goesTo({ ...route, config: cfg }));
    may();
    return { cfg, may, ...(route.access ? { access: route.access } : {}), actor: { kind: "agent", id: `verify-${randomUUID().slice(0, 8)}`, model: id, provider: (route.access ? labelOf(route) : providerLabel(cfg)).replace("via Zhinü chat", "via Zhinü (verify with another model)"), onBehalfOf: person } };
  }

  /** One verdict from a `verifier` (Q0040), with a time limit. */
  async secondLook({ cfg, access, may }: Pick<ReturnType<ChatHost["verifier"]>, "cfg" | "access" | "may">, prompt: string, system: string, timeoutMs = 180_000): Promise<string> {
    may();
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      return await this.askOnce(cfg, prompt, system, ctl.signal, access);
    } finally {
      clearTimeout(timer);
    }
  }

  async configure(config: ChatConfig, allowed?: (host: string) => boolean): Promise<ChatStatus> {
    const parsed = ConfigSchema.parse(config) as ChatConfig;
    this.config = parsed;
    mkdirSync(join(this.file, ".."), { recursive: true });
    writeFileSync(this.file, `${JSON.stringify(parsed, null, 2)}\n`);
    // A different model is a different actor: start fresh conversations (of the windows that use it).
    for (const [id, c] of [...this.conversations]) if (c.route.computer) this.drop(id);
    // The person just saved (maybe after `claude auth login`): ask Claude Code again and wait for its answer.
    return this.status(allowed, { fresh: true });
  }

  private resumable(): Record<string, { id: string; model: string; at: string }> {
    try {
      return JSON.parse(readFileSync(this.resumeFile, "utf8")) as Record<string, { id: string; model: string; at: string }>;
    } catch {
      return {};
    }
  }

  /** The conversation kept under this key, or under the name its cell had before (Qixi Q0084), the newest. */
  private savedFor(key: string, cell: string): { id: string; model: string; at: string } | undefined {
    const all = this.resumable(), kb = this.kb();
    if (all[key] || !kb || cell.startsWith("chat:")) return all[key];
    const before = key.slice(0, key.length - cell.length), index = cellIndexOnce(kb);
    return Object.entries(all)
      .filter(([k]) => {
        const old = k.startsWith(before) ? k.slice(before.length) : "";
        return old !== "" && !old.includes("\u0000") && !old.startsWith("chat:") && cellIdNow(kb, old, index()) === cell;
      })
      .sort((a, b) => b[1].at.localeCompare(a[1].at))[0]?.[1];
  }

  private remember(conv: Conversation) {
    const id = conv.model.conversationId?.();
    if (!id || !conv.resumeKey) return;
    const all = this.resumable(), model = this.resumeFor(conv);
    all[conv.resumeKey] = { id, model, at: new Date().toISOString() };
    const keep = Object.entries(all).sort((a, b) => b[1].at.localeCompare(a[1].at)).slice(0, 200);
    try {
      mkdirSync(join(this.resumeFile, ".."), { recursive: true });
      writeFileSync(this.resumeFile, `${JSON.stringify(Object.fromEntries(keep), null, 2)}\n`);
    } catch (e) {
      // Only the next start of this chat knows less (a full disk): the answer itself still arrives.
      console.error(`Qixi: which Claude Code conversation goes on isn't kept: ${(e as Error).message}`);
    }
  }

  /** Their account is deleted (Q0400): which conversations of theirs would go on, and what they always allowed. */
  forget(who: Named): void {
    const all = Object.entries(this.resumable()), rest = all.filter(([k]) => {
      const [by, ...more] = k.split("\u0000");
      return !isOf({ by: by!, person: more.length > 1 ? more[0] : undefined }, who);
    });
    if (rest.length < all.length) writeFileSync(this.resumeFile, `${JSON.stringify(Object.fromEntries(rest), null, 2)}\n`);
    this.always.forget(who);
  }

  /** With which model a kept conversation goes on. On their own computer: with the same AI, whatever model it names. */
  private resumeFor = (conv: Conversation): string => (conv.route.own ? conv.route.key : this.modelFor(conv));
  private modelFor(conv: Conversation): string {
    if (conv.route.own) return (conv.model as ReturnType<NonNullable<ChatRoute["own"]>>).answeredBy();
    return conv.actor.kind === "agent" ? conv.actor.model : this.config.model;
  }

  /** The model answering for this client's conversation (for the saved chat). */
  modelOf(clientId: string): string {
    const c = this.conversations.get(clientId);
    return c ? this.modelFor(c) : (this.routeOf(clientId)?.config.model ?? "");
  }

  /** The same for an answer that is being given, asked when it is over: a person's own computer names its model on the way, and the conversation may be gone by then. */
  modelIn(window: string): () => string {
    const c = this.conversations.get(window);
    return c ? () => this.modelFor(c) : () => "";
  }

  /** Another AI called or picked, or its setup changed: the next message starts with that one, told what was said before (`recap`). */
  refresh(window: string, ai?: AiChoice): void {
    const c = this.conversations.get(window);
    if (c && this.outdated(window, c, ai) && !this.goOn(window, c, ai)) this.drop(window);
  }

  /**
   * Another model of the same Gemini key (Qixi Q0210): the conversation goes on with everything in it, so nothing is
   * looked up twice when one model's day is over. What it does from now on carries the new model's name.
   */
  private goOn(window: string, c: Conversation, ai?: AiChoice): boolean {
    const to = this.routeOf(window, c.id, ai), own = "own:gemini:";
    if (!to?.key.startsWith(own) || !c.route.key.startsWith(own) || !c.model.goOnWith) return false;
    const human: Actor = { kind: "human", id: c.person };
    c.model.goOnWith(to.config.model, to.access?.fetch);
    c.link.close();
    c.route = to;
    // The same chat, so the same one to undo what was drawn in it; each change says which model made it.
    c.actor = { ...this.actorFor(human, to), id: c.actor.id };
    c.link = this.linkFor(c.id, c.actor, () => c);
    c.agent.goOnWith(c.link);
    return true;
  }

  /** An agent's own connection, on the design of the window its chat (`id`) was asked from: looked up when it connects (`placeOf`). */
  private linkFor(id: string, actor: Actor, chat: () => Conversation): SessionLink {
    return new SessionLink(() => connectSession("memory://session", actor, this.socketFor(chat().askedIn, chat().window), 5000, undefined, { follow: id }), { programs: () => this.programsFor(chat().window), me: () => actor });
  }

  /** Nothing is being answered, and the window's AI is another one now: the next message won't go on with this conversation. */
  private outdated(window: string, c: Conversation, ai?: AiChoice): boolean {
    return c.route.key !== this.routeOf(window, undefined, ai)?.key && !c.agent.running && !c.preparing;
  }

  /**
   * `recap`: earlier exchanges about this design, given to a new conversation
   * with its first message, so it knows what was said before (D0057).
   * `resumeKey` (the design): a Claude Code chat continues its own earlier
   * conversation about it instead, when there is one (D0155).
   * `ai`: the one this message calls (Q0450). `since`: what others answered in this chat after a time, for a
   * conversation that goes on where it was then.
   */
  send(clientId: string, human: Actor, text: string, emit: (e: ChatEvent) => void, recap?: string, attachments: ChatAttachment[] = [], onUsage?: (u: { input: number; output: number }) => void, resumeKey?: string, opts: { ai?: AiChoice | undefined; since?: (at: string, model: string) => string } = {}): void {
    if (human.kind !== "human") throw new Error("The built-in chat is for people; agents can use the session directly.");
    const to = this.routeOf(clientId, undefined, opts.ai);
    if (!to) throw new Error(this.whyNone(clientId, opts.ai));
    if (to.own && attachments.length) throw new Error(NO_PICTURES);
    this.mayGo(human.id, this.goesTo(to));
    this.refresh(clientId, opts.ai);
    let conv = this.conversations.get(clientId);
    if (!conv) {
      const url = this.rpcUrl(), id = `${CHAT_OF}${randomUUID()}`, route = this.routeOf(clientId, id, opts.ai)!;
      // The chat's agent works on the design of the window it was started from, and follows it there (D0189),
      // in process and through Claude Code's MCP bridge alike.
      // All of Claude Code (Qixi Q0015): its cwd is the knowledge base (scratch/ set up there), its mode the chat's.
      const kb = this.kb();
      const claude = route.computer && route.config.provider === "claude-code";
      if (route.config.provider === "claude-code" && !claude) throw new Error("Claude Code runs for the server admin only"); // never on a server for someone else
      if (kb && claude) ensureScratch(kb);
      const state = { mode: this.pendingModes.get(clientId) ?? this.defaultMode(human.id) };
      this.pendingModes.delete(clientId);
      const key = resumeKey && (claude || route.own) ? [human.id, this.idOf(human.id), resumeKey].filter((x) => x !== undefined).join("\u0000") : undefined;
      const model = route.own?.(key ?? id, id) ?? createModel(route.config, url && route.computer ? { cwd: kb ?? repoRoot(), mcp: { command: process.execPath, args: [MCP_MAIN, "--url", url, "--follow", id], ...bridgeEnv() }, human: human.id, mode: () => state.mode, ...(kb ? { kb } : {}), settings: this.settingsAt(), onServer: this.onServer } : undefined, route.access); // throws if not configured
      const actor = this.actorFor(human, route);
      const link = this.linkFor(id, actor, () => conv!);
      conv = { route, agent: new ChatAgent(model, link, () => this.contextFor(human.id, conv!.window)), model, link, actor, person: human.id, ...(key ? { resumeKey: key } : {}), get mode() { return state.mode; }, set mode(m: ClaudeCodeMode) { state.mode = m; }, waiting: new Map(), allowed: new Set(), since: Date.now(), window: clientId, askedIn: clientId, id };
      // Pick up this person's last Claude Code conversation about the design (not one another tab is using): it has the whole chat, a recap only the gist.
      const saved = key && recap ? this.savedFor(key, resumeKey!) : undefined;
      const inUse = (id: string) => [...this.conversations.values()].some((c) => c.model.conversationId?.() === id);
      const resumed = !!saved && saved.model === this.resumeFor(conv) && !inUse(saved.id) && !!model.resume;
      if (resumed) model.resume!(saved!.id);
      this.conversations.set(clientId, conv);
      const missed = resumed && !route.own ? opts.since?.(saved!.at, saved!.model) : undefined;
      if (missed) text = `[Said in this chat since your last answer, and answered by another AI; for context only]\n${missed}\n[End of it]\n\n${text}`;
      if (recap && !resumed && !route.own) text = `[Earlier conversation about this cell, saved by Zhinü; for context only]\n${recap}\n[End of earlier conversation]\n\n${text}`;
    }
    if (conv.agent.running || conv.preparing) throw new Error("Still answering the previous message");
    const cv = conv, toClient = emit;
    cv.askedIn = clientId;
    delete cv.unproved; // this window asks now
    emit = (e) => {
      if (e.type === "done") this.remember(cv);
      // Whoever listens may fail, never the answer: this is also what a failed answer is told with.
      try {
        toClient(e);
      } catch (x) {
        console.error(`Qixi: a chat's answer couldn't be passed on: ${(x as Error).message}`);
      }
    };
    cv.tell = toClient;
    const askPermission = (req: PermissionAsk, signal: AbortSignal) => this.ask(cv, req, signal, toClient);
    keepSent(attachments, human.id, { files: this.recentFiles, images: this.recent });
    const viewer = conv.route.own ? "chat" : imageModelConfig(conv.route.config);
    const own = attachments.filter((a) => a.kind === "image" && a.image);
    if (viewer === "chat" || !own.length) {
      const images = attachments.flatMap((a) => (a.image ? [a.image] : []));
      conv.agent.send(withAttachments(text, attachments), emit, { images, askPermission, ...(onUsage ? { onUsage } : {}) }).catch((e: Error) => {
        emit({ type: "error", text: e.message });
        emit({ type: "done" });
      });
      return;
    }
    // Another model sees the person's images (or none does): they go to it, and its words go to the chat model.
    const c = conv;
    const stopped = (c.preparing = new AbortController()).signal;
    void (async () => {
      for (const a of own) {
        if (stopped.aborted) break;
        if (viewer === "none") {
          a.text = `${a.text ? `${a.text}\n` : ""}No model looked at this image (Images: none in Model settings): only what plain code read from it is here.`;
          continue;
        }
        const id = `describe-${randomUUID().slice(0, 8)}`;
        emit({ type: "tool_call", id, name: "describe_image", args: { image: a.id ?? a.title ?? "image", model: viewer.model || viewer.provider } });
        try {
          const d = await this.describe(a.image!, human.id, a.text, c.route, stopped);
          const by = d.actor.kind === "agent" ? `${d.actor.model} (${whereOf(viewer).where === "cloud" ? "cloud" : "local"}, the image model)` : "the image model";
          a.text = `${a.text ? `${a.text}\n` : ""}Described by ${by}, not by you: ${d.text.trim()}`;
          emit({ type: "tool_result", id, text: d.text.trim(), isError: false });
        } catch (e) {
          a.text = `${a.text ? `${a.text}\n` : ""}The image model couldn't describe it (${(e as Error).message}).`;
          emit({ type: "tool_result", id, text: (e as Error).message, isError: true });
        }
      }
      // The chat model gets Zhinü's own ink pictures as before, and the words about the person's images.
      const images = attachments.flatMap((a) => (a.image && a.kind !== "image" ? [a.image] : []));
      c.preparing = undefined;
      // Meanwhile dropped (the window closed, New chat, its person is no owner any more): nothing starts for it.
      if (stopped.aborted || this.conversations.get(c.window) !== c) return emit({ type: "done" });
      await c.agent.send(withAttachments(text, attachments), emit, { images, askPermission, ...(onUsage ? { onUsage } : {}) });
    })().catch((e: Error) => {
      c.preparing = undefined;
      emit({ type: "error", text: e.message });
      emit({ type: "done" });
    });
  }

  /**
   * Show a model one picture with a question and get its text back (D0134, D0144): a fresh,
   * tool-less conversation, nothing kept. The image model when one is set (Model settings →
   * Images), else the chat model. Throws when no model is set up or it can't see pictures.
   */
  async see(prompt: string, image: { mediaType: "image/png" | "image/jpeg"; data: string }, person: string, timeoutMs = 120_000, system = "You read hand-drawn diagrams and answer with JSON only.", route: ChatRoute = this.computer()): Promise<{ text: string; actor: Actor }> {
    const r = imageModelConfig(route.config);
    if (r === "none") throw new Error("No image model (Model settings → Images: none)");
    return this.look(r === "chat" ? route : { ...this.computer(), config: r }, prompt, image, person, system, timeoutMs);
  }

  /** The configured model and who is talking to it now (session map, D0078). No secrets. */
  snapshot(): { config: ChatConfig; conversations: { person: string; running: boolean }[]; images: { via: ImageModelConfig["via"]; label: string; model?: string; where?: "local" | "cloud"; host?: string } } {
    const r = this.imagesRoute();
    const m = imageModelConfig(this.config);
    const images = { via: r.via, label: r.label, ...(typeof m === "object" ? { model: m.model, ...(r.where !== "off" ? { where: r.where } : {}), host: r.host ?? whereOf(m).host } : {}) };
    return { config: this.config, conversations: [...this.conversations.values()].map((c) => ({ person: c.person, running: c.agent.running || !!c.preparing })), images };
  }

  /** One window's conversation, for the person's other chats (D0290): whether it is answering and on which model. None: no chat started there. */
  /** Whether a window has a live agent conversation (D0447: a new one is told where the person is). */
  hasConversation(clientId: string): boolean {
    return this.conversations.has(clientId);
  }

  /** Whether its AI keeps the conversation itself and takes it up by name (`resumeKey`). */
  keepsItself(clientId: string): boolean {
    return this.conversations.get(clientId)?.resumeKey !== undefined;
  }

  windowState(clientId: string): { running: boolean; model: string } | undefined {
    const c = this.conversations.get(clientId);
    return c ? { running: c.agent.running || !!c.preparing, model: this.modelFor(c) } : undefined;
  }

  /** A path from Claude Code, relative to the knowledge base ("/"-separated); undefined: outside it (or no knowledge base). */
  private rel(path: string): string | undefined {
    const kb = this.kb();
    if (!kb) return undefined;
    // Real paths on both sides (review fix 7): scratch/x -> .. can't hide a design file, ~/x is the home folder.
    const root = realPath(kb, kb);
    const r = relKey(root, realPath(path, root));
    return r.startsWith("..") || isAbsolute(r) ? undefined : r.replace(/\\/g, "/") || ".";
  }

  /**
   * Claude Code asks (Qixi Q0015). Design files are refused without asking (the guard holds even if a deny rule was
   * missed). An earlier "Allow for this chat" or the person's own "Always for this folder" answers a request with a
   * kind and no warning; anything with a warning (on the ask list, reaching a local server, naming design files, a
   * compound or wrapped command) always gets a card, with Allow and Deny only. The card goes to every window of the
   * person in the chat and waits; the first answer from a window that was open before Claude Code started wins.
   */
  private ask(conv: Conversation, req: PermissionAsk, signal: AbortSignal, emit: (e: ChatEvent) => void): Promise<PermissionReply> {
    const d = describePermission(req.tool, req.input, (p) => this.rel(p), this.settingsAt());
    if (WRITE_TOOLS.has(req.tool) && d.path) {
      // Qixi's own settings are the person's (D0540): "Ask me first" would be worth little if an agent could write them.
      const own = realPath(this.configDir, this.configDir), to = relKey(own, realPath(d.path, this.kb() ?? process.cwd()));
      if (!to.startsWith("..") && !isAbsolute(to)) return Promise.resolve({ behavior: "deny", message: "Refused by Zhinü: these are Qixi's own settings, which only the person changes (Settings)." });
      const r = this.rel(d.path);
      const why = r !== undefined ? guardedPath(r) : undefined;
      if (why) return Promise.resolve({ behavior: "deny", message: `Refused by Zhinü: ${why}.` });
    }
    const chatKey = d.scope && !d.warning ? `${d.scope}\u0000${d.folder ?? ""}` : undefined;
    if (chatKey && (conv.allowed.has(chatKey) || this.always.list(conv.person).some((r) => ruleCovers(r, d, conv.person)))) return Promise.resolve({ behavior: "allow" });
    const request: PermissionRequest = {
      id: `perm-${randomUUID().slice(0, 8)}`, tool: req.tool, title: d.title, ...(d.detail ? { detail: d.detail } : {}), ...(req.reason ? { reason: req.reason } : {}),
      ...(d.scope ? { scope: d.scope } : {}), ...(d.warning ? { warning: d.warning } : {}), ...(d.folder !== undefined ? { folder: d.folder } : {}),
      offers: offersFor({ tool: req.tool, ...(d.scope ? { scope: d.scope } : {}), ...(d.warning ? { warning: d.warning } : {}), ...(d.folder !== undefined ? { folder: d.folder } : {}) }), at: new Date().toISOString(),
    };
    return new Promise<PermissionReply>((done) => {
      const finish = (answer: PermissionAnswer | "cancelled", by?: string) => {
        if (!conv.waiting.delete(request.id)) return;
        signal.removeEventListener("abort", onAbort);
        this.fanOut(conv.window, { type: "permission_done", id: request.id, answer, ...(by ? { by } : {}) }, emit);
        this.onWaiting();
      };
      const onAbort = () => {
        finish("cancelled");
        done({ behavior: "deny", message: "Taken back." });
      };
      conv.waiting.set(request.id, {
        request,
        answer: (a, by) => {
          if (a === "allow-chat" && chatKey) conv.allowed.add(chatKey);
          if (a === "allow-folder" && chatKey && d.scope && d.folder !== undefined) this.always.add({ folder: d.folder, scope: d.scope, by, at: new Date().toISOString() });
          finish(a, by);
          done(a === "deny" ? { behavior: "deny", message: `${by} said no in Zhinü's chat. Don't try another way to do the same; ask them what they'd like instead.` } : { behavior: "allow" });
        },
        cancel: onAbort,
      });
      signal.addEventListener("abort", onAbort, { once: true });
      this.fanOut(conv.window, { type: "permission", request }, emit);
      this.asks({ window: conv.window, person: conv.person, ai: labelOf(conv.route) });
    });
  }

  /** A card waits for its person now, whoever asks: the one place that hears of it. */
  private asks(q: AskNews): void {
    this.onWaiting();
    // The card is there and waits: whoever is told of it may fail, never the question.
    try {
      this.asked(q);
    } catch (e) {
      console.error(`Qixi: nobody could be told that an agent asks: ${(e as Error).message}`);
    }
  }

  /**
   * An agent wants something only its person can allow (D0540, Arduino libraries): the same card, in the person's
   * window `window`, whichever model the agent is and whether or not it is the chat's own. True: allowed.
   */
  askPerson(window: string, person: string, card: Pick<PermissionRequest, "tool" | "title" | "detail" | "reason" | "from">, o: { /** The agent's connection: gone, nobody waits for the answer. */ asker?: string; /** It is the chat's own AI (in process). */ own?: boolean; waitMs?: number } = {}): Promise<{ answer: PermissionAnswer | "cancelled"; by?: string }> {
    if ([...this.held.values()].filter((h) => h.person === person).length >= 3) return Promise.reject(new Error("Three of these wait for your person already: let them answer first"));
    const id = `perm-${randomUUID().slice(0, 8)}`, conv = this.conversations.get(window), request: PermissionRequest = { id, ...card, offers: ["allow", "deny"], at: new Date().toISOString() };
    // Kept from now: when the window itself is gone, the others that showed the card are still told.
    const shown = new Set(this.windowsOf(window));
    const tell = (e: ChatEvent) => {
      // The window it is now: its person may have come back with another page (Q0250).
      const now = this.held.get(id)?.window ?? conv?.window ?? window;
      if (conv?.agent.running && conv.tell) conv.tell(e);
      else this.toWindow(now, e);
      for (const w of new Set([...shown, ...this.windowsOf(now)])) if (w !== now) this.toWindow(w, e);
    };
    return new Promise((done) => {
      const answer = (a: PermissionAnswer | "cancelled", by?: string) => {
        if (!this.held.delete(request.id)) return;
        clearTimeout(timer);
        tell({ type: "permission_done", id: request.id, answer: a, ...(by ? { by } : {}) });
        this.onWaiting();
        done({ answer: a, ...(by ? { by } : {}) });
      };
      const timer = setTimeout(() => answer("cancelled"), o.waitMs ?? 10 * 60_000);
      timer.unref?.();
      this.held.set(request.id, { window, person, since: conv?.since ?? Date.now(), request, answer, ...(o.asker ? { asker: o.asker } : {}), ...(o.own ? { own: true } : {}) });
      tell({ type: "permission", request });
      this.asks({ window, person, ai: card.from ?? (conv ? labelOf(conv.route) : "") });
    });
  }

  /** Takes back the cards of a chat that ended, or of an agent that is gone: a later yes would be for nobody. */
  takeBack(of: { window: string } | { asker: string }): void {
    for (const h of [...this.held.values()]) if ("window" in of ? h.window === of.window : h.asker === of.asker) h.answer("cancelled");
  }

  private heldIn = (window: string) => [...this.held.values()].filter((h) => h.window === window).map((h) => h.request);

  /**
   * The person answers a card from one of their windows (Qixi Q0015); the first answer wins. `from`: the answering
   * connection and when it connected. Review fix 3: a connection opened after this conversation began (which a command
   * Claude Code ran could have opened, as the person, since `hello` names itself) can't answer; the chat's own window
   * always can. (Not the process start: a new window changes the chat's context, which restarts Claude Code.)
   */
  answer(person: string, id: string, answer: PermissionAnswer, from?: { id: string; since: number }) {
    const h = this.held.get(id);
    if (h) {
      if (h.person !== person) throw new Error("That card is another person's");
      if (!h.request.offers.includes(answer)) throw new Error(`"${answer}" isn't offered for this request`);
      // As below: a connection the agent could have opened for itself after it began doesn't answer.
      const conv = this.conversations.get(h.window);
      if (from && answer !== "deny" && from.since >= h.since && (from.id !== h.window || (conv?.unproved && !h.own))) throw new Error("This window opened after the agent asked, so it can't answer; answer in the chat window that shows the card");
      return h.answer(answer, person);
    }
    for (const [window, c] of this.conversations) {
      const w = c.waiting.get(id);
      if (!w) continue;
      if (c.person !== person) throw new Error("That card is another person's");
      if (!w.request.offers.includes(answer)) throw new Error(`"${answer}" isn't offered for this request`);
      // Nor yes in a window that took the chat over without showing it is the page that asked: a command of Claude Code's could have opened it (Q0250).
      const late = !!from && from.since >= c.since;
      if (late && from.id !== window) throw new Error("This window opened after Claude Code started in that chat, so it can't answer its cards; answer in the chat's own window or one that was open before");
      if (late && c.unproved && c.route.config.provider === "claude-code" && answer !== "deny") throw new Error("This window opened after Claude Code asked, so here you can only say no. Then write that it may go on, and it asks again");
      w.answer(answer, person);
      return;
    }
    throw new Error("That request was already answered or taken back");
  }

  /** A card that the AI of this window's own chat asks, one that can do no more than the window: not Claude Code, nor a program. */
  cardOfOwn(id: string, window: string): boolean {
    const h = this.held.get(id);
    return !!h?.own && h.window === window && this.conversations.get(window)?.route.config.provider !== "claude-code";
  }

  /** One window's chat agent (Qixi Q0015): the mode and the cards waiting; `mode` changes it for this chat. */
  agentState(clientId: string, person: string, mode?: ClaudeCodeMode): ChatAgentState {
    const c = this.conversations.get(clientId);
    if (c && c.person !== person) throw new Error("That chat is another person's");
    if (mode && c) c.mode = mode; // the next message restarts Claude Code in it (the conversation resumes)
    // The AI that is answering; else the one the next message goes to, also when another was picked since the last one.
    const provider = (c && !this.outdated(clientId, c) ? c.route : this.routeOf(clientId))?.config.provider ?? "openai-compatible";
    const m = c?.mode ?? this.pendingModes.get(clientId) ?? this.defaultMode(person);
    if (mode && !c) this.pendingModes.set(clientId, mode);
    return { window: clientId, person, provider, ...(provider === "claude-code" ? { mode: mode ?? m } : {}), waiting: [...(c ? [...c.waiting.values()].map((w) => w.request) : []), ...this.heldIn(clientId)] };
  }

  /** Modes chosen in a window before its first message. */
  private pendingModes = new Map<string, ClaudeCodeMode>();

  /** Every chat's agent state (the session map). */
  agentStates(): ChatAgentState[] {
    return [...this.conversations.entries()].map(([id, c]) => ({ window: id, person: c.person, provider: c.route.config.provider, ...(c.route.config.provider === "claude-code" ? { mode: c.mode } : {}), waiting: [...[...c.waiting.values()].map((w) => w.request), ...this.heldIn(id)] }));
  }

  stop(clientId: string) {
    this.takeBack({ window: clientId });
    const c = this.conversations.get(clientId);
    c?.preparing?.abort();
    c?.agent.stop();
  }

  /** The AI that a chat's agent is, for what its own tools ask of an AI: the one that was called, not another company's (Q0450). */
  aiOfAgent(chat: string): ChatRoute | undefined {
    return chat.startsWith(CHAT_OF) ? [...this.conversations.values()].find((c) => c.id === chat)?.route : undefined;
  }

  /** The connection in whose place a chat's agent works now; undefined: no such chat, or it is over. */
  placeOf(chat: string): string | undefined {
    return chat.startsWith(CHAT_OF) ? [...this.conversations.values()].find((c) => c.id === chat)?.askedIn : undefined;
  }
  /** Where the agent of a window's chat works. */
  placeIn(window: string): string | undefined {
    return this.conversations.get(window)?.askedIn;
  }
  workIn(window: string, place: string): void {
    const c = this.conversations.get(window);
    if (c) c.askedIn = place;
  }
  /** The window of the chat whose agent works in a connection's place. */
  workingIn(place: string): string | undefined {
    return [...this.conversations.values()].find((c) => c.askedIn === place)?.window;
  }

  /** Its person came back with another page (Q0250): the conversation, and the cards that wait in it, are that window's now. `proved`: it is the page that asked. */
  move(from: string, to: string, proved: boolean): void {
    const c = this.conversations.get(from);
    if (!c || from === to) return;
    this.conversations.delete(from);
    this.conversations.set(to, c);
    c.window = to;
    if (proved) delete c.unproved;
    else c.unproved = true;
    for (const h of this.held.values()) if (h.window === from) h.window = to;
    this.pendingModes.delete(from);
    this.onWaiting();
  }

  /**
   * An idle conversation goes to the page of its person that asks now (Q0250), and nothing else of the old page: cards of other agents wait on there
   * (whoever opened a page after they asked mustn't answer them by it), and each page keeps the mode that was chosen in it.
   */
  handTo(from: string, to: string): void {
    const c = this.conversations.get(from);
    if (!c || from === to || this.conversations.has(to)) return;
    const usual = this.defaultMode(c.person);
    if (c.mode !== usual) this.pendingModes.set(from, c.mode);
    c.mode = this.pendingModes.get(to) ?? usual;
    this.pendingModes.delete(to);
    this.conversations.delete(from);
    this.conversations.set(to, c);
    c.window = c.askedIn = to;
    // Its agent works by that page's sign-in from now on.
    c.link.close();
    c.link = this.linkFor(c.id, c.actor, () => c);
    c.agent.goOnWith(c.link);
    this.onWaiting();
  }

  /** Forget a conversation (reset, its person signed out, or gone for longer than an answer goes on: session.ts, Q0250). */
  drop(clientId: string, keepMode = true, /** Cards of other agents that wait in the window go too. */ cards = true) {
    if (cards) this.takeBack({ window: clientId });
    const conv = this.conversations.get(clientId);
    if (!keepMode) this.pendingModes.delete(clientId);
    if (!conv) return;
    // Another chat in the same window keeps the mode chosen there; New chat starts from the person's default.
    if (keepMode && conv.mode !== this.defaultMode(conv.person)) this.pendingModes.set(clientId, conv.mode);
    conv.preparing?.abort();
    conv.agent.reset();
    conv.link.close();
    this.conversations.delete(clientId);
    this.dropped(clientId, conv.id);
  }
}

/** How a route is named in provenance. */
const labelOf = (r: ChatRoute): string => (r.access ? `${r.access.label} via Zhinü chat` : providerLabel(r.config));

type ClaudeCodeState = ChatStatus["claudeCode"];

/**
 * Claude Code's status, kept (Q0054): `peek()` answers at once with the last answer (`checking: true` while a check
 * runs, and before the first answer `installed: false` with `checking: true`) and starts a check when none ran in the
 * last {@link ClaudeCodeCheck.GAP_MS}. One value, no growth: nothing to bound or clean up; a new server asks again.
 */
export class ClaudeCodeCheck {
  /**
   * How long after a check ends `peek()` won't start another. A page load asks `chat.status` from several panels
   * within a second or two (ChatPanel, Niulang's panels and cards): one check serves them all. Chosen, not measured;
   * Settings' Save always checks again (`refresh`).
   */
  static readonly GAP_MS = 5000;
  private last: ClaudeCodeState | undefined;
  private endedAt = 0;
  private running: Promise<ClaudeCodeState> | undefined;
  private readonly check: () => Promise<ClaudeCodeState>;
  constructor(check: () => Promise<ClaudeCodeState> = claudeCodeStatus) {
    this.check = check;
  }

  peek(): ClaudeCodeState {
    if (!this.running && Date.now() - this.endedAt > ClaudeCodeCheck.GAP_MS) void this.refresh();
    const v = this.last ?? { installed: false, loggedIn: false };
    return this.running ? { ...v, checking: true } : v;
  }

  refresh(): Promise<ClaudeCodeState> {
    this.running ??= this.check()
      .catch(() => ({ installed: false, loggedIn: false }))
      .then((v) => {
        this.last = v;
        this.endedAt = Date.now();
        this.running = undefined;
        return v;
      });
    return this.running;
  }
}
