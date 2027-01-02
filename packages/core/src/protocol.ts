/**
 * Live-session protocol (D0004): JSON-RPC-style messages over a WebSocket.
 * The web app, agents (via the MCP bridge) and scripts are all clients.
 *
 *   client → server  { id, method, params }
 *   server → client  { id, result } | { id, error: { message } }
 *   server → client  { event, data }   (broadcasts)
 *
 * Every connection says who it is first ("hello"), so every change carries
 * its actor (D0016). Protocol version: `PROTOCOL` below (now "zhinu/v6"; the versions and what each added are
 * listed beside it, D0013).
 *
 * Each connection has its own open design (zhinu/v2, D0189): two windows on two
 * designs don't switch each other. An agent connection follows a window (the
 * one that started it, `follow`, or its person's latest one), or names its own
 * design (`design`). Events about a design go only to the connections on it.
 *
 * zhinu/v3 (D0204): `state.get` and `txn` leave out each sheet's KiCad text
 * (`SheetDoc.kicad`, see lean.ts); exports and re-imports still have it, in the
 * engine. v1 and v2 connections get the full project as before.
 */
import type { RealStep } from "./make-real.ts";
import type { Board, BoardKey, DrcReport, DrcWaiver, LvsReport, ReadReport } from "@zhinu/board";
import type { LayoutReview } from "./layout-review.ts";
import type { Patch } from "immer";
import type { CommandCall, DispatchResult } from "./engine.ts";
import type { HistoryBatch } from "./history.ts";
import type { SharedLibSymbols } from "./lean.ts";
import type { Prefs } from "./keymap.ts";
import type { AlwaysRule, ChatAgentState, ClaudeCodeMode, PermissionAnswer, PermissionRequest } from "./claude-code-chat.ts";
import type { ExplorerRoots } from "./explorer-roots.ts";
import type { LibSymbol, Project } from "./model.ts";
import type { DesignItems } from "./design-items.ts";
import type { CellPin } from "./cell-symbol.ts";
import type { SymbolEditCheck } from "./symbol-edit.ts";
import type { PageEntry } from "./page-list.ts";
import type { Footprint, FootprintCheck, FootprintHit, FootprintIssue } from "./footprints.ts";
import type { Anchor, StepEnd, Walkthrough } from "./overlays.ts";
import type { JlcListStatus, OnlineProviderId, PartProviderInfo, PartResult, PartSearchResponse } from "./parts.ts";
import type { Actor } from "./provenance.ts";
import type { Role } from "./roles.ts";
import type { SimMethods } from "./sim-protocol.ts";
import type { BomViewRequest } from "./bom-view.ts";
import type { BomLinesChange } from "./bom-lines.ts";
import type { BuyPlan, BuyPlanChange } from "./buy-list.ts";
import type { WholeBom } from "./whole-bom.ts";
import type { CodeEvents, CodeMethods } from "./live-run.ts";
import type { ArduinoMethods } from "./arduino-libraries.ts";
import type { TextEditMethods } from "./text-edit.ts";
import type { PythonMethods } from "./python-protocol.ts";
import type { DatasheetEvents, DatasheetMethods } from "./datasheet-protocol.ts";
import type { Models3dEvents, Models3dMethods } from "./model-records-protocol.ts";
import type { LayoutEditEvents, LayoutEditMethods } from "./layout-edit-protocol.ts";
import type { AccessMe, AccessMethods } from "./access-protocol.ts";
import type { BackupMethods } from "./backup-protocol.ts";
import type { AiChoice, AiMethods, AiMine, AiProgramMethods } from "./ai-protocol.ts";
import type { ServerMethods } from "./server-protocol.ts";
import type { PeopleEvents, PeopleMethods } from "./people-protocol.ts";
import type { TrashEvents, TrashMethods } from "./trash-protocol.ts";
import type { ProjectCopyMethods } from "./project-copy.ts";
import type { OpenDialogMethods } from "./open-protocol.ts";
import type { PourMethods } from "./pour-protocol.ts";
import type { TouchupMethods } from "./touchup-protocol.ts";
import type { ParasiticsEvents, ParasiticsMethods } from "./parasitics-protocol.ts";
import type { LayoutMeasureEvents, LayoutMeasureMethods } from "./layout-measure-protocol.ts";
import type { RouteMethods } from "./route-protocol.ts";
import type { LibraryMethods, SharedLibraryState } from "./library-protocol.ts";
import type { WikiMethods } from "./wiki-protocol.ts";
import type { MasksMethods } from "./masks-protocol.ts";
import type { BindMethods } from "./library-bind.ts";
import type { SystemMethods } from "./system-protocol.ts";
import type { FaultsMethods } from "./faults-protocol.ts";
import type { AnswersMethods } from "./answers-protocol.ts";
import type { UnitsMethods } from "./units-protocol.ts";
import type { LabMethods, LabPending, LabTermLine } from "./lab-protocol.ts";
import type { LabAsk, LabShared, LabSharedMethods } from "./lab-shared-protocol.ts";
import type { FromProgram, OwnCallsMethods, OwnCallState, ToProgram } from "./own-calls-protocol.ts";
import type { RoomsMethods } from "./rooms-protocol.ts";
import type { AiAsk, SafetyMethods } from "./safety-protocol.ts";
import type { TasksEvents, TasksMethods } from "./tasks-protocol.ts";
import type { BigPlotInfo, PlotBigMethods } from "./plot-big.ts";
import type { PlotRunMethods } from "./raw-columns.ts";
import type { DiagnosisMethods } from "./diagnosis-protocol.ts";
import type { KbInkMethods, KbKeepMethods, KbWhiteboardMethods } from "./kb-ink-protocol.ts";
import type { LabConsoleLine, LabSupplyChannel } from "./lab-protocol.ts";
import type { ActivityPulse, DeviceKind, SessionMap } from "./session-map.ts";
import type { JobInfo, WorkerInfo } from "./jobs.ts";
import type { TraceOptions, TraceResult } from "./trace.ts";
import type { CellRowsTable, CellRowFinding, CellOption, CellRow, ConfigUse } from "./cell-table.ts";
import type { ExplodeRequest, FileRequest, LocalSetting, PointAnswer, PointRequest, TabRequest } from "./workbench.ts";
import type { PlotOp, PlotRequest, PlotView, PlotWindowInfo } from "./plot-view.ts";
import type { PlotNames } from "./plot-files.ts";
import type { PersonInfo, Symbology, UnitContext, UnitContextConfig, UnitCorrection } from "./unit-context.ts";
import type { CellThere } from "./cell-there.ts";
import type { FeaturePending, FeaturesState } from "./modules.ts";
import type { NewerRelease } from "./newer-release.ts";
import type { ProblemReport } from "./problem-report.ts";

/**
 * zhinu/v6 (Zhinü D0524, batch 43 s3): several people on one cell. `selection.set` / `selection.get` and the `selection`
 * event are the person's own (an agent's: its person's), no longer one for everyone on the cell; the others' come with
 * `people`. New: `people.list`, `pointer.set`, the `people`, `pointer` and `movedAfterYou` events, and `from` on
 * `objects.move` / `objects.drag` and the layout's move and drag. An older client needs no translation: it gets its
 * person's selection, which for one person is what it got before.
 * zhinu/v5 (Qixi Q0047, batch 38 b9): the card's sections are only Fields and Pins; what's known about a part or net is
 * its Knowledge wiki page (`view.show` / the `view` event's `wiki`). A v4 or older client's `knowledge` / `groups` /
 * `history` sections become `wiki: true` (`viewShowSections`), and a v4 window still gets its old sections (`oldViewEvent`).
 * zhinu/v4 (D0472): methods say cell and layout (`cell.open`, `layout.file`, …); the old names still work, from any client (renames.ts).
 */
export const PROTOCOL = "zhinu/v6";

/** What an undo or redo did, or why it didn't (D0362). `who`: "you", a person's name, "Claude" or a model id. */
export type UndoReply =
  | { seq: number; /** One of the caller's `runs` went whole: the numbers of the undos (redos) that did it. */ run?: { first: number; last: number }; note: string; undone: { seq: number; who: string; changes: string[] }[]; refused?: undefined }
  | { seq?: undefined; refused: string; blocking: { seq: number; who: string; changes: string[] }[] };
/**
 * Older protocols the server still accepts (D0013): zhinu/v1 clients get v2's per-connection designs (D0189), which are
 * wire-compatible; v1 and v2 clients get the full project (with its KiCad text) in `state.get` and `txn`, v3 and v4 the lean one (D0204).
 * v4 differs from v3 in method names (D0472), and the server takes the old names from every client; and where v4 says "kb"
 * for the knowledge base (D0467: masks' choice, add-ons' and the parts policy's source, a technology's where, a Settings
 * section or file root in the tab / openFile events), v1–v3 clients get "workspace" as before (renames.ts oldKbWords).
 */
export const PROTOCOLS_ACCEPTED = ["zhinu/v6", "zhinu/v5", "zhinu/v4", "zhinu/v3", "zhinu/v2", "zhinu/v1"];
/** Protocols whose `state.get` and `txn` carry the lean project (D0204). */
export const LEAN_PROTOCOLS = ["zhinu/v6", "zhinu/v5", "zhinu/v4", "zhinu/v3"];
/** Protocols that say "kb" for the knowledge base (D0467, D0472); older ones get "workspace" (renames.ts oldKbWords). */
export const KB_WORD_PROTOCOLS = ["zhinu/v6", "zhinu/v5", "zhinu/v4"];
/** Protocols whose info card has only Fields and Pins (Qixi Q0047); older ones get the old sections (`oldViewEvent`). */
export const BASIC_CARD_PROTOCOLS = ["zhinu/v6", "zhinu/v5"];

/**
 * Which design a connection is on (D0189). Neither: a person's window has none until it opens one; an
 * agent follows the window of its person that was used last.
 */
export interface JoinOptions {
  /** Follow this connection (a window's id from its hello): its design is this connection's, and design.open here switches that window. */
  follow?: string;
  /** Open this cell on this connection only; it follows no window. */
  cell?: string;
  /** @deprecated D0472: the old name of `cell`, still accepted. */
  design?: string;
  /**
   * A dock window's own connection inside a page (Zhinü D0456): never "the window used last" that agents follow (D0190),
   * and its opens don't change the session's recent design. Optional and additive (old servers ignore it).
   */
  scoped?: boolean;
}

/**
 * For an agent that opened or made a cell (batch 55 item 7): whether its person sees it. `window`: one of their windows is
 * on it now, in either app; else it is open for the agent alone, `windows` says how many windows of theirs there are, and
 * `line` whether one of them says what an agent made (`agentMade`): Niulang's own page doesn't.
 */
export interface ShownTo {
  window: boolean;
  windows: number;
  line: boolean;
}

/** What kind of client a connection is (D0078). */
export interface ClientInfo {
  kind?: DeviceKind;
  /** e.g. the MCP client's name ("claude-code"). */
  app?: string;
}

/** @deprecated D0472: the old name of `CellInfo`. */
export type DesignInfo = CellInfo;
export interface CellInfo {
  id: string;
  label: string;
  /**
   * Folders the design lives in (absolute: its KiCad folder, its workspace copy and that copy's item folder), so
   * a page can tell which Niulang items belong with it (batch 16 item 12, D0361). Optional and additive (zhinu/v3).
   */
  folders?: string[];
  /**
   * The project the design is in (D0364): its folder under `projects/` and its title, for the dropdown's This project
   * and All. Workspace designs only (KiCad demos and test designs have none). Optional and additive (zhinu/v3).
   */
  project?: { folder: string; title: string };
  /** An example's copy, where people sign in: who added it, if known (Q0074). Optional and additive. */
  by?: string;
}

/** One line on a cell that came from an example (batch 49 item 4). */
export interface ExampleNewer {
  /** The example. */
  id: string;
  /** For putting the line away: `Prefs.exampleNews[key] = version`. */
  key: string;
  version: number;
  title: string;
  text: string;
  /** The new one is in the knowledge base already: it is opened, not added. */
  have?: true;
}

/** A project of the workspace (D0364): what someone works on together; its items are Zhinü designs and Niulang items, by folder name. */
export interface ProjectInfo {
  folder: string;
  title: string;
  /** The item it is about (its board or top assembly), by folder name. */
  main?: string;
  items: string[];
  /** Its cells' folders from the knowledge base's top, in the order of `items`: a cell may be in folders of one's own (Qixi Q0577; optional and additive). */
  dirs?: string[];
  /** A cell that stands by itself under projects/: `folder` is the cell's own (Q0577; optional and additive). */
  lone?: true;
  /** Its cells' ids, in the order of `items` (Qixi Q0084; optional and additive). */
  cells?: string[];
  /** Where people sign in (Q0074; optional and additive): who made it, if known. */
  by?: string;
  /** There, too: not known to be the asking person's own, so a new cell doesn't go in it unasked. */
  others?: true;
}

/** What one connected client is doing right now (PLAN §5.6). Never saved. */
export interface Presence {
  connection: string;
  actor: Actor;
  /** e.g. "tracing J1 → U5…" */
  status?: string;
  /** What it is looking at; the UI highlights these. */
  focus?: Anchor[];
  updatedAt: string;
}

/**
 * A person's selection on a cell (D0067; each person their own since zhinu/v6, D0524): what they picked last, on the
 * schematic or on the board, in both forms. The client that picks fills in
 * the other side through the board link (packages/board link.ts), since it
 * has the board loaded; every view and agent then sees the same thing.
 */
export interface Selection {
  connection: string;
  by: Actor;
  origin: "schematic" | "board";
  anchors: Anchor[];
  board: BoardKey[];
  at: string;
}

