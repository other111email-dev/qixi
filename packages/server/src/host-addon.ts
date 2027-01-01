/**
 * Add-ons a host passes to the session (batch 9 contract, D0224 §1). Zhinü's own add-ons are built into
 * the session (`addonFactories`, D0127); a host such as Niulang's Vite config hands in its own, so Zhinü's
 * packages never import Niulang's (Niulang D0002: Niulang is the client). A host add-on is gated exactly
 * like a built-in one: its manifest's `methods` through `methodAllowed`, its tools by `module`, on/off by
 * the workspace's features. Batch 9's S1 implements `attachSession(http, roots, { addons })`.
 */
import type { ToolDef } from "@zhinu/agent";
import type { AccessLevel, Actor, ArmsJob, Capability, CommandCall, ModuleManifest, ServoArm, ServoData, ResultHeat, ResultPlace, SenseSource } from "@zhinu/core";

/** What a host add-on's handlers get from the session for one call. */
export interface HostAddonContext {
  /** The workspace: a knowledge base folder (D0108). */
  workspace: string;
  /** Who is calling (from `hello`): add-ons stamp provenance from this, never from a `by` parameter. */
  actor: Actor;
  /**
   * An agent caller's mode (D0380, its person's "Agent changes"): "direct" keeps its changes when made, "propose"
   * makes them proposals the person keeps or drops. A person's own calls are "direct".
   */
  agentEdits: "propose" | "direct";
  /** The id of the design this connection has open, if any (add-ons that don't need one ignore it). */
  design?: string;
  /** The calling connection (a window), so an add-on can keep what each window shows apart (D0290). */
  connection: string;
  /**
   * Who is behind this connection, as a key to compare: a person in any of their windows, or one of their agents (by
   * the key it signs in with, else the name it connected with). Two people's agents of one model are two.
   */
  whose?: string;
  /**
   * Called before a file is written or removed (relative to the knowledge base); throws, in words, when this caller may not: an answer in a
   * shared room that was stopped, or a cell that another one changes now (Qixi Q0572). None: it always may.
   */
  writes?: (file: string) => void;
  /** Send one of the manifest's `events` to every connection. */
  emit(event: string, data: unknown): void;
}

export type HostAddonHandler = (params: never, ctx: HostAddonContext) => Promise<unknown>;

/** What the session gives an add-on's handlers (D0225). */
export interface AddonHost {
  /** Which add-ons are on now (live). */
  on(): ReadonlySet<string>;
  /**
   * Run Zhinü commands on a cell (its schematic view folder, relative to the knowledge base) as `actor` (Qixi Q0025,
   * batch 33 n2: Niulang writes a cable's `Cable_Length`): on the open copy when a window has it open (broadcast,
   * undoable, saved as usual), else on the files (`editCellHeadless`). Applied as given: the add-on decides whether an
   * agent's change waits as a proposal (Zhinü D0380). Added by batch 33 n2; optional for older hosts.
   */
  editCell?(designDir: string, commands: CommandCall[], actor: Actor, why: string): Promise<{ open: boolean }>;
  /**
   * Start a walkthrough of the add-on's in one of the connections `among` (the windows that show its item; Niulang
   * 0260), chosen as Zhinü's `view.play` does: the window the asker follows, else the asker's own, else its person's used
   * last. Another person's window never. 0: none of them is the person's. Optional for older hosts.
   */
  play?(asker: string, among: readonly string[], data: { walkthrough: string; step: number; item: string }): { delivered: number };
}

/** An add-on whose assemblies a servo of a live run can turn (Q0066). Both throw in words for a person. */
export interface ArmsAddon {
  /** What an assembly is called and which joints it has; undefined: there is no such assembly. */
  joints(assembly: string): Promise<{ title: string; joints: { id: string; label: string }[] } | undefined>;
  /** Everything the run's thread needs to move these arms, and what it takes on trust in `notes` (inside the plan). */
  plan(arms: { ref: string; arm: ServoArm; /** None for a DC motor. */ data?: ServoData }[]): Promise<ArmsJob>;
}

/**
 * What a simulation of a body found at a point on it, as a sensor's source (Q0071): a value over the run's time, one point
 * where it is steady, and where it is from in words. Throws in words when there is no such result, or an outdated one.
 */
