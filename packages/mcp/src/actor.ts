/**
 * Who the bridge's agent is (D0016, hard rule 6). The model comes from `--model` / ZHINU_AGENT_MODEL, else the client's
 * session log, else the agent's own word (`ModelState`, Q0046); with none, the client's own name and version stand in ("claude-code 2.1.330,
 * model not reported"), never "unknown" (batch 17 item 17: features added through `.mcp.json`'s bridge read
 * "[proposed add by unknown …]").
 */
import { type Actor, AS_IT_CALLS_ITSELF, modelReported } from "@zhinu/core";

/**
 * Where the model id came from (batch 38 b5, Q0046), said in `provider` so every record shows it:
 * - `given`: `--model` / ZHINU_AGENT_MODEL, set by the person or the app that started the bridge (Qixi's own chat).
 * - `client-log`: read from the client's own session log for the call (Claude Code's transcript, client-model.ts).
 * - `agent`: said by the agent itself (`say_model`), a claim, labelled as one.
 * - `agent-name`: the same, but only the name it is shown ("Gemini Helium (High)"), no id: `model` says so too.
 */
export type ModelFrom = "given" | "client-log" | "agent" | "agent-name";

export function bridgeActor(o: { model?: string; modelFrom?: ModelFrom; provider?: string; client?: { name?: string; version?: string }; onBehalfOf?: string; session: string }): Actor {
  const name = o.client?.name?.trim() || "mcp-client";
  const client = o.client?.version ? `${name} ${o.client.version}` : name;
  const model = o.model?.trim();
  const from = o.modelFrom ?? "given";
  const given = o.provider?.trim();
  const how = from === "client-log" ? "model from the client's session log" : from === "agent" ? "model said by the agent" : from === "agent-name" ? "model's name said by the agent, no id" : undefined;
  return {
    kind: "agent",
    id: `${name}-${o.session}`,
    model: model ? (from === "agent-name" ? `${model}${AS_IT_CALLS_ITSELF}` : model) : `${client}, model not reported`,
    provider: !model ? given || `${client} (model not reported)` : how ? `${given || client} (${how})` : given || name,
    ...(o.onBehalfOf ? { onBehalfOf: o.onBehalfOf } : {}),
  };
}

/**
 * What the pages call the person at this computer when it has no git user name (`/api/whoami` answers "", and
 * Zhinü's `live.ts` and Niulang's `session.ts` connect as "Guest").
 */
export const UNNAMED_PERSON = "Guest";

/**
 * Who the bridge's agent acts for (batch 40 q3): `--on-behalf-of` / ZHINU_HUMAN, else this computer's git user name
 * (what `/api/whoami` gives the pages), else the person the pages name when there is none ("Guest"). The bridge only
 * talks to a Qixi on this computer, so this is the person whose pages it works beside. It says nothing about
 * verifying or directing anything (D0016, Q0040): it is whose preferences, windows and chats the agent uses.
 * A tester's computer often has no git identity; without this fallback the agent acted for nobody and every tool that
 * reads the person's page style (place_part, place_library_part, drawing) failed.
 */
export function personAtThisComputer(given: string | undefined, gitName: () => string | undefined): string {
  return given?.trim() || gitName()?.trim() || UNNAMED_PERSON;
}

/**
 * The bridge's model id as it becomes known (Q0046): what the person gave wins; else what the client's log says for the
 * latest call (followed when it changes, e.g. `/model`); else what the agent said. Never guessed: none of them, none.
 */
export class ModelState {
  private readonly given?: string;
  private fromLog?: string;
  private said?: { model: string; from: "agent" | "agent-name" };
  constructor(given: string | undefined) {
    this.given = given?.trim() || undefined;
  }
  /** The model and where it came from, or undefined when nothing is known. */
  current(): { model: string; from: ModelFrom } | undefined {
    if (this.given) return { model: this.given, from: "given" };
    if (this.fromLog) return { model: this.fromLog, from: "client-log" };
    if (this.said) return this.said;
    return undefined;
  }
  /**
   * The model read from the client's log for this call (undefined: not found for this call); true when what's recorded
   * changed. Per call, never carried over (fixABV): a call whose line isn't found (a subagent's transcript not looked
   * at, a log written late) is not recorded under the previous call's model, which may be another agent's.
   */
  fromClientLog(m: string | undefined): boolean {
    if (this.given || m === this.fromLog) return false;
    this.fromLog = m;
    return true;
  }
  /** The agent's own word, an id or only a name; true when what's recorded changed (never over a given or logged id, nor a name over an id). */
  saidByAgent(m: string, from: "agent" | "agent-name" = "agent"): boolean {
    if (this.given || this.fromLog || (m === this.said?.model && from === this.said.from) || (from === "agent-name" && this.said?.from === "agent")) return false;
    this.said = { model: m, from };
    return true;
  }
}

/**
 * The bridge's one note when no model id was given (batch 37 s2; batch 36 p1 ran without one, so its library revisions
 * read "claude-code 2.1.325, model not reported"). Encouraged, never refused (Ben, batch 37 X1 answer): every call
 * still runs; the first one's answer carries this note once, so the agent (and the person reading along) can fix it.
 * `take()` gives the note the first time and nothing after, and nothing at all when a model id was given.
 * `remote`: the agent came in over HTTP, where nobody can start the bridge with a model id.
 */
export function modelNotReportedNote(model: string | undefined | (() => string | undefined), client: () => { name?: string; version?: string } | undefined, remote = false): { take(): string | undefined } {
  let given = false;
  return {
    take() {
      if (given || modelReported(typeof model === "function" ? model() : model)) return undefined;
      given = true;
      const c = client();
      const name = c?.name?.trim() || "mcp-client";
      const who = c?.version ? `${name} ${c.version}` : name;
      const say = `call say_model once with your model id, or with the name your program shows you for it ("Gemini Helium (High)") if that is all you know; it is recorded as said by you. Don't guess an id.`;
      if (remote) return `Your changes are recorded as "${who}, model not reported". To have your model on them, ${say} This is said once.`;
      return `Note from the zhinu bridge: no model id was given (--model or ZHINU_AGENT_MODEL), so your changes are recorded as "${who}, model not reported". The call above ran as usual. To record your model, set ZHINU_AGENT_MODEL=<your model id> before starting the client (or pass --model in .mcp.json). Or ${say} This note is shown once.`;
    },
  };
}