export interface NetInfo {
  name: string;
  nodes: string[];
  power: boolean;
}

/** Built-in chat (D0025): which model the server-side chat agent uses. No secrets here. */
export interface ChatConfig {
  provider: "openai-compatible" | "anthropic" | "claude-code";
  model: string;
  /** OpenAI-compatible server, e.g. http://localhost:11434/v1 (Ollama). */
  baseUrl?: string;
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  /** Claude Code only: "read" = read files + Zhinü tools (default); "edit" = may also edit files in the repo. */
  claudeCodeAccess?: "read" | "edit";
  /** Which model looks at images the person adds (D0144); absent = the chat model itself. */
  images?: ImageModelConfig;
}

/**
 * The model that sees the person's own images (pasted, dropped, attached, camera; D0144). "chat": the
 * chat model itself; "none": plain code only (QR codes, barcodes, EXIF). Any other model writes a
 * description that goes to the chat model with the message, labelled as written by it.
 */
export interface ImageModelConfig {
  via: "chat" | "claude-code" | "anthropic" | "openai-compatible" | "none";
  model?: string;
  /** OpenAI-compatible server for a local vision model (Ollama, llama.cpp, vLLM). */
  baseUrl?: string;
}

/** Where something the person gives (images, audio) goes, D0144/D0145: shown before it leaves the computer. */
export interface DataRoute {
  where: "local" | "cloud" | "off";
  /** e.g. "Claude (claude-opus-5-5) via Claude Code", "the chat model", "OpenAI speech-to-text". */
  label: string;
  /** Host the data goes to, when it leaves this computer. */
  host?: string;
  /** The asking person has agreed to send it to this host (asked the first time, D0144). Always true when local. */
  allowed: boolean;
}

export type SpeechProviderId = "openai" | "groq" | "openai-compatible";

/** How speech becomes text (D0145): Whisper on this computer, a cloud provider with the person's own key, or off. */
export interface VoiceSettings {
  engine: "local" | "cloud" | "off";
  cloud?: { provider: SpeechProviderId; model?: string; baseUrl?: string; language?: string };
}

export interface VoiceStatus {
  /** Voice can be used now (by the engine chosen). */
  available: boolean;
  /** The model that transcribes. */
  model?: string;
  error?: string;
  engine: VoiceSettings["engine"];
  route: DataRoute;
  local: { configured: boolean; available: boolean; model?: string; error?: string };
  cloud?: { provider: SpeechProviderId; model: string; host: string; keySet: boolean; baseUrl?: string; language?: string; lastError?: string };
  /** The cloud providers Zhinü can call (plain HTTPS, the person's own key). */
  providers: { id: SpeechProviderId; label: string; host: string; defaultModel: string; note: string }[];
  /** When voice is off: why, and how to turn it on. */
  hint?: string;
}

export interface ChatStatus {
  config: ChatConfig;
  /** Qixi runs on a server (Q0059): its Claude Code is the server's, not the one of the computer its owner sits at. */
  onServer?: true;
  /** Credentials in the environment ("env"); otherwise only an `ant auth login` profile can work. */
  anthropic: { credentials: "env" | "profile-or-none" };
  /**
   * The Claude Code CLI: installed, and signed in. `chat.status` answers from the last check and never waits for one
   * (Qixi Q0054); `checking` (optional, additive) says a check is running now, so a form may ask again shortly.
   */
  claudeCode: { installed: boolean; loggedIn: boolean; version?: string; checking?: boolean };
  /** The configured OpenAI-compatible server: reachable, and its models. */
  local: { ok: boolean; models: string[]; error?: string };
  /** Who the chat agent acts as, once configured. */
  actor?: Actor;
  /** Where the person's own images go (D0144), for the asking person. */
  images?: DataRoute & { via: ImageModelConfig["via"] };
  /** What `ai.mine` says, for the asking person as this was asked, so an opening page asks once. Optional, additive; not with `computer`, nor for agents. */
  mine?: AiMine;
  /** Services that the asking person's messages or pictures would go to, and that they haven't said OK to yet (Q0420). Optional, additive. */
  asks?: AiAsk[];
}

/**
 * Something shown to the chat with a message (D0074): a picture of the view
 * with the person's ink, what the ink means in words, and the anchors of what
 * it hit. The text and anchors always reach the model; the image only reaches
 * models that can see images.
 */
/** A word heard, with its time in seconds from the start of the recording (D0165). */
export interface SpokenWord {
  word: string;
  start: number;
  end: number;
}

export interface ChatAttachment {
  /** e.g. "Ink on the top sheet" */
  title?: string;
  /** base64 PNG or JPEG (in a request); kept as a file in the design's chat folder, not in the transcript. */
  image?: { mediaType: "image/png" | "image/jpeg"; data: string };
  /** The video whose pictures `image` has (Qixi Q0390, base64). It is kept with the chat for the person; no model gets it. */
  video?: { mediaType: "video/mp4" | "video/webm"; data: string };
  /** What it shows, in words (the ink description). */
  text?: string;
  /** What the ink points at, so the agent can select or answer about exactly that. */
  anchors?: Anchor[];
  /** The ink overlays it came from. */
  overlays?: string[];
  /**
   * The person's own image (D0144): "image" (pasted, dropped, attached, camera); "file" a PDF dropped or attached
   * (batch 32 g11, D0509: a schematic to port; the agent reads it with look_at_original by its id); absent = Zhinü's
   * picture of ink.
   */
  kind?: "image" | "file";
  /** kind "file": the PDF itself (base64), kept by the server by its id until it restarts, never in the transcript. */
  file?: { name: string; mediaType: "application/pdf"; data: string };
  /** Made by the page ("img-3k2f", "pdf-3k2f"), so agents can name it (mark_photo, file_photo, read_schematic_image, look_at_original). */
  id?: string;
  source?: "paste" | "drop" | "file" | "camera";
  /** Codes read from it by plain code (QR, barcodes). */
  codes?: { text: string; symbology?: string }[];
}

/** An attachment as saved with the chat (D0057): the image is a file next to the transcript. */
export interface SavedAttachment {
  title?: string;
  /** Path of the image in the design's chat folder, e.g. "attachments/2026-11-16T10-00-00-0.png". */
  image?: string;
  /** Path of the video whose pictures it has (Q0390), beside it. */
  video?: string;
  text?: string;
  anchors?: Anchor[];
  kind?: "image" | "file";
  id?: string;
  source?: "paste" | "drop" | "file" | "camera";
  codes?: { text: string; symbology?: string }[];
  /** What the image model wrote about it (D0144), and who wrote it. */
  described?: { by: string; text: string };
}

/** One question and its answer in a design's saved chat (D0057). */
export interface ChatExchange {
  /** When it was saved: of an answer, when that was over. */
  at: string;
  /** When the question was asked (optional, additive): older exchanges don't say. */
  askedAt?: string;
  /** The person who asked. */
  by: string;
  /** The model that answered. */
  model: string;
  question: string;
  answer: string;
  /** Tools the agent used, by name. */
  tools: string[];
  /** Step cards the answer made (batch 28 e9, D0493; optional, additive): drawn again under it after a reload. */
  cards?: { cell: string; walkthrough: string }[];
  /**
   * Claude Code's permission cards in this exchange and how each was answered, by whom (Qixi Q0015; optional,
   * additive). Claude Code's own tool calls are in `tools` like Zhinü's.
   */
  permissions?: { tool: string; title: string; answer: PermissionAnswer | "cancelled"; by?: string; at: string }[];
  /** What was shown with the question (D0074). */
  attachments?: SavedAttachment[];
  /** The app it was asked in ("zhinu", "niulang"), from D0315 on: older exchanges don't say. */
  app?: string;
  /**
   * Where the person was when they asked (batch 24 item 6, D0447; optional and additive, older exchanges don't say):
   * the open design's id (Zhinü), the open item's id (Niulang), its name as shown (`place`, what the transcript's
   * "Now on: …" line says), and the window in front (its title, e.g. "schematic", "Items").
   */
  design?: string;
  item?: string;
  place?: string;
  window?: string;
  /** Why the answer isn't whole, as its person reads it (Qixi Q0250; optional, additive): stopped, a limit, the server started again. */
  ended?: string;
  /** What the page called this question (a hash of it, Qixi Q0250; optional, additive): a page that lost its connection asks whether it arrived. */
  asked?: string;
  /** The AI that was called with an @, as it was called ("Gemini"; Qixi Q0450; optional, additive). */
  called?: string;
  /** Which AI that is (optional, additive): after one is removed its name can be another's. */
  calledAi?: AiChoice;
  /** The same message called several AIs, and so many answered before this one (Qixi Q0450; optional, additive): its question isn't a new one. */
  follows?: number;
  /**
   * A note to oneself (Qixi Q0450; optional, additive): no AI got it, and none is told of it later. Its words stand here
   * and not in `question`, which is empty: a Qixi from before it would give a question to the next AI. `answer` says to that one what this is.
   */
  note?: string;
  /** What was kept with a note, not in `attachments`: an older Qixi tells the next AI the words of those. */
  noteAttachments?: SavedAttachment[];
  /** This note went to a program of the person's own (Qixi Q0490; optional, additive). */
  toProgram?: ToProgram;
  /** This note is that program's answer, in its words. */
  fromProgram?: FromProgram;
}
/** What stands where a note's answer would (`ChatExchange.note`). */
export const NOTE_ANSWER = "(A note to yourself, which no AI got. A newer Qixi shows its words.)";

/**
 * Where the person is as they send a chat message (batch 24 item 6, D0447): filled in by a client with a UI, none from
 * one without (Claude desktop over MCP: the model uses get_selection and the window list, or asks). The server knows the
 * window's open design or item itself; this adds what only the page knows. All optional.
 */
export interface ChatFocus {
  /** "zhinu", "niulang". */
  app?: string;
  /** The window in front (the last one used other than the chat), by its title. */
  window?: string;
  /** The open design (Zhinü) or item (Niulang), by id, and its name as shown. */
  design?: string;
  item?: string;
  place?: string;
  /** What is selected, by name (R1, U2.3, a face ref): at most a few. */
  selection?: string[];
  /**
   * What is open (batch 25 L7, D0456): each schematic / layout window as "<view>: <cell> / <page>", the focused one
   * marked "(in front)". The chat belongs to no cell, so the agent reads this to know what the person has up.
   */
  open?: string[];
  /** The finds shown as pills in the front window's cell (c12, D0458), e.g. "C1 pin 1 (probe)". */
  finds?: string[];
}

/** One chat in a folder of chats (D0315): what the ☰ list shows. */
export interface ChatSummary {
  /** Unique within its folder. */
  id: string;
  /** From the first question, or given by the person or the agent. */
  title: string;
  titleBy: "question" | "person" | "agent";
  created: string;
  /** Its last exchange. */
  last: string;
  /** The model that answered last. */
  model: string;
  /** The person who started it. */
  by: string;
  exchanges: number;
  app?: string;
  /** The cells it touched, oldest first (chat index v4, Qixi Q0019): shown small on its row; a chat belongs to no cell. */
  cells?: { id?: string; name: string; folder?: string }[];
}

/**
 * `chat.list` (D0315; Qixi Q0019, chat index v4): one list of the person's chats, newest first, the same in every
 * window and in both apps. A chat belongs to the knowledge base, not to a cell.
 */
export interface ChatList {
  chats: ChatSummary[];
  /** The chat this window is in (none: a new chat, nothing asked yet). */
  current?: { id: string; title?: string; titleBy?: ChatSummary["titleBy"] };
  /** The cell open in this window, for the list's optional "This cell" filter (a filter only, never a home). */
  here?: { id?: string; name: string; folder?: string };
}

/** The chat list's version a client says it reads (Qixi Q0019): an older client (no `chatIndex`) is refused with a reason. */
export const CHAT_LIST_VERSION = 4;

/**
 * One of a person's other chat windows on this server (D0290): a connection of theirs with its own chat agent.
 * Only ever the caller's own person's windows. `window`: a short handle (the start of its connection id).
 */
export interface ChatWindowInfo {
  window: string;
  /** "zhinu", "niulang", or what the client said in hello (`ClientInfo.app`); "window" when it said nothing. */
  app: string;
  /** What is open there, in words ("design "Preamp" (`preamp`)", "assembly ECC83 in enclosure (`ecc83-in-enclosure`)"). */
  open?: string;
  designId?: string;
  /** Its chat agent is answering now. */
  working: boolean;
  /** Exchanges since its chat started (this server run, D0291's window log). */
  exchanges: number;
  /** Its last question (the one being answered, if working), cut to one line. */
  lastQuestion?: string;
  lastAt?: string;
  /** The model its chat agent runs on (D0016), when it has one. */
  model?: string;
}

/** One exchange read from another chat (D0291), with where it came from. */
export interface ChatReadExchange extends ChatExchange {
  /** The window it was asked in (live windows only; saved transcripts don't keep windows). */
  window?: string;
  app?: string;
}

/** What `chat.recent` read (D0291): read-only, with its provenance (D0016). */
export interface ChatRecent {
  /** Where the exchanges came from: a live window, or a saved transcript (path relative to the workspace). */
  source: { window?: string; app?: string; open?: string; designId?: string; kb?: boolean; item?: string; transcript?: string };
  exchanges: ChatReadExchange[];
  /** How many there were in all (before `limit`). */
  total: number;
  /** Who read it and when (the reader's actor id and model, D0016). */
  readBy: { actor: string; model?: string; onBehalfOf?: string; at: string };
}