export type ResultAt = (source: Extract<SenseSource, { kind: "result" }>) => Promise<{ t: number[]; y: number[]; words: string; /** With the source's `time`: the °C it starts at and what heats it there, instead of the curve (quick-heat.ts `heatSignal` makes one of it). */ time?: { start: number; heats: ResultHeat[] } }>;

/** Where its simulations have a result now, for a person to choose from. */
export type ResultPlaces = () => Promise<ResultPlace[]>;

export interface HostAddon {
  /** Same shape as Zhinü's built-in manifests; `methods` must all be listed (exact names or "prefix."). */
  manifest: ModuleManifest;
  /**
   * Built once per session over the workspace; one handler per method name in `manifest.methods` and in its
   * `addons`' methods. `host.on()` is which add-ons are on now (live), for a handler whose answer depends on
   * another add-on (Niulang's mate solve runs the fit check only with niulang-zhinu-link on).
   */
  handlers(workspace: string, host?: AddonHost): Record<string, HostAddonHandler>;
  /**
   * Add-ons inside this one (Niulang D0048): their manifests join the registry like any add-on (listed in
   * Settings, turned on and off in the workspace's one `_kb/features.json`), each owning some of the methods
   * `handlers` builds and the tools tagged with its id. They should depend on this add-on. Added by Zhinü D0297.
   */
  addons?: ModuleManifest[];
  /** Agent tools; their `module` is set to `manifest.id` by the session. */
  tools?: ToolDef[];
  /** A section added to the chat agent's system prompt while the add-on is on. */
  prompt?: string;
  /**
   * What this person has open in the add-on's app, for their chat agent's changing context (read on every message,
   * like the unit on the bench, D0070), while the add-on is on. Added by D0259: Niulang's chat said "open a design in
   * Zhinü" with a board on screen (batch 11 item 7).
   */
  context?: (person: string, window?: string) => string | undefined;
  /**
   * What `window` (a connection) has open in the add-on's app, in a few words ("assembly ECC83 in enclosure
   * (`ecc83-in-enclosure`)"), for the same person's other chats (D0290). `context` gets the window too: an add-on
   * should give its view only to the chat of the window that shows it (the person's other windows get it as this).
   */
  window?: (connection: string) => string | undefined;
  /**
   * Where `connection`'s chat is kept (D0316): a folder relative to the workspace (or absolute) for the item its window
   * has open, with the item's id and title. Undefined: nothing open, so the knowledge base's chat. Only asked for a
   * window whose hello `app` is the add-on's `manifest.app`; Zhinü's own windows keep their design's chat (D0057).
   */
  chatHome?: (connection: string) => { dir: string; id: string; label: string } | undefined;
  /** Its assemblies, for the servos of a live run; undefined while the part of it that moves them is off (Q0066). */
  arms?: () => ArmsAddon | undefined;
  /** Its simulations' results as sources for sensors; undefined while the part of it that makes them is off (Q0071). */
  resultAt?: () => ResultAt | undefined;
  resultPlaces?: () => ResultPlaces | undefined;
  /** It calculates something in the background that would be lost if the server stopped now (Q0112). */
  working?: () => boolean;
  /** A connection closed: forget what it showed (D0290). */
  closed?: (connection: string) => void;
  /** The session closed: stop what the add-on started (its worker threads, Qixi Q0054). */
  stop?: () => void | Promise<void>;
  /**
   * The role capability each method needs (D0069), like the session's own methods; unlisted methods need none
   * beyond being connected (reads). Writes should say "edit_design" or "annotate". Added by D0225.
   */
  capabilities?: Record<string, Capability>;
  /**
   * What each method needs of a signed-in person (Q0058), as the session's own table (access/methods.ts): "viewer"
   * looks, "editor" changes designs, "owner" the rest; by its parameters where they matter (a path on the server's
   * disk). Undefined, or no `access` at all: the owner only.
   */
  access?: (method: string, params: unknown) => AccessLevel | undefined;
  /** On from a source checkout (D0138), like the built-in add-ons; default true. */
  onFromSource?: boolean;
}