/** Where one of a shown step's marks is (e9, D0493): which window it needs. */
export interface StepPlace {
  cell: string;
  /** The schematic page it is on (instance path, as a schematic window names it). */
  page?: string;
  /** The board side its pad is on. */
  side?: "top" | "bottom";
  /** What it is, for the window's bar: "red probe", "black probe", "arrow", "circle", "highlight". */
  what: string;
}

/**
 * The marker a step card's tool result ends with (e9, e12; D0493, D0494): the chat draws the card from the tool's
 * result, never from the answer's text. `[step card <cell>#<walkthrough id>]`.
 */
export const STEP_CARD_RE = /\[step card (.+)#([^\]#\s]+)\]/;
export const stepCardTag = (cell: string, walkthrough: string): string => `[step card ${cell}#${walkthrough}]`;

/**
 * A file an agent saved for the person (Qixi Q0103): the chat shows it with a Download button, from the tool's result,
 * never from the answer's text. A path from the knowledge base's root.
 */
export const FILE_FOR_YOU_RE = /\[file for the person (.+)\]$/m;
export const fileForYouTag = (path: string): string => `[file for the person ${path}]`;

/** A step shown (e9, D0493). */
export interface StepShown {
  /** The cell the walkthrough is kept in. */
  cell: string;
  walkthrough: string;
  /** 1 = the first. */
  step: number;
  of: number;
  places: StepPlace[];
  /** Cells with marks that aren't open in the session yet (nothing drawn there until a window opens them). */
  closed: string[];
  /** Overlays drawn. */
  shown: number;
}

/** One step of a chat answer, streamed to the client that asked. */

export type ChatEvent =
  | { type: "text"; text: string }
  | { type: "tool_call"; id: string; name: string; args: unknown }
  | { type: "tool_result"; id: string; text: string; isError: boolean }
  /** `actions` (e12, D0494; optional, additive): buttons under the line, e.g. Make steps, each asking the agent `ask`. */
  /** `short` (Qixi Q0250; additive): why the answer isn't whole, from what runs the model: too many steps, too long, declined. The server says it at the end, as an error. */
  | { type: "info"; text: string; actions?: { label: string; ask: string }[]; short?: true }
  /** `goOn` (Qixi Q0210, additive): this AI's day is over; the same chat goes on with this model of the person's own key, at one tap. */
  | { type: "error"; text: string; goOn?: { model: string; name: string } }
  /** Claude Code asks (Qixi Q0015; additive): a card with the answers; to every window of the person in this chat. */
  | { type: "permission"; request: PermissionRequest }
  /** A card was answered (or Claude Code took the question back: "cancelled"); every window drops its buttons. */
  | { type: "permission_done"; id: string; answer: PermissionAnswer | "cancelled"; by?: string }
  /** Claude Code's mode for this window's chat was set from somewhere else, the session map (Qixi Q0087; additive): the chat reads `chat.agent` again. */
  | { type: "mode"; mode: ClaudeCodeMode }
  /**
   * An answer that this page didn't see from its start (Qixi Q0250; additive), to a page that asked (`chat.now`): the question and all that was
   * said and done so far. `id`: the same answer sent again takes the place of the one before. `running`: more events follow. `instead`: it is the saved chat's last exchange, shown with its steps. `ended`: why it isn't whole.
   */
  | { type: "resume"; id: string; question: string; at?: string; /** When it was over, of one that is. */ over?: string; /** As in `ChatExchange`. */ called?: string; calledAi?: AiChoice; follows?: number; attachments?: ChatAttachment[]; saved?: SavedAttachment[]; events: ChatEvent[]; running: boolean; instead?: true; ended?: string }
  /** What became of a message to a program of the person's own (Qixi Q0490; additive), to the pages that show its chat. `back`: it was taken back. */
  /** The message went to these programs of the person's own as well (Qixi Q0510). */
  | { type: "called"; to: ToProgram[] }
  | { type: "program"; call: string; state: OwnCallState | "back"; answer?: { name: string; text: string } }
  /** Who wrote the text just said (Qixi Q0360; additive): the words that `ChatExchange.model` keeps. */
  | { type: "by"; model: string }
  | { type: "done" };

/**
 * Sections of the info card that can be opened (by the person or an agent, D0032). Since zhinu/v5 (Qixi Q0047) only
 * the basics: what's known about a part or net (its facts, groups, chains, history) is its Knowledge wiki page.
 */
export const INFO_SECTIONS = ["fields", "pins"] as const;
export type InfoSection = (typeof INFO_SECTIONS)[number];
/** The sections zhinu/v4 and older had for what's known (facts, groups, history); now the Knowledge wiki (Qixi Q0047). */
export const OLD_INFO_SECTIONS = ["knowledge", "groups", "history"] as const;

/**
 * The migration of `view.show`'s sections to zhinu/v5 (hard rule 4, Qixi Q0047): the card's own sections are kept,
 * an old knowledge / groups / history section asks for the wiki page instead, anything else is dropped. Any client
 * may send it (an old MCP bridge, a v4 agent), so the server runs every `view.show` through it.
 */
export function viewShowSections(sections: readonly unknown[] | undefined, wiki?: unknown): { sections: InfoSection[]; wiki: boolean } {
  const list = Array.isArray(sections) ? sections : [];
  const kept = INFO_SECTIONS.filter((s) => list.includes(s));
  const old = list.some((s) => (OLD_INFO_SECTIONS as readonly unknown[]).includes(s));
  return { sections: kept, wiki: wiki === true || old };
}

/** A `view` event as a zhinu/v4 or older window takes it: the wiki asked for as its old Knowledge section (Qixi Q0047). */
export function oldViewEvent(data: { anchor: Anchor; sections: readonly string[]; by: Actor; board?: BoardView; wiki?: boolean }): Record<string, unknown> {
  const { wiki, ...rest } = data;
  // Total (fixK9): sections that aren't a list are none; "knowledge" is added once.
  const sections = Array.isArray(rest.sections) ? rest.sections : [];
  return { ...rest, sections: wiki && !sections.includes("knowledge") ? [...sections, "knowledge"] : sections };
}

/** A host add-on's agent tool as the session lists it (D0225): its input as JSON Schema. */
export interface HostToolInfo {
  name: string;
  description: string;
  /** The add-on it belongs to (the host add-on's manifest id). */
  module: string;
  inputSchema: Record<string, unknown>;
}

/** A file in a listing; `addon`: the add-on whose data it is (D0127), so the explorer can say when that add-on is off. */
export interface ListedFile {
  path: string;
  size: number;
  addon?: { id: string; name: string; on: boolean };
  /** A design cell's whiteboard in the knowledge base's chat/whiteboards/ (D0468): its id and the cell (folder name). Additive. */
  whiteboard?: { id: string; item: string };
  /** A `.csv` / `.raw` the Plot window can plot (D0497; additive): judged once per file, by size and modified time. */
  plot?: true;
  /** Modified time (ms since 1970), on files marked `plot` only, so the Plot window lists the newest first (D0497; additive). */
  mtime?: number;
}

export interface FolderListing {
  workspace?: string;
  /** The design's own folder in the workspace (`exists` false until Zhinü saves a copy). */
  design?: { dir: string; exists: boolean; files: ListedFile[]; /** The open cell's folder relative to the knowledge base ("projects/p/x"), when it is in one (D0497; additive). */ cell?: string };
  /**
   * The original KiCad files, read-only (KiCad designs only). `linked`: Zhinü
   * may read them again (re-import); `missing`: the original is gone (D0058).
   */
  source?: { dir: string; files: { path: string; size: number }[]; linked: boolean; missing?: boolean };
  /** The whole knowledge base (the workspace, D0108), when the workspace is one; its index and metrics left out. */
  kb?: { dir: string; files: ListedFile[] };
  /**
   * The open design's project in the knowledge base (D0156, D0366; "product" is its old name, D0367): its folder
   * relative to the workspace (`projects/<project>`, or the item folder `products/<name>` before D0364; its files
   * are the kb files under it), its title, and the units whose record is about one of its items (their files are
   * under `units/<serial>/`).
   */
  product?: { dir: string; name: string; units: { serial: string; title?: string }[] };
}

/** The explorer's roots as stored (D0139); `canShare`: the workspace is a knowledge base the shared list can be written to. */
export interface ExplorerRootsState {
  shared: ExplorerRoots | null;
  person: ExplorerRoots | null;
  canShare: boolean;
}

/** One node in a knowledge base answer: open it with files.read root "kb". */
export interface KbItem {
  id: string;
  title: string;
  kind: string;
  path: string;
}

/** What the knowledge base knows about a part, a net or any node (D0108, D0109). */
export interface KbAbout {
  /** What was looked up, e.g. "R1" or "net VIN". */
  title: string;
  /** Nodes about it, by kind (facts, captures, unit records, …). */
  groups: { kind: string; items: KbItem[] }[];
  /** Links and mentions pointing at it from elsewhere. */
  pointsHere: { rel: string; via: string; text?: string; from: KbItem }[];
}

export interface Methods extends SimMethods, CodeMethods, ArduinoMethods, TextEditMethods, PythonMethods, DatasheetMethods, Models3dMethods, LayoutEditMethods, TrashMethods, ProjectCopyMethods, RouteMethods, PourMethods, TouchupMethods, LayoutMeasureMethods, ParasiticsMethods, LibraryMethods, MasksMethods, BindMethods, SystemMethods, UnitsMethods, LabMethods, LabSharedMethods, RoomsMethods, OwnCallsMethods, SafetyMethods, TasksMethods, FaultsMethods, AnswersMethods, DiagnosisMethods, KbInkMethods, KbWhiteboardMethods, KbKeepMethods, PlotBigMethods, PlotRunMethods, OpenDialogMethods, WikiMethods, AccessMethods, BackupMethods, AiMethods, AiProgramMethods, ServerMethods, PeopleMethods {
  /** `role`: the role this connection acts in (D0069), from the server's local config; ask for a lower one with `actor.role`. */
  /** `client`: what kind of client this is (D0078), for the session map; otherwise the server guesses from the connection. */
  /**
   * `designId`: the design this connection is on now (its own, or the window's it follows, D0189).
   * `follows`: the window it follows. `recentDesignId`: the design opened last in the session, for a new
   * window that names none (it opens it with design.open).
   */
  hello: { params: { protocol: string; actor: Actor; client?: ClientInfo } & JoinOptions; result: { connection: string; designId?: string; follows?: string; recentDesignId?: string; defaultHuman?: string; role?: Role; /** Who the server says this connection is (Qixi Q0058): its person, whatever `actor` said, and what they may do. */ access?: AccessMe } };
  "cells.list": { params: Record<string, never>; result: DesignInfo[] };
  /** The open design's Items (D0298): Schematic · Board / Layout / Package layout · Parts · … · Outputs, then other designs. Words for agents with `text`. */
  "cell.items": { params: { text?: boolean; all?: boolean }; result: DesignItems & { text?: string } };
  /**
   * A cell's pages, by id, without opening it on this connection (Zhinü D0456: the windows' title search finds pages of
   * the person's other Workspace cells). Read-only; optional method (additive).
   */
  "cell.pages": { params: { id: string }; result: { designId: string; pages: PageEntry[] } };
  /**
   * A closed cell's Workspace tree (batch 30 e4, D0500): the same rows as `cell.items` (no Faults: those read the open
   * cell's add-on), from its saved copy and folder, without opening it on this connection or any other. Read-only;
   * optional method (additive).
   */
  "cell.outline": { params: { id: string }; result: DesignItems };
  /**
   * A cell's views by its folder (batch 34 w1, Qixi Q0029): `dir` relative to the knowledge base (a library cell,
   * `libraries/<library>/<cell>`, which the Workspace lists without opening it), its view folder names that hold
   * something. Reads names only; nothing is written (adding a library cell to the Workspace writes nothing in the
   * library). Optional method (additive).
   */
  "cell.views": { params: { dir: string }; result: { views: string[] } };
  /**
   * Every cell of the knowledge base, whatever views it has and whichever app opens it (Qixi Q0084): what the one
   * Workspace list may name. `cells.list` has only the ones with a schematic, and the KiCad files not kept yet.
   * Optional method (additive).
   */
  "kb.cells": { params: Record<string, never>; result: { cells: KbCellInfo[] } };
  /** The cell a name means (Qixi Q0084): its id, its folder, or a name from before (`my/<folder>`, `demo/<name>`, `lib:<library>/<cell>`). No `cell`: no such one. Optional method (additive). */
  "cell.find": { params: { ref: string }; result: { cell?: KbCellInfo; /** Only by its folder's name (an old link): for opening it, nothing else. */ guess?: true } };
  /**
   * A cell's symbol view (batch 32 g3, D0507): `<cell>/views/symbol/symbol.json` (`id`, default the open cell), the
   * pins its schematic exposes (what Make a symbol… starts from and the symbol window compares against) and the parts
   * in the open cell that are this cell (their Design field names it). Read-only; optional method (additive).
   */
  "cell.symbol": { params: { id?: string }; result: { id: string; label: string; symbol?: LibSymbol; error?: string; pins: CellPin[]; file?: string; usedIn: { uuid: string; reference: string; current?: boolean }[] } };
  /**
   * Update the open cell's parts that are this cell (Design field) to its symbol view (batch 33 c6; as
   * libraries.updateParts for a library cell): pins kept by number, their wires follow; one undo step; an agent's is a
   * proposal. `parts` narrows it (uuids or designators); parts already current are left out; `check` only says what
   * would change. Additive.
   */
  "cell.updateParts": { params: { id?: string; parts?: string[]; check?: boolean; why?: string }; result: { updated: { uuid: string; reference: string; removed: string[]; added: string[] }[]; applied: boolean; seq?: number } };
  /** Save the cell's symbol view (D0507), checked first (pins, numbers, KiCad's reader); `check` only checks. Additive. */
  "cell.saveSymbol": { params: { id?: string; symbol: LibSymbol; check?: boolean; why?: string }; result: { saved: boolean; symbol: LibSymbol; checks: (SymbolEditCheck | { id: "kicad"; level: "error" | "warning"; ok: boolean; message: string })[] } };
  /** Remove the cell's symbol view into the trash (D0507, D0327: Restore brings it back). Additive. */
  "cell.removeSymbol": { params: { id?: string; why?: string }; result: { trash?: string } };
  /** "Is there a newer Qixi?" (batch 43 a3): asks GitHub for the list of releases. People only, on their click. Additive. */
  "about.newer": { params: Record<string, never>; result: NewerRelease };
  /**
   * "Report a problem" (batch 43 a4): the version, the system and the page's last error (`text`, `during` a method) with
   * paths, links and names taken out, for the page to show. Sends and stores nothing. People only. Additive.
   */
  "about.report": { params: { error?: { text: string; during?: string } }; result: ProblemReport };
  /** Modules (D0127): the core, the add-ons and which are on in this workspace, plus agents' requests waiting for a person. */
  "features.list": { params: Record<string, never>; result: FeaturesState };
  /**
   * Turn an add-on on (with what it depends on) or off (refused while another that is on needs it). Off never deletes
   * its data. A person's call applies at once; an agent's waits for its person to allow it (features.decide).
   */
  "features.set": { params: { id: string; on: boolean; why?: string }; result: FeaturesState & { changed: string[]; message: string } };
  /** A person allows or refuses an agent's request (people only). */
  "features.decide": { params: { id: string; allow: boolean }; result: FeaturesState };
  /** Start a new, empty design in the workspace and open it (D0039). */
  /** `project` (D0364): the project folder it goes in; without it the design is a project of its own. Additive (zhinu/v3). */
  /** `open: false` (batch 30 e6, D0500): made and saved, not opened on this connection (Add a cell… in the Workspace only adds). Additive. */
  /** `library` (Zhinü D0514): made inside that knowledge base library (`libraries/<library>/<folder>`) instead of a project, e.g. a part's bench beside it (Qixi Q0023). Additive. */
  /** Refused when a cell of the same project has the name (Qixi Q0101): the error's `there` says which and whose. One elsewhere: made, and `also` names it. */
  "cell.create": { params: { name: string; project?: string; library?: string; open?: boolean }; result: { designId: string; also?: CellThere; shown?: ShownTo } };
  /** A cell of the library (a part's example circuit, Qixi Q0596) as a new cell in a project: its schematic and its simulation files. */
  "cell.copy": { params: { cell: string; project?: string }; result: { designId: string } };
  /** The cells a name means for something new in this project or library (Qixi Q0101), so a form can ask before it goes on: `there` has the name in the same place, `also` elsewhere. Additive. */
  "cell.named": { params: { name: string; project?: string; library?: string; /** What is to be made, when it is only a part or only an assembly. */ as?: "part" | "assembly" }; result: { there?: CellThere; also?: CellThere } };
  /** The examples that come with Qixi (Q0062); `cell`: already in the knowledge base, as this cell. Additive. */
  "examples.list": { params: { /** Also those only Niulang opens (Niulang 0258: an assembly that moves); "zhinu": where Niulang is on, since they open there. */ app?: "niulang" | "zhinu" }; result: { examples: { id: string; title: string; text: string; /** An assembly, not a schematic with a program. */ kind?: "assembly"; /** The test design it is made from (listed only in a source checkout). */ from: string; cell?: string; /** For Niulang: the ids of every cell that came from it, so a page asks `examples.newer` of those alone. Additive. */ cells?: string[] }[] } };
  /** The example the open cell came from, if it did: which guide goes with it (core guides.ts), and `shipped`, the `sourceHash` of the program it came with. Additive. */
  "examples.of": { params: Record<string, never>; result: { example?: string; shipped?: string } };
  /** What to say on a cell that came from an example Qixi has a newer one of (batch 49 item 4): the open cell, or `cell`, a cell's id. Nothing once the person has put it away (Prefs.exampleNews). Additive. */
  "examples.newer": { params: { cell?: string }; result: { newer?: ExampleNewer } };
  /** From a breadboard to a board in a case (D0540, core make-real.ts): what is done and what is next for the open cell, read from its files now; `text`: in words. Changes nothing. Additive. */
  "real.get": { params: Record<string, never>; result: { steps: RealStep[]; text: string } };
  /** Add an example whole to the knowledge base (schematic, program, wiring); one already there is given back as it is. Opens nothing. Additive. */
  "examples.add": { params: { id: string; /** When the one there is older than Qixi's, add today's beside it, under a name of its own; the old one stays as it is. */ another?: boolean }; result: { designId: string; /** False: it was there already. */ made: boolean; /** An assembly example: Niulang's cell id (it has no schematic, so `designId` is empty). */ item?: string } };
  /** The workspace's projects (D0364), by title, each with its items' folder names. Additive (zhinu/v3). */
  "projects.list": { params: Record<string, never>; result: ProjectInfo[] };
  /** Write the open design as a KiCad project (for PCB layout) and check it with kicad-cli if installed. */
  /**
   * A netlist from another tool (Altium, OrCAD, Allegro, PADS, CADSTAR,
   * Virtuoso) as a new design, drawn as boxes with labelled pins (D0054).
   * `text` is the file's content, or `path` a file on this computer.
   *
   * This and the imports below (Qixi Q0101, additive): files imported before open the cell that is there, which `there`
   * names, unless `another` asks for one of its own. A cell that only has the name is a refusal, as `cell.create`'s.
   */
  "cell.importNetlist": { params: { name?: string; text?: string; path?: string; another?: boolean; /** A person typed the name: a file that is here already is said (`error.there`, why "file") and not opened. */ named?: boolean }; result: { designId: string; there?: CellThere; also?: CellThere; shown?: ShownTo; format: string; parts: number; nets: number; warnings: string[] } };
  /**
   * A design read in the page from another tool's files (e.g. Altium .SchDoc,
   * D0059), saved as a new design and opened; marked imported from `ref`.
   */
  "cell.importProject": { params: { /** Empty: Qixi names it, with a number when that is taken. */ name: string; project: Project; ref: string; /** `filesHash` of the files it was read from. */ hash?: string; another?: boolean; /** As `cell.importNetlist`'s. */ named?: boolean }; result: { designId: string; there?: CellThere; also?: CellThere; shown?: ShownTo } };
  /** Altium .SchDoc files on this computer as a new design (D0059). */
  "cell.importAltium": { params: { paths: string[]; name?: string; another?: boolean }; result: { designId: string; there?: CellThere; also?: CellThere; shown?: ShownTo; warnings: string[]; parts: number } };
  /** A PADS Logic ASCII schematic export (.txt) on this computer as a new design (D0062). */
  "cell.importPads": { params: { path: string; name?: string; another?: boolean }; result: { designId: string; there?: CellThere; also?: CellThere; shown?: ShownTo; warnings: string[]; parts: number } };
  /** An OrCAD Capture .DSN (Capture 16 and later) on this computer as a new design; experimental (D0061). */
  "cell.importOrcad": { params: { path: string; name?: string; another?: boolean }; result: { designId: string; there?: CellThere; also?: CellThere; shown?: ShownTo; warnings: string[]; parts: number } };
  /** The open design as a netlist for another tool, written to exports/<format>/ (D0054). */
  "cell.exportNetlist": { params: { format: "orcadpcb2" | "pads" | "cadstar" | "cdl" | "protel" | "allegro" | "edif"; /** A row of the cell's table (Q0007): its unfitted parts are left out. */ row?: string }; result: { file: string; text: string } };
  /**
   * A cell's configs (Qixi Q0007, Q0021): options, SKUs and variants, its config view `<cell>/views/config/config.jsonl`
   * (`table.jsonl` before kbSchemaVersion 10). `cell`: a cell id, folder name or path; none: the open cell. `table`
   * null when it has none.
   */
  "cell.table": { params: { cell?: string }; result: CellTableInfo };
  /**
   * Add or replace one config (by its `row`), and the options when given; checked first (an error refuses the write).
   * Written to the cell's config view (Q0021). `default`: make it the default config. `note`: why this config exists,
   * a node of the config view's knowledge.
   */
  "cell.setRow": { params: { cell?: string; row: CellRow; options?: CellOption[]; default?: boolean; note?: string; /** Designators whose numbers in this config the caller has checked: they are right for the part as it is now. Kept with who said so; an agent's check is said in the lists. */ confirm?: string[] }; result: CellTableInfo & { /** What to check before ordering by this config, in words. */ checks?: string[] } };
  "cell.removeRow": { params: { cell?: string; row: string }; result: CellTableInfo };
  /**
   * BOM & configs (Qixi Q0022): the model each part of the open cell uses in a config (the window's Uses column), by
   * the config's Simulation models rule and its parts' own choices, with the model entries there are (Q0020). No config:
   * the default. Additive (zhinu/v3).
   */
  "cell.configUses": { params: { config?: string }; result: { config?: string; uses: ConfigUse[]; warnings: string[] } };
  /**
   * The whole BOM of a cell (Qixi Q0115): everything it is made of, through all levels, in every variant. A graph: each
   * cell once per config (whole-bom.ts unfolds it, buy-list.ts adds it up). `cell`: an id; none: the open one.
   */
  "bom.whole": { params: { cell?: string }; result: WholeBom };
  /** The cell's buying file (Q0115): how many, I have, ordered, boards, makers. `kept` false: the cell has no folder to keep one in. */
  "bom.plan": { params: { cell?: string }; result: { cell: string; kept: boolean; plan: BuyPlan } };
  /** Change it: only what is named changes; null takes an entry away. */
  "bom.setPlan": { params: { cell?: string; change: BuyPlanChange }; result: { cell: string; kept: boolean; plan: BuyPlan } };
  /**
   * What no view of a cell holds (Q0115, bom-lines.ts): lines added to its BOM by hand, whether it is bought or made, and
   * that nothing need be bought to power it. Part of the design: in the cell's config view, with a history. `undo` is the
   * change that takes this one back; `ids`: the lines set, in order.
   */
  "bom.setLines": { params: { cell?: string; change: BomLinesChange }; result: { cell: string; undo: BomLinesChange; ids: string[] } };
  /** Move a cell into another project (Q0007): its id stays, links by id keep working, path mentions are rewritten. */
  /**
   * `library` (Zhinü D0514, additive): into that knowledge base library instead of a project, `project` then ignored;
   * `folder` renames it on the way. Qixi Q0045: a testbench goes only into `libraries/testbenches/` (library
   * "testbenches"; a bench there also moves out into a project), `testbenchFor` (a library part's id) becoming its
   * first `tests:` entry; a library of parts takes no testbench.
   */
  "cell.move": { params: { cell: string; project?: string; library?: string; folder?: string; testbenchFor?: string; dryRun?: boolean }; result: { id: string; from: string; to: string; rewritten: string[]; notes: string[] } };
  /** Link a KiCad copy to its original (re-import allowed) or cut it loose (D0058). */
  "cell.setLinked": { params: { linked: boolean }; result: { linked: boolean } };
  /** Bring edits made in KiCad into the open design (D0052). */
  "cell.reimport": { params: Record<string, never>; result: { from: string; seq: number; summary: string[]; keptFromZhinu: number; /** What happened to parts' order numbers (D0557). */ notes?: string[] } };
  /** `force`: a person exports although the release rules stop exports while there are blockers (D0087); agents can't. */
  "cell.export": { params: { force?: boolean; /** A row of the cell's table (Q0007): its unfitted parts DNP, its changed values written; to `exports/kicad-<row>/`. */ row?: string; /** Symbols with a schematic behind them (D0166): KiCad sheet boxes (default) or flattened onto their parent sheet. */ symbolViews?: "sheet" | "flatten"; /** Notes to write as sheet text (Qixi Q0026): ids; default the KiCad pick remembered in the cell (`note.pick`), else none. */ notes?: string[] }; result: { dir: string; files: string[]; /** The notes written (Q0026): "2 notes: “…”, “…”" or "no notes". */ notes?: string; /** With a config: what to check before ordering by the files, in words. */ checks?: string[]; check?: { ok: boolean; nets: number; /** Parts whose footprint KiCad reads the same (D0176). */ footprints?: number; message: string }; /** Symbols KiCad can't take as drawn, and what the export made of each (D0166). */ changed?: { reference: string; sheet: string; libId: string; file: string; how: "sheet" | "flatten"; message: string }[]; /** Multi-page cells, and how their pages became KiCad sub-sheets (D0461): one message per cell. */ pages?: string[]; /** Library parts' own footprints (D0556) that are nowhere here, so KiCad won't find them. */ footprintsMissing?: string[]; /** The starter board from a board sketch (D0076), when the design has one. */ board?: { file: string; written: boolean; message: string; warnings: string[] }; /** Layout rules from knowledge written into the project (D0093). */ rules?: { netclasses: number; dru: number; message: string } } };
  /** The open design's folders on disk, for the explorer (D0040): its workspace folder and, for KiCad designs, the original folder. */
  "files.list": { params: Record<string, never>; result: FolderListing };
  /** Read a text file from one of those folders. */
  /** `root` "kb": the knowledge base (D0467; "workspace", its name before, is still accepted). */
  "files.read": { params: { root: "design" | "source" | "kb" | "workspace"; path: string }; result: { text: string } };
  /**
   * The knowledge base (the workspace, D0108): everything about a part (symbol
   * uuid) or net (name) of the open design, or any node or subject by `ref`.
   */
  "kb.about": { params: { part?: string; net?: string; ref?: string }; result: KbAbout };
  /** Other nodes and designs that link to or mention a file of the knowledge base (`path` relative to the workspace), for the file viewer's "points here" (D0120). */
  "kb.pointsHere": { params: { path: string }; result: { pointsHere: KbAbout["pointsHere"] } };
  /** Where a node of the knowledge base is, by id (or path or alias): a D0108 link's id when its path is stale, for links in Markdown files (D0157). */
  "kb.resolve": { params: { ref: string }; result: { path?: string } };
  /**
   * Record a knowledge node of another kind (e19, Qixi Q0012): an `observation` (what was seen on a unit: method,
   * instrument and its calibration then, conditions, value), a `doubt` (about nodes, or an instrument over a time
   * window: those then show as doubtful), an `attempt` (what was tried, where `tried/<slug>`, evidence, outcome, why;
   * always on main), or any word. `about`: subjects (`part:<id>`, `net:<id>.<pin>`, `instrument:A-0412`, …) or node
   * ids. Where it goes, by the lowest-level rule: `schematic` (the open cell's schematic view: about its parts, pins,
   * nets; saved with the cell), `cell`, `unit` (with `unit`: `production/units/<serial>/knowledge/`), `project`, `kb`.
   */
  "knowledge.record": {
    params: { kind: string; about: { subject?: string; ref?: string; alias?: string }[]; text: string; title?: string; fields?: Record<string, unknown>; links?: { rel: string; to: string }[]; level?: "schematic" | "cell" | "unit" | "project" | "kb"; unit?: string };
    result: { id: string; path: string; message: string };
  };
  /**
   * Verify with another model (Qixi Q0040): the configured chat provider's model (or `model`, on the same provider),
   * which must not be the author's, gives its own verdict on items of the open cell's knowledge: `targets` (ids or
   * prefixes), or every item of a `kind` (a layer), or all. Recorded as the model's verdicts (how "re-derived"); a
   * person's verdict still settles each item. Needs a model (a power feature); without one, people verify.
   */
  "knowledge.verifyWithModel": {
    params: { targets?: string[]; kind?: string; model?: string };
    result: { model: string; provider: string; verdicts: { id: string; title: string; verdict: "verified" | "disputed"; note: string }[]; skipped: { id: string; why: string }[]; failed: { id: string; why: string }[]; message: string };
  };
  /** The knowledge base's health report (links, mentions, ownership, contradictions; D0111), as text. */
  "kb.check": { params: { all?: boolean }; result: { text: string } };
  /**
   * Conflict records a git merge left in the knowledge base's `.jsonl` files (Qixi Q0011): in one cell's folder
   * (`cell`: its id) or everywhere. Each field: Before = ours (what the file holds), After = theirs.
   */
  "kb.conflicts": { params: { cell?: string }; result: { conflicts: KbConflictInfo[] } };
  /** Decide one: `take` "before" keeps the file as it is, "after" takes the other side. The record goes either way. */
  "kb.conflicts.resolve": { params: { file: string; id: string; take: "before" | "after" }; result: { file: string } };
  /**
   * Problems in the knowledge base that involve these nodes (e.g. facts just
   * added): contradictions, stale quotes, outside their home (D0111). Saves
   * first. Recorded in the knowledge base's write metrics when the caller is
   * an agent, so the warn-vs-block decision sees agents' design work too.
   */
  "kb.problemsFor": { params: { ids: string[] }; result: { text: string; codes: string[] } };
  /**
   * The explorer's root folders (D0139): the workspace's shared list (`_kb/explorer.json`, null when it has none or
   * the workspace isn't a knowledge base) and this person's own override (null: they use the shared one).
   */
  "explorer.roots.get": { params: Record<string, never>; result: ExplorerRootsState };
  /** Set this person's own roots (null: back to the workspace's). */
  "explorer.roots.set": { params: { roots: ExplorerRoots | null }; result: ExplorerRootsState };
  /** Set the workspace's shared roots, for everyone (null: back to the default). Changes a shared setting ("admin"). */
  "explorer.roots.setShared": { params: { roots: ExplorerRoots | null }; result: ExplorerRootsState };
  /** A folder the person opened in the explorer, read-only (like VS Code's Open Folder): its files, at most a few thousand. */
  "folder.list": { params: { dir: string }; result: { dir: string; files: { path: string; size: number }[]; truncated: boolean } };
  /** A text file inside an opened folder (`dir` + `path`), read-only. */
  "folder.read": { params: { dir: string; path: string }; result: { text: string } };
  /** A file's bytes inside an opened folder, base64 (boards, STEP). */
  "folder.readBytes": { params: { dir: string; path: string }; result: { base64: string } };
  /** Subfolders of `dir` (default: home), for choosing a folder to open. */
  "folder.browse": { params: { dir?: string }; result: { dir: string; parent?: string; dirs: string[] } };
  /** Show a folder (or a file in it) in the person's file manager. */
  "files.reveal": { params: { root: "design" | "source" | "kb" | "workspace"; path?: string }; result: { opened: string } };
  /**
   * A fab folder of the open design ("exports/jlc", "exports/fab") read back for its fab view (batch 14 item 26, D0338):
   * the Gerbers and drill files (zip members too) as a board, the files by kind, the drill sizes, the README. Reads only.
   */
  "files.fabView": { params: { path: string }; result: FabView };
  /** A written KiCad project of the open design ("exports/kicad"): opened in KiCad on this machine when it's installed, else its folder (D0338). */
  "files.openInKicad": { params: { path: string }; result: { opened: string; with: "kicad" | "folder" } };
  /** Open a design for everyone in the session. */
  /** Open a design on this connection (D0189); on one that follows a window, in that window (it and its followers switch). */
  "cell.open": { params: { id: string }; result: { designId: string; /** `id` was an old link, found by its folder's name only. */ guess?: true; /** As the event `saveProblem`: what to know about saving it. */ saveProblem?: string; shown?: ShownTo } };
  /** zhinu/v3: `project` is lean (no `SheetDoc.kicad`, D0204); `lean` says so. */
  /**
   * `shareLibSymbols`: the sheets' library symbols come once, in `libSymbols` (batch-6 B), and the project's sheets
   * have only those that differ from it: `unshareLibSymbols(project, libSymbols)` makes it whole. Patches in `txn`
   * are for the whole project, as always.
   */
  "state.get": { params: { shareLibSymbols?: boolean; /** An error with the reason, instead of null, where Qixi has one why this connection has no cell (Qixi Q0250). */ why?: boolean }; result: { designId: string; /** As the event `saveProblem`. */ saveProblem?: string; project: Project; seq: number; /** This opening of the cell: change numbers start again when it was closed and is opened anew. */ opening?: string; lean?: boolean; libSymbols?: SharedLibSymbols } | null };
  /** KiCad source text of a sheet file, for the under-the-hood explorer. */
  "source.get": { params: { file: string }; result: { text: string } };
  /** `notes`: what else changed with it, in words (a part's order number followed its value, D0557; additive). */
  dispatch: { params: { commands: CommandCall | CommandCall[]; why?: string }; result: Pick<DispatchResult, "created"> & { seq: number; notes?: string[] } };
  /**
   * Undo / redo the caller's own newest change (D0362). `note`: what it undid ("Undid: moved R3 (you)").
   * `refused`: a later change by someone else sits on it, in words, with `blocking`; call again with
   * `anyway` to take those too, in one step. Additive in zhinu/v3 (`seq` as before; null: nothing to undo).
   * `runs`: own changes that belong together, by their numbers; when the newest is in one, it goes whole or not at all (Qixi Q0210, additive).
   * `opening`: as `state.get` said it when the numbers were taken; numbers of another opening count for nothing.
   */
  undo: { params: { anyway?: boolean; runs?: { opening: string; first: number; last: number }[] }; result: UndoReply | null };
  redo: { params: { anyway?: boolean; runs?: { opening: string; first: number; last: number }[] }; result: UndoReply | null };
  /** Whether the caller has a change of their own to undo or redo in the open cell, so a button can be greyed (D0555, additive). */
  "query.undoable": { params: Record<string, never>; result: { undo: boolean; redo: boolean } };
  "query.netlist": { params: Record<string, never>; result: { nets: NetInfo[]; itemNets: [string, string][] } };
  "query.resolve": { params: { target: string }; result: { anchors: Anchor[]; description: string } };
  "query.trace": { params: { from: string; to: string; options?: TraceOptions }; result: TraceResult | null };
  "query.history": { params: Record<string, never>; result: HistoryBatch[] };
  /**
   * The session map (D0078): who is connected, inputs, processing, models and
   * outputs as a typed graph, with each person's path and what leaves this
   * computer. `watch: true`: also send this connection "sessionMap" and
   * "sessionActivity" events from now on; `watch: false` stops them. Read-only; never contains secrets.
   */
  "session.map": { params: { watch?: boolean }; result: SessionMap };
  /** Heavy jobs in worker processes (D0251): running ones first, then the last few that ended; long-lived workers (engines). */
  "jobs.list": { params: Record<string, never>; result: { jobs: JobInfo[]; workers: WorkerInfo[] } };
  /** Stop a running job (a simulation, an engine call); its caller gets an error. `cancelled: false` when it had already ended. */
  "jobs.cancel": { params: { id: string }; result: { cancelled: boolean; job: JobInfo } };
  "presence.set": { params: { status?: string; focus?: Anchor[] }; result: null };
  /** This person's selection, for their own windows and agents, and shown to the others here (D0067, D0524); empty lists clear it. */
  "selection.set": { params: { origin: "schematic" | "board"; anchors: Anchor[]; board: BoardKey[] }; result: null };
  "selection.get": { params: Record<string, never>; result: Selection | null };
  /** A traveler barcode was scanned (D0070): look the unit up and make it this person's current unit. */
  "unit.scan": { params: { raw: string; symbology?: Symbology; via?: "wedge" | "camera" | "typed" }; result: UnitContext };
  /** This person's current unit (an agent gets the unit of the person it acts for). */
  "unit.get": { params: Record<string, never>; result: UnitContext | null };
  /** Correct or add fields; corrections win over every adapter. */
  "unit.correct": { params: { patch: UnitCorrection }; result: UnitContext };
  "unit.clear": { params: Record<string, never>; result: null };
  /** Which adapters run (people only). */
  "unit.config.get": { params: Record<string, never>; result: UnitContextConfig };
  "unit.config.set": { params: { config: UnitContextConfig }; result: UnitContextConfig };
  /** The person's own profile (level, preferences) given to the chat with every unit. */
  "unit.profile.set": { params: { profile: { name?: string; role?: string; level?: string; preferences?: Record<string, string> } }; result: PersonInfo };
  /** The connections here and what each is looking at or has selected; `mine`: only this person's windows (an agent: its person's, D0524). */
  "presence.list": { params: { mine?: boolean }; result: Presence[] };
  /** Search the KiCad symbol libraries (for placing parts). */
  "library.search": { params: { query: string; limit?: number }; result: { available: boolean; hits: { libId: string; description: string; keywords: string }[] } };
  /** A library symbol, ready for symbol.place. */
  "library.get": { params: { libId: string }; result: { symbol: LibSymbol; kicad: string } };
  /**
   * Footprint chooser (D0176): search KiCad's footprint libraries. `pinCount` and `filters`
   * (the symbol's ki_fp_filters) narrow it as KiCad's chooser does; `total` counts every match.
   */
  "footprint.search": { params: { query: string; pinCount?: number; filters?: string[]; library?: string; limit?: number; /** Each hit's shape summary too (D0307; added 2026-11-27, optional). */ shapes?: boolean }; result: { available: boolean; hits: FootprintHit[]; total: number } };
  /** The footprint libraries installed (their nicknames). */
  "footprint.libraries": { params: Record<string, never>; result: { available: boolean; libraries: string[] } };
  /** One footprint in full, for the preview, and (with `ref`) how its pads match that part's symbol pins. */
  "footprint.get": { params: { libId: string; ref?: string }; result: { footprint: Footprint; issues?: FootprintIssue[] } };
  /** Pad ↔ pin check of the open design's parts (all, or `refs`) against their footprints (D0178). */
  /**
   * A footprint's 3D model file (D0303, D0304): `path` as the footprint names it (`${KICAD9_3DMODEL_DIR}/…`,
   * `${KIPRJMOD}/…`), resolved on this computer only, never downloaded; a `.step` next to a `.wrl` is preferred.
   * Not found: `found: false` with the places looked at.
   * Batch 22 H1 (D0426, optional both ways): a KiCad library model fetched into the workspace is found there too, and
   * `record` is its model record's line; not found but in KiCad's library, `fetchable` says so (models3d.fetchKicad).
   */
  /**
   * `mesh` (batch 41 m1, Niulang 0238; additive): answer the model's mesh (`NLMESH2`, @qixi/step mesh-file.ts, made on
   * the server once) in `mesh` instead of the STEP in `base64`, so the page never reads a STEP (occt-import-js). A
   * model that couldn't be meshed (not a STEP, unreadable) still comes as `base64`.
   */
  /**
   * `value` (additive): the part's value, for an LED's colour. `drawn` (additive): KiCad's file isn't here, so Qixi drew
   * the part from its footprint (0550); `fetchable` then still says KiCad's own can be fetched.
   */
  "footprint.model": { params: { path: string; mesh?: boolean; value?: string }; result: { found: true; file: string; base64?: string; mesh?: string; drawn?: true; fetchable?: { library: string; name: string; tag: string }; record?: { id: string; footprint: string; line: string; level: string } } | { found: false; reason: string; tried: string[]; fetchable?: { library: string; name: string; tag: string } } };
  "footprint.check": { params: { refs?: string[] }; result: { available: boolean; parts: FootprintCheck[] } };
  /** Voice input on this machine (D0036): is it set up? */
  "voice.status": { params: Record<string, never>; result: VoiceStatus };
  /** Choose local Whisper, a cloud provider (with the person's own key: a string sets it, null removes it) or off (D0145). */
  "voice.configure": { params: { settings: VoiceSettings; key?: string | null }; result: VoiceStatus };
  /** The person agrees to send their images or voice to this host (asked the first time, D0144/D0145). */
  "cloud.consent": { params: { what: "images" | "voice"; host: string }; result: null };
  /** Speech to text; audio is base64 (webm/ogg/wav), transcribed locally. */
  /**
   * `words`: also each word's time (D0165, speech while drawing), when the engine gives them (faster-whisper
   * always; a cloud provider only for Whisper models). Optional both ways, so older servers and pages still talk.
   */
  "voice.transcribe": { params: { audio: string; mime: string; words?: boolean }; result: { text: string; language: string; seconds: number; words?: SpokenWord[] } };
  /** The caller's person's preferences (an agent gets those of the person it acts for, D0035). */
  "prefs.get": { params: Record<string, never>; result: Prefs };
  /** Change preferences (merged); every view of that person gets a "prefs" event. */
  "prefs.set": { params: { prefs: Prefs }; result: Prefs };
  /**
   * Ask the person's view to show something (D0032): select a part/net and open info sections. `wiki` (zhinu/v5,
   * Qixi Q0047): also open its page in the Knowledge wiki. Old sections (knowledge, groups, history) ask for the wiki.
   */
  "view.show": { params: { anchor: Anchor; sections: InfoSection[]; board?: BoardView; wiki?: boolean }; result: { delivered: number } };
  /**
   * Play a walkthrough of the asker's design in one window of the person (D0193): the window an agent follows (the
   * chat's own), else the person's window used last on that design. Never every window; the page plays it only
   * while it is shown. `delivered`: 0 when no window of theirs is on the design. Added in zhinu/v2 (optional method).
   */
  "view.play": { params: { walkthrough: string; step?: number }; result: { delivered: number } };
  /**
   * Step cards (e9, D0493). `steps.get`: a cell's walkthrough with its marks (the open cell's, or `cell`'s, opened or
   * saved), for the chat's card. `steps.show`: show step `step` (1 = the first): its marks as overlays on each open
   * cell they are on, every earlier step's taken away; `places` says which cell, page and board side each mark is on,
   * so the page puts windows there (W's rule: the open ones first), and `closed` the cells not open yet (the page
   * opens a window on them, then shows again). An agent's call is passed on to the person's window as a `steps`
   * event. `steps.clear`: take a plan's marks away (or every plan's), on every open cell.
   */
  /**
   * Resolve where marks go (e9, D0493): each target a pin (J1.A9), a one-pin part, a part (for circles and highlights)
   * or a net, optionally in another open cell (`power-board/J3.1`). Each comes back with its anchor, cell, page, board
   * side and name, or the reason it can't be found (the agent fixes it; nothing is drawn from a wrong pin).
   */
  "steps.resolve": { params: { targets: string[] }; result: { ends: ({ ok: true; target: string; end: StepEnd } | { ok: false; target: string; error: string })[] } };
  "steps.get": { params: { walkthrough: string; cell?: string }; result: { cell: string; walkthrough: Walkthrough } };
  "steps.show": { params: { walkthrough: string; step: number; cell?: string }; result: StepShown };
  "steps.clear": { params: { walkthrough?: string; cell?: string }; result: { cleared: number } };
  /**
   * Open a workbench tab in the person's view (PLAN §5.9, D0088): a PDF, the
   * browser, a table (CSV, BOM, parts) or a plot. Delivered like view.show:
   * to the person an agent acts for. Nothing is fetched until the page opens it.
   */
  /** Set up the BOM & configs window of the person the asker acts for (Qixi Q0115): it says who did, and Undo puts back what was there. */
  "view.bom": { params: BomViewRequest; result: { delivered: number; cell: string } };
  "view.openTab": { params: TabRequest; result: { delivered: number } };
  /**
   * A browser-kept setting (theme, key strip) for the person the asker acts for (batch 29 f3, Zhinü D0498): every window
   * of theirs, in Zhinü and Niulang, gets a `local` event and applies it. Additive in zhinu/v4. `delivered`: windows reached.
   */
  "view.setLocal": { params: LocalSetting; result: { delivered: number } };
  /**
   * Ring a button, menu or field of the page by its name (Qixi Q0127), in every page of the person the asker acts for; answers when
   * they have looked. `delivered`: pages asked; `pages`: what those said that answered in time. Additive in zhinu/v6.
   */
  "view.point": { params: PointRequest; result: { delivered: number; pages: PointAnswer[] } };
  /** A page's answer to a `point` event, from the connection that was asked. */
  "view.pointed": { params: { ask: string; answer: PointAnswer }; result: null };
  /** Open a text file in the person's file viewer at a line, lines highlighted (D0142): to the person the asker acts for. */
  "view.openFile": { params: FileRequest; result: { delivered: number } };
  /**
   * Explode sub-sheets in the person's schematic view (D0091, D0187): one named box or every box on the
   * sheet shown, on (all levels) or off (`levels: 0`). A view setting; the design isn't touched. Delivered like view.show.
   */
  "view.explode": { params: ExplodeRequest; result: { delivered: number } };
  /**
   * Change a plot shown in the person's Plot tab (D0123): add or remove signals, arrange strips,
   * styles, zoom, with the same ops the tab uses. The tab whose title matches (else the one used
   * last) applies them; marked as the asker's. Plots of simulation runs: sim.run.plotView keeps it.
   */
  "view.plot": { params: PlotRequest; result: { delivered: number } };
  /**
   * The person's open Plot windows (Zhinü D0505, batch 31 f1): each with its file, its label and which one they used
   * last, so a tool with no run given works on the run they are looking at. Read-only; optional method (additive).
   */
  "view.plots": { params: Record<string, never>; result: { windows: PlotWindowInfo[] } };
  /** A page reports its Plot windows (D0505): a person's page only; replaces what that page said before. Optional (additive). */
  "plot.windows": { params: { windows: PlotWindowInfo[] }; result: null };
  /**
   * The names a Plot file's signals are read by (D0505, f5): the cell the file is in (its run folder's cell, from its
   * path, never the open one) as sheets, parts and pins, its run's models, and whether it is the agent's scratch run.
   * `file` is a knowledge base file id or path. A file in no cell: no sheets. Read-only; optional method (additive).
   */
  "plot.names": { params: { file: string; /** Also the file's signals (names and units) of plot `plot`. */ traces?: boolean; plot?: number }; result: PlotNames & { traces?: { name: string; unit?: string }[] } };
  /**
   * A run of the open cell as a knowledge base file (D0505): its run folder's `out.raw` (`disk:workspace:…`), and the
   * run in words ("tran · 04:31 · divider"); `latest`: the newest run with waveforms that isn't the agent's scratch.
   * Optional method (additive).
   */
  "plot.runFile": { params: { run: string }; result: { file?: string; label?: string; uuid?: string } };
  /**
   * Keep a plot file's view (strips, styles, zoom; D0123) as its own file beside it: `plot-view.json` next to a run's
   * `out.raw` (D0124), else `<file>.view.json`. Only that file is written; the plot file must exist.
   */
  "files.writePlotView": { params: { root: "design" | "kb" | "workspace"; path: string; view?: PlotView; /** Or plot ops applied to the view kept there (D0505: an agent's, labelled with its name), against the file's signals. */ ops?: PlotOp[]; plot?: number }; result: { path: string; view?: PlotView } };
  /** A file's bytes in one of the design's folders, base64 (PDFs; D0088). */
  "files.readBytes": { params: { root: "design" | "source" | "kb" | "workspace"; path: string }; result: { base64: string } };
  /**
   * Download a PDF from the web for the PDF tab (D0088): http/https only, at
   * most 50 MB, and only if it is a PDF. Run on this computer because pages
   * can't read other sites (CORS); only when a person or agent opened it.
   */
  "web.fetchPdf": { params: { url: string }; result: { base64: string; url: string } };
  /**
   * Part search (D0092, D0101): the distributors the person set up (their own keys),
   * else the cache of parts looked at or used, the open design and the libraries.
   * Only the search text leaves this computer. With `part` (a designator or uuid), only results of that
   * part's kind and pin count; the rest come back as `hidden`, with why (D0209).
   */
  "parts.search": { params: { query: string; qty?: number; limit?: number; offline?: boolean; part?: string }; result: PartSearchResponse };
  /** A part from a recent search or the cache, by its key. */
  "parts.get": { params: { key: string }; result: PartResult | null };
  /** Keep a part in the cache: someone looked at it (its page, datasheet) or used it. */
  "parts.remember": { params: { key: string; used?: boolean }; result: null };
  /** The distributor APIs and whether each has a key (never the key itself). */
  "parts.providers": { params: Record<string, never>; result: PartProviderInfo[] };
  /** Add or replace a key (people only; tested first). */
  "parts.setKey": { params: { provider: OnlineProviderId; credentials: Record<string, string> }; result: PartProviderInfo };
  /** Try a key: the stored one, or one being added. */
  "parts.testKey": { params: { provider: OnlineProviderId; credentials?: Record<string, string> }; result: { ok: boolean; message: string } };
  "parts.removeKey": { params: { provider: OnlineProviderId }; result: PartProviderInfo };
  /** The JLC parts list the person imported (D0179): basic / extended and JLC stock for LCSC numbers, offline. Import and clear are people-only. */
  "parts.jlcList.status": { params: Record<string, never>; result: JlcListStatus };
  "parts.jlcList.import": { params: { name: string; text: string }; result: { parts: number; warnings: string[]; status: JlcListStatus } };
  "parts.jlcList.clear": { params: Record<string, never>; result: JlcListStatus };
  /** The open design's board (D0071): attached to the design, else its KiCad project's .kicad_pcb; null when it has none. */
  "layout.file": { params: { fills?: boolean }; result: DesignBoard | null };
  /**
   * The open design's board's zone fills, for a `board.get { fills: false }` (batch-6 B): a big board's fills are most of
   * it (vme-wren: 29 of 41 MB), so a Board view draws the rest first. null when the design has no board.
   */
  "layout.fills": { params: Record<string, never>; result: { designId: string; zones: Board["zones"] } | null };
  /** Plan a placement from a board sketch and the knowledge groups and propose it as the caller (D0094); the server sizes footprints from KiCad's library. */
  /** Write the JLCPCB fab package from the design's routed .kicad_pcb into its exports/jlc folder (D0180, add-on "fab"): Gerber zip, BOM, CPL, a README with what to check. Needs kicad-cli. */
  /** The schematic as PDF, one file per page, to `exports/pdf/` (Qixi Q0026): with the notes given, or the PDF pick remembered in the cell, else none. */
  "cell.exportPdf": { params: { notes?: string[] }; result: { dir: string; files: string[]; /** The notes drawn, in words. */ notes: string } };
  "fab.jlc": {
    /** `writer`: "zhinu" (default, D0276) plots with Zhinü's own writers from the layout database; "kicad" with kicad-cli. */
    params: { /** Leave parts marked "do not populate" out; not given: the one rule in @zhinu/board fab/jlc.ts (they are). */ excludeDnp?: boolean; writer?: "zhinu" | "kicad"; /** A config of the cell (Qixi Q0022): its values, its parts not fitted (or taken out) left out, written to `exports/jlc-<row>/`. A Simulation only config is refused. */ row?: string; /** Go on though the board has another cell's layout in a block's place than the config (or the drawing) has there, so JLC places that other cell's parts (refused otherwise, beginning with `JLC_DRAWN_IN_PLACE`). A person's yes: from an agent the server asks its person in the chat. */ placeAsDrawn?: boolean; /** Notes for the package's notes.txt (Qixi Q0026): ids; default the fab pick remembered in the cell, else none. */ notes?: string[] };
    result: {
      dir: string; files: string[]; text: string; /** The notes written to notes.txt (Q0026), in words. */ notes?: string; ok: boolean; problems: string[]; placements: number; bomLines: number; noLcsc: string[]; /** Marked "do not populate": in neither the parts list nor the placement file. */ unfitted: string[]; /** Left out by the config: not fitted in it, or replaced with none. */ notInConfig: string[]; /** Marked on the board but not in the schematic, which decides: ordered. */ markedOnBoardOnly: string[]; /** With a config: part numbers to check before ordering, in words. */ numbers?: string[]; /** In words, the cells' layouts placed here that are out of date. */ cellsOld?: string; /** In words, the parts in placed cells whose mark is as it was when they were placed: their schematic can't be read, or which part is which can't be told. */ marksUnsure?: string; corrected: string[];
      library?: { basic: string[]; preferred: string[]; extended: string[]; unknown: string[]; noStock: string[] };
    };
  };
  /** Review the design's routed board against its knowledge (D0095); `show` (default) replaces the "layout-review" overlays with the findings, attributed to the caller. `reading` (D0596): also whether a person can read the board (names by their parts, rows in line), in the text and as `reading`; never as overlays. */
  "layout.review": { params: { show?: boolean; reading?: boolean }; result: { review: LayoutReview; text: string; overlays: number; reading?: ReadReport } };
  /**
   * Expand a schematic sketch's blocks into sub-circuits by plain code (block templates, D0133), one
   * proposal change per block. A person's request runs as Zhinü's own builder for them. `pace` (ms)
   * waits between blocks so the schematic shows them appearing.
   */
  "sketch.expand": { params: { sketch?: string; blocks?: string[]; pace?: number; /** Each block as an n-port block with its links as pins, even when its role has a template (D0212). */ nport?: boolean; /** The sheet to build on (file or path) when the whiteboard isn't drawn on one (D0142); default the top sheet. */ sheet?: string }; result: { sketch: string; proposal?: string; blocks: { block: string; label: string; template: string; summary: string; warnings: string[] }[]; skipped: number } };
  /**
   * Turn the block diagram drawn on a sheet into its sketch (D0134): with a picture of the ink
   * (`image`, showing the sheet area `crop` in mm) and a vision model set up, the model reads it
   * and plain code checks it; otherwise plain code alone. `via` says which, `message` why.
   */
  "sketch.recognize": { params: { path: string; image?: { mediaType: "image/png" | "image/jpeg"; data: string }; crop?: { x: number; y: number; w: number; h: number } }; result: { sketch: string; via: "vision" | "code"; blocks: number; links: number; notes: string[]; message: string } };
  /**
   * Put a picture on a whiteboard (D0161): one sent in the chat (`image`, its id, e.g. "img-3k2f") or a
   * picture file in the design's folder (`file`), stored in the whiteboard like a pasted one (D0142: a
   * data URL) with the caller as its author. `box` in whiteboard mm; or `at` (top-left) and `w` (the height
   * follows the picture's shape). One undoable edit by the caller.
   */
  "sketch.image": { params: { sketch: string; image?: string; file?: string; box?: { x: number; y: number; w: number; h: number }; at?: { x: number; y: number }; w?: number; alt?: string }; result: { sketch: string; id: string; box: { x: number; y: number; w: number; h: number }; px: { w: number; h: number } } };
  /**
   * DRC and LVS (D0266–D0268): check the design's layout (its own layout database, else its .kicad_pcb,
   * else its board) with the rules from its technology, KiCad project and knowledge; LVS against the
   * schematic (PCB). `checks` limits it (KiCad's type names, e.g. "clearance"); `sample: "gf180"` checks
   * the GF180MCU rule-breaker cell instead. The result is kept as the design's last check (`layout.drc.get`)
   * and a `drc` event tells the design's windows.
   */
  "layout.drc.run": { params: { checks?: string[]; lvs?: boolean; sample?: "gf180" }; result: DrcRunResult };
  /** The last check of the open design, or null. */
  "layout.drc.get": { params: Record<string, never>; result: DrcRunResult | null };
  /** The rules the check would use, in words, each with where it came from. */
  "layout.drc.rules": { params: { sample?: "gf180" }; result: { text: string; count: number; sources: string[]; warnings: string[] } };
  /** Waive one finding of the last check with a reason (D0016): a person's waiver is kept, an agent's is proposed until a person keeps it (D0041). */
  "layout.drc.waive": { params: { finding: string; reason: string }; result: { waiver: DrcWaiver } };
  /** A person keeps an agent's proposed waiver. */
  "layout.drc.keepWaiver": { params: { finding: string }; result: { waiver: DrcWaiver } };
  /** Take a waiver back (an agent can't take back a person's). */
  "layout.drc.unwaive": { params: { finding: string }; result: { removed: boolean } };
  /**
   * Fab files from Zhinü's own writers (D0275): Gerber X2 per copper / mask / paste / silk / outline layer and
   * Excellon PTH / NPTH drill files, from the layout the DRC checks (the design's layout database, else its
   * .kicad_pcb, else its board), into `dir` (default `<design>/exports/fab/`). An IC cell writes GDS instead;
   * `sample: "gf180"` writes the GF180MCU sample cell. `layers` limits the Gerbers (layer ids). Texts are
   * drawn in Zhinü's own stroke font (D0417).
   */
  "layout.fab.write": { params: { dir?: string; layers?: string[]; sample?: "gf180" }; result: FabFilesResult };
  /** The open design's last fab files, or null. */
  "layout.fab.get": { params: Record<string, never>; result: FabFilesResult | null };
  "layout.placement.plan": { params: { sketch?: string; /** Only these shapes of the whiteboard (D0142): the board regions someone selected. */ shapes?: string[] }; result: { sketch: string; placed: number; unplaced: number; text: string } };
  /** The whole-board STEP that goes with the design's board, base64 (can be several MB). */
  /** `mesh` (batch 41 m1, additive): the board STEP's mesh in `mesh` (as footprint.model), else the STEP in `base64`. */
  "layout.step": { params: { mesh?: boolean }; result: { name: string; base64?: string; mesh?: string } | null };
  /** Attach a board to the open design: .kicad_pcb, a fab package, board JSON, optionally a STEP (saved in its board/ folder). */
  "layout.attach": { params: { files: { name: string; base64: string }[] }; result: DesignBoard };
  /** Of the AI this window's chat uses. `computer` (owners): of this computer's own setup (chat.json), whatever they picked: what a settings form shows and saves. */
  "chat.status": { params: { computer?: true }; result: ChatStatus };
  "chat.configure": { params: { config: ChatConfig }; result: ChatStatus };
  /** Start answering; the answer arrives as "chat" events to this client only. */
  /** `focus`: where the person is (D0447), optional and additive. */
  /** `ask`: the page's own name for this question (20 to 64 letters nobody can guess; Qixi Q0250, additive). It goes on without the page for a while; `chat.now` with it says whether it arrived. */
  "chat.send": { params: { text: string; attachments?: ChatAttachment[]; focus?: ChatFocus; ask?: string; /** For this message only (Qixi Q0450); absent: the one that they chose for their chat. */ ai?: AiChoice; /** Its name, as it was called. */ called?: string; /** The others that the message calls, who answer after it in this order. */ next?: { ai: AiChoice; called: string }[]; /** The person's own programs that it calls as well (Qixi Q0510): each gets the words at once. */ programs?: { id: string; called: string }[] }; result: null };
  /** A note to oneself, kept in the chat (Qixi Q0450): no AI gets it. Answers with it as it was saved. */
  /** `program`: it goes to this program of the person's own (`rooms.own.programs`), and to no other AI (Qixi Q0490). */
  "chat.note": { params: { text: string; attachments?: ChatAttachment[]; focus?: ChatFocus; ask?: string; program?: { id: string; called: string }; /** More of them, called in the same message (Qixi Q0510). */ programs?: { id: string; called: string }[] }; result: ChatExchange & { /** What became of those. */ beside?: ToProgram[] } };
  /**
   * An old paper or scanned schematic (an image sent with a chat message, by its id, or given here) read by the
   * image model into a proposed schematic: plain code checks it (symbols, connections, ERC) and marks what's
   * unsure; nothing is kept until the person keeps the proposal (D0144).
   */
  "image.schematic": { params: { id?: string; image?: { mediaType: "image/png" | "image/jpeg"; data: string } }; result: { parts: number; nets: number; unsure: string[]; problems: string[]; text: string } };
  /**
   * Porting from a PDF or a picture (batch 32 g11, D0509). `port.original`: a page (or a tile of it) of an original
   * named by path (PDF, PNG, JPEG anywhere on this computer, as the person names it) or sent in the chat (`image`, its
   * id), as a picture with a PDF's words and where they land on the sheet through the page mapping; a folder path lists
   * the originals in it. `port.compare`: the drawing check, a cell's page against the original's page. `port.netlist`:
   * the open cell's connectivity against a second reading (`nets`) or another cell. All read-only; additive.
   */
  "port.original": { params: { path?: string; image?: string; page?: number; tile?: string | { x: number; y: number; w: number; h: number }; mapping?: PortMapping; sheet?: string; straighten?: boolean; lines?: boolean }; result: { folder?: { path: string; bytes: number }[]; truncated?: boolean; name?: string; kind?: "pdf" | "picture"; pages?: number; page?: number; size?: { w: number; h: number }; units?: "pt" | "px"; region?: { x: number; y: number; w: number; h: number }; mapping?: PortMapping; paper?: { x: number; y: number }; straightened?: number; png?: { data: string; w: number; h: number; pxPerUnit: number }; words?: { str: string; x: number; y: number; w: number; h: number; sheet: { x: number; y: number } }[]; moreWords?: number; lines?: { x0: number; y0: number; x1: number; y1: number }[]; dots?: { x: number; y: number }[]; moreLines?: number } };
  "port.compare": { params: { path?: string; image?: string; page?: number; sheet?: string; mapping?: PortMapping; tolerance?: number; ignore?: { x: number; y: number; w: number; h: number }[]; keepFrame?: boolean; straighten?: boolean }; result: PortCompareResult };
  "port.netlist": { params: { nets?: { name?: string; pins: string[] }[]; cell?: string }; result: { against: string; nets: { a: number; b: number }; pins: { a: number; b: number }; equal: boolean; score: number; onlyInA: string[]; onlyInB: string[]; differ: { a: string[]; aName: string; b: { name: string; pins: string[] }[] }[]; swapped: string[] } };
  /** An image saved with the design's chat (D0074), base64, for showing an earlier message's thumbnail. */
  "chat.attachment": { params: { path: string }; result: { mediaType: string; data: string } };
  /** The open design's saved chat (D0057): earlier questions and answers, oldest first. */
  /** `ask` (Qixi Q0250, additive): the last question this page sent; a window that has chosen no chat yet is put in the one that is being answered. */
  "chat.history": { params: { ask?: string }; result: ChatExchange[] };
  /**
   * After `chat.history` (Qixi Q0250; additive): an answer being given in this window's chat, or one that ended while no page was
   * there, comes as a `resume` event, and its next steps as the others. `have`: the `at` of the last exchange shown. `arrived`: whether the question `ask` reached Qixi.
   */
  "chat.now": { params: { ask?: string; have?: string }; result: { arrived?: boolean; /** How long an answer goes on without its page (ms); 0: it ends with it. */ goesOnMs?: number } };
  /**
   * The person's chats (D0315; Qixi Q0019): one list, newest first, the same in every window and app; `query` filters by
   * title, text and the names of the cells a chat touched. `chatIndex`: the list version the client reads
   * (CHAT_LIST_VERSION); a client that doesn't say is from before Q0019 and is refused with a message to reload.
   */
  "chat.list": { params: { query?: string; chatIndex?: number }; result: ChatList };
  /** Reopen a chat by its id (D0315, Q0019): the window continues it (its agent conversation resumed where the provider allows); returns its exchanges. */
  "chat.open": { params: { id: string }; result: ChatExchange[] };
  /** Rename a chat by its id (D0315, Q0019). With no id: the window's current chat (an agent naming the chat it is in). */
  "chat.rename": { params: { id?: string; title: string }; result: ChatSummary };
  /** Delete a chat by its id to the chat folder's trash/ (D0315, Q0019). Deleting the current one starts a new chat. */
  "chat.delete": { params: { id: string }; result: null };
  "chat.stop": { params: Record<string, never>; result: null };
  /**
   * Answer a Claude Code permission card (Qixi Q0015; additive): any window of the same person may answer, the first
   * answer wins (a later one gets an error saying it was answered). "allow-folder" is kept per person in the config folder's `claude-code-always.json`; only a window open before the conversation began, or the chat's own, may answer.
   */
  "chat.permission": { params: { id: string; answer: PermissionAnswer }; result: null };
  /**
   * This window's chat agent (Qixi Q0015; additive): its Claude Code mode and the permission cards waiting. `mode` sets
   * it for this chat (Claude Code then picks the conversation up again in that mode); `window`: another of the
   * person's chat windows (the session map's menu).
   */
  "chat.agent": { params: { mode?: ClaudeCodeMode; window?: string }; result: ChatAgentState };
  /**
   * The knowledge base's "Always for this folder" answers (Qixi Q0015; additive), for Settings → Agents; `remove`
   * takes one away (folder + scope). People only.
   */
  "agents.always": { params: { remove?: { folder: string; scope: string } }; result: AlwaysRule[] };
  /** Forget the conversation. */
  "chat.reset": { params: Record<string, never>; result: null };
  /**
   * The caller's person's other chat windows (D0290): app, what is open, whether its agent is working, its last
   * question. Never another person's. An agent's own window (the one it follows) is left out. Optional method (additive).
   */
  "chat.windows": { params: Record<string, never>; result: ChatWindowInfo[] };
  /**
   * Where the caller's show / draw tools go (Zhinü D0349, batch 15 item 6): the window its chat is in (or the one
   * named by its handle, as chat.windows gives it). `app` "zhinu" with the window's design, or a host add-on's app
   * (Niulang) with its open item; `ambiguous`: no window of its own and the person has more than one app open, so the
   * tool says so instead of guessing. Additive in zhinu/v3.
   */
  "window.target": { params: { window?: string }; result: { app: string; window?: string; designId?: string; item?: { id: string; title: string }; ambiguous?: string } };
  /**
   * Read-only (D0291): the last `limit` exchanges (default 5, at most 20) of one of the person's windows (`window`, its
   * handle from chat.windows), or of a saved chat (`design`, or `kb: true` for the knowledge base's), only the person's
   * own exchanges. Attachments by path, never inline. Optional method (additive).
   */
  /** `cell` (D0472; `design` is its old name, still accepted); `item`: a Niulang cell. */
  "chat.recent": { params: { window?: string; cell?: string; design?: string; kb?: boolean; item?: string; limit?: number }; result: ChatRecent };
  /**
   * Agent tools of host add-ons that are on (D0224 §1, D0225), for agents outside the session's code: the
   * built-in chat and the MCP bridge list them from here and run them with addons.tool.run (the session
   * runs the tool as the caller). `prompts`: their system-prompt sections.
   */
  "addons.tools": { params: Record<string, never>; result: { /** The one that asks may use no tools in its chat (Qixi Q0572). */ words?: true; tools: HostToolInfo[]; prompts: { module: string; text: string }[] } };
  "addons.tool.run": { params: { name: string; args?: unknown }; result: { text: string; isError: boolean } };
  /**
   * How often each "/" chat command was used on this machine (D0148): local only, never sent anywhere.
   * `used`: count one use first (the command's name, e.g. "/unit"; "//" for the escape to the model).
   */
  "chat.commandUsage": { params: { used?: string }; result: CommandUsage };
}

/** Local counts of chat commands (D0148), from `~/.config/zhinu/command-usage.json`. */
export interface CommandUsage {
  counts: Record<string, number>;
  /** The file, so the person can look at it or share it. */
  path: string;
  /** When the first one was counted. */
  since?: string;
}

export type Method = keyof Methods;

/** How an agent asks for the board to be shown with a schematic item (D0071). */
export type BoardView = "2d" | "3d" | "keep";

/** A design's board (D0071). `from`: attached in Zhinü, or the KiCad project's own board file. */
/** A DRC + LVS run on the open design (D0266–D0268). */
/** Fab files written for a design (D0275). */
export interface FabFilesResult {
  designId: string;
  /** Absolute folder the files are in. */
  dir: string;
  from: "layout" | "kicad_pcb" | "board" | "sample";
  technology: "pcb" | "ic" | "package";
  files: { name: string; kind: "gerber" | "drill" | "gds"; what: string; summary: string }[];
  warnings: string[];
  text: string;
  at: string;
  by: string;
}

export interface DrcRunResult {
  designId: string;
  /** What was checked: the design's layout database, its .kicad_pcb, another board format, or a sample cell. */
  from: "layout" | "kicad_pcb" | "board" | "sample";
  files: string[];
  /** Findings in nm (top-cell coordinates, y down), waivers applied. */
  report: DrcReport;
  lvs?: Omit<LvsReport, "findings">;
  text: string;
  /** Only some checks were asked for, so a clean result says little (additive, D0540). */
  partial?: true;
  rules: string;
  ranAt: string;
  by: string;
  unit: "mm" | "µm";
}

/** A fab folder read back (`files.fabView`, D0338). */
export interface FabView {
  /** As asked, in the design's folder ("exports/jlc"); `dir`: on disk. */
  path: string;
  dir: string;
  /** The Gerbers and drill files as the fab reads them (null: none, or they didn't read). */
  board: Board | null;
  /** Every file, by kind (Gerbers, Drill, BOM, Placement, Archive); `inZip`: the zip it's in. */
  files: { name: string; bytes: number; kind?: string; inZip?: string }[];
  /** Holes by size: plated or not, diameter in mm, how many. */
  drills: { mm: number; plated: boolean; count: number }[];
  readme?: string;
  warnings: string[];
}

export interface DesignBoard {
  designId: string;
  board: Board;
  /** "layout": Zhinü's own board, the layout database (layout/layout.json, D0260). */
  from: "attached" | "kicad" | "layout";
  files: string[];
  step?: string;
  /** Asked for without its zone fills (`board.get { fills: false }`): `board.zones` is empty and they come from `layout.fills` (batch-6 B). */
  fillsLater?: boolean;
}

/** A cell of the knowledge base by its one id (Qixi Q0084). */
export interface KbCellInfo {
  id: string;
  title: string;
  /** Its folder, relative to the knowledge base: `projects/<project>/<cell>` or `libraries/<library>/<cell>`. */
  dir: string;
  /** A library cell's own name (the Library view's). */
  name?: string;
}

export interface Events extends DatasheetEvents, Models3dEvents, LayoutEditEvents, TrashEvents, LayoutMeasureEvents, ParasiticsEvents, PeopleEvents, CodeEvents, TasksEvents {
  /** A design was opened (clients reload state). */
  opened: { designId: string; /** Read again because another program changed its files (Qixi Q0102): what to tell the person. */ note?: string };
  /** A cell's buying file changed (Qixi Q0115). */
  buying: { cell: string; plan: BuyPlan };
  /** Set up the BOM & configs window (Qixi Q0115), as asked by `by`; `here`: the cell is the one this window has open. */
  bomView: BomViewRequest & { cell: string; here: boolean; by: Actor };
  /** The person's agent made a cell that none of their windows shows (batch 55 item 7; additive in zhinu/v6): said there, with a way to it. To that person's windows. */
  /** `threeD`: it has no schematic, so it is shown in 3D. */
  agentMade: { cell: string; title: string; by: Actor; threeD?: boolean };
  /** An open cell's id changed (Qixi Q0084; additive in zhinu/v6): a KiCad file kept as a cell for the first time, or its README's id changed. The same cell stays open. `note`: another cell has the KiCad file's name, so there are two now (Q0101). */
  cellId: { from: string; to: string; note?: string };
  /** An open cell's changes can't be saved in its folder (Qixi Q0084; additive in zhinu/v6): `text` says why and where they are kept; none: they are saved again. */
  saveProblem: { designId: string; text?: string };
  /** A transaction was applied; clients apply `patches` to stay in sync. */
  txn: { seq: number; actor: Actor; kind: string; patches: Patch[]; summary: string[] };
  presence: Presence[];
  /** This person's selection changed (null: cleared), here or in another window of theirs (D0524). */
  selection: Selection | null;
  /** Files of the open design changed on disk (a save or an export). */
  files: { designId: string };
  /**
   * The workspace's model files changed, whoever changed them: an agent, another window, the CLI, a file copied
   * in (Niulang D0052, batch 14 item 1; additive in zhinu/v3). `paths` are the changed files (item.json,
   * assembly / refs / interfaces / sketches / features / mates.json, STEP files), relative to the workspace;
   * `items` the item folders that appeared or went. To everyone; windows re-read what they show.
   */
  kbChanged: { paths: string[]; items: { created: string[]; removed: string[] } };
  /**
   * Ink or a whiteboard kept in the knowledge base changed (`kb.ink.*`, `kb.whiteboard.*`, Zhinü D0226), by anyone: an
   * agent's sketch from a Niulang chat (Zhinü D0349), another window. `space`: the ink's space key; `whiteboard`: its id;
   * `item`: the item it's with, if any. To everyone; Niulang's ink and whiteboards read again. Additive in zhinu/v3.
   */
  kbInk: { space?: string; whiteboard?: string; item?: string; by: string; across?: string };
  /** The design's DRC result or its waivers changed (D0266): windows fetch `layout.drc.get`. */
  drc: { designId: string; by: string };
  /** A person's preferences changed (by them or their agent). */
  prefs: Prefs;
  /** An agent asks the view to show something; sent to the person it acts for (D0032). */
  view: { anchor: Anchor; sections: InfoSection[]; by: Actor; board?: BoardView; wiki?: boolean };
  /** Play a walkthrough here (D0193); sent to one window of the person the asker acts for. `item`: an assembly's, for the Niulang window that shows it (Niulang 0260). */
  /** `cell`: the cell it is of (additive, D0540): the window may still be on its way there. */
  play: { walkthrough: string; step: number; by: Actor; item?: string; cell?: string };
  /** A step card's step was shown by an agent (e9, D0493); to the person's window, which follows it (windows, card). */
  steps: StepShown & { by: Actor };
  /** Open a workbench tab (D0088); sent to the person the asker acts for. */
  tab: TabRequest & { by: Actor };
  /** A browser-kept setting changed by an agent (view.setLocal, D0498); to every window of the person it acts for. */
  local: LocalSetting & { by: Actor };
  /** Look for a control and ring it (view.point, Q0127); to every page of the person it acts for, which answers with `view.pointed`. `from`: the same for all of one agent's, so that none clears another's. */
  point: PointRequest & { ask: string; from: string; by: Actor };
  openFile: FileRequest & { by: Actor };
  /** Explode sub-sheets in the schematic view (D0091); sent to the person the asker acts for. */
  explode: ExplodeRequest & { by: Actor };
  /** Plot ops for the person's Plot tab (D0123); sent to the person the asker acts for. */
  plot: PlotRequest & { by: Actor };
  /** The open design's board changed (attached or replaced; D0071). */
  board: { designId: string };
  /** Hardware actions agents asked for, waiting for a person (D0116). */
  labPending: LabPending[];
  /** The instrument registry changed (D0116). */
  lab: { id: string };
  /** New lines on a DUT console, or it opened / closed (D0118). */
  labConsole: { id: string; lines: LabConsoleLine[]; open: boolean };
  /** A supply's channels as last read or set through Zhinü (D0118). */
  labSupply: { id: string; channels: LabSupplyChannel[] };
  /** New lines in the Lab console's terminal (D0463). */
  labTerminal: { lines: LabTermLine[] };
  /** Who shares an instrument from their own desk now (Qixi Q0116); `ended`: one that just went, with why in a sentence. */
  labShared: { shares: LabShared[]; ended?: { id: string; text: string } };
  /** A question for the instrument this page shares; only ever sent to the connection that shares it. */
  labAsk: LabAsk;
  /** Something in a shared room changed (Qixi Q0122): never what, so nothing is told to who may not read it. */
  rooms: { room: string };
  /** A big plot's summaries moved on, finished or failed (D0464); to the connection that opened it. */
  plotBig: BigPlotInfo;
  /** The simulation model library changed (D0122). */
  simModels: { at: string };
  /** A part library was written: made, a cell added, a symbol saved (D0231, D0233). Library views reload. */
  libraries: { library: string };
  /** The shared parts library's state changed: a list waits, parts were taken, an agent asks (Qixi Q0057). To the owner. */
  sharedLibrary: SharedLibraryState;
  /** Masks changed (D0389): one turned on or off, an inventory count, a mask written. Library views ask again. */
  masks: { at: string };
  /** A unit record or log changed (D0115). */
  units: { serial: string };
  /** A bring-up run or diagnosis on a unit changed (D0121). */
  diagnosis: { serial: string; id: string; kind: "run" | "diagnosis" };
  /** The open design's fault library changed (D0117). */
  faults: { designId: string };
  /** Technician answers changed (a question answered, the cache rebuilt; Qixi Q0039, H4). */
  answers: { designId: string };
  /** This person's current unit changed (D0070); null when cleared. */
  unit: UnitContext | null;
  /** Chat answer steps, only to the client that sent the message. */
  chat: ChatEvent;
  /** Which AIs there are, who may use them or how much is used changed (ai-protocol.ts): ask again. To owners and the person it is about. */
  ai: null;
  /** How many ask to join this Qixi now (Qixi Q0110; additive in zhinu/v6): to owners. */
  joinAsks: { waiting: number };
  /** The session map changed (D0078); only to connections that called session.map. */
  sessionMap: SessionMap;
  /** Wires that just carried something (no content), batched; only to connections that called session.map. */
  sessionActivity: { pulses: ActivityPulse[] };
  /** A job started, moved on or ended, or a worker changed (D0251); to everyone, at most every 200 ms. */
  jobs: { jobs: JobInfo[]; workers: WorkerInfo[] };
  /** Which add-ons are on changed (D0127). */
  features: FeaturesState;
  /** Agents' requests to turn add-ons on or off, waiting for a person (D0127). */
  featuresPending: FeaturePending[];
}

export type Request<M extends Method = Method> = { id: number; method: M; params: Methods[M]["params"] };
export type Response = { id: number; result: unknown } | { id: number; error: { message: string; /** By design: this person may not do it (AccessRefusal). */ refused?: true; /** Nothing was made: this cell has the name (Qixi Q0101). */ there?: CellThere } };
export type EventMessage<E extends keyof Events = keyof Events> = { event: E; data: Events[E] };

/** A cell's table as the session gives it (Qixi Q0007). */
export interface CellTableInfo {
  /** The cell's id and folder (relative to the knowledge base). */
  cell: string;
  dir: string;
  table: CellRowsTable | null;
  /** What's wrong with it (the release check's table items). */
  findings: CellRowFinding[];
  /** Notes on its configs (Q0021: the config view's knowledge), oldest first. */
  notes?: { config: string; id: string; text: string; by?: string; at?: string }[];
}

/** A conflict record a merge left in a `.jsonl` file (Qixi Q0011; @zhinu/kb `JsonlConflict` plus its file). */
export interface KbConflictInfo {
  /** `conflict:<object id>` (or `conflict:#header`). */
  id: string;
  /** The object's id, or `#header`. */
  about: string;
  /** Relative to the knowledge base. */
  file: string;
  /** Each disagreement: keys down to the value (`[]`: the whole object); a side missing = it had none. */
  fields: { path: string[]; base?: unknown; ours?: unknown; theirs?: unknown }[];
  at: string;
  by?: string;
}

/** Where an original's page units (PDF points, picture pixels) land on a sheet: sheet mm = (x, y) + k × unit (D0509). */
export interface PortMapping {
  k: number;
  x: number;
  y: number;
}

/** The drawing check's answer (D0509): see @zhinu/render compareToOriginal. */
export interface PortCompareResult {
  score: number;
  portOnOriginal: number;
  originalCovered: number;
  toleranceMm: number;
  scoreToleranceMm: number;
  checked: number;
  /** Of `checked`: parts from a library scored by pins and box, and ported notes checked by place (D0512; additive). */
  libraryParts?: number;
  notes?: number;
  off: { what: string; kind: "part" | "label" | "wire" | "other" | "note"; match: number; at: { x: number; y: number }; move?: { x: number; y: number }; library?: { pinsOn: number; pins: number; boxOn: boolean } }[];
  missing: { box: { x: number; y: number; w: number; h: number }; page: { x: number; y: number; w: number; h: number }; ink: number }[];
  proportions: { agree: boolean; original: { w: number; h: number }; port: { w: number; h: number }; ratio: { w: number; h: number }; shift?: { x: number; y: number } };
  mapping: PortMapping;
  frame: boolean;
  straightened: number;
  sheet: string;
  png: { data: string; w: number; h: number };
}
