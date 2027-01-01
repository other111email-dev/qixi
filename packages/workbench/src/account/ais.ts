/**
 * "Your AIs" as rows (Qixi Q0300): each AI of a person's with how it is, whatever kind it is; and of these the ready ones, which are
 * what the chat's list has to pick from (Q0370). One place for both, so they can't differ. No React here.
 */
import { AI_SPAN_NAMES, type AiChoice, type AiMine, type AiOwnKind, type AiProgram, aiUntilText, type ChatStatus, CONNECT_AIS, type ConnectMine, kbPrefix } from "@zhinu/core";

export interface AiRow {
  key: string;
  name: string;
  about: string;
  state: string;
  /** Good, or something to do or wait for; neither: only said. */
  is?: "ok" | "warn";
  /** What its one button does. */
  /** A computer's (Q0571): its switch for Antigravity, and why its Qixi Connect has to be updated, in words ("": the row's state says it). */
  computer?: { name: string; antigravity?: "on" | "off" | "asks"; update?: string };
  can?: { does: "manage"; kind: AiOwnKind } | { does: "disconnect"; id: string; computer: boolean } | { does: "settings" };
  /** What the chat's list has of it: to be picked, or (`why`) there but not able to answer now. */
  picks?: AiPick[];
}
export interface AiPick { choice: AiChoice; label: string; why?: string }

const KEYS: Record<AiOwnKind, string> = { gemini: "Gemini", anthropic: "Anthropic", compat: "Your own model" };
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
const and = (l: string[]) => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l.at(-1)}`);

function computerRow(p: AiProgram, mine: AiMine): AiRow {
  const c = mine.connect, there = c?.computers?.find((x) => x.id === p.id), ais = there?.ais.filter((a) => a.state !== "missing") ?? [], ready = ais.filter((a) => a.state === "ready");
  const old = !!c?.old?.includes(p.id), only = there?.notInRooms ?? [], on = `on ${p.name}`, names = (l: typeof ais) => and(l.map((a) => CONNECT_AIS[a.ai]));
  // There, but nothing else is, and it isn't used now.
  const agy = ais.length ? undefined : there?.antigravity === "asks" ? "Antigravity waits for your yes on that computer: press On" : there?.antigravity === "off" ? "Antigravity is turned off" : undefined;
  return {
    key: p.id, name: `${ais.length ? names(ready.length ? ready : ais) : agy ? "Antigravity" : "AI"} ${on}`, about: "With your own plan there. Works while that computer is on and awake",
    can: { does: "disconnect", id: p.id, computer: true },
    // In a browser that is new neither is offered: the server would refuse both.
    ...(!mine.connectNew && (old || only.length || there?.newer || there?.antigravity) ? { computer: {
      name: p.name, ...(there?.antigravity ? { antigravity: there.antigravity } : {}),
      ...(old ? { update: "It is too old and answers nothing" } : only.length ? { update: "" } : there?.newer ? { update: `Its Qixi Connect is an older one. The newer one is needed for: ${there.newer}` } : {}),
    } } : {}),
    picks: ais.map((a) => ({ choice: `connect:${a.ai}` as const, label: `${CONNECT_AIS[a.ai]} ${on}`, ...(a.state === "ready" ? {} : { why: "not signed in there" }) })),
    ...(mine.connectNew ? { state: "Not from this browser yet: it is new", is: "warn" as const }
      : old ? { state: "Needs a newer Qixi Connect", is: "warn" as const }
      : !there ? { state: p.lastSeen ? "Not connected now" : "Not connected yet", is: "warn" as const }
      : only.length ? { state: "Not available: update Connect", is: "warn" as const }
      : ready.length ? { state: "Ready", is: "ok" as const }
      : { state: ais.length ? "Needs signing in on that computer" : agy ?? "No AI is installed there", is: "warn" as const }),
  };
}

/** Why this computer's own AI can't answer, as far as Qixi knows. */
function ownWhy(s: ChatStatus): string | undefined {
  const { provider } = s.config, cc = s.claudeCode;
  if (provider === "claude-code") return cc.checking ? undefined : !cc.installed ? "Claude Code isn't installed there" : !cc.loggedIn ? "Claude Code isn't signed in there" : undefined;
  // Only when nothing is there at all: some answer without a list of models, and some take long for it (`probeOpenAICompat`).
  return provider === "openai-compatible" && !s.local.ok && /fetch failed/i.test(s.local.error ?? "") ? "its model can't be reached now" : undefined;
}
/** Ollama runs these on its own servers (as OLLAMA_CLOUD in the server's goes-to.ts). */
const CLOUD_MODEL = /[:-]cloud$/i;
/** The one in this computer's settings (chat.json), which only its owner may use. On a server "local" is said only of a model that runs there. */
export const ownAiName = (mine: Pick<AiMine, "hosted">, own?: ChatStatus): string =>
  !mine.hosted ? "This computer's own" : own?.config.provider === "openai-compatible" && !CLOUD_MODEL.test(own.config.model) && (!own.config.baseUrl || /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(own.config.baseUrl)) ? "Local AI on server" : "AI on server";
/** Whether the one in this computer's settings was ever set up. */
export const setUpHere = (own: ChatStatus): boolean => !!own.config.model || own.config.provider !== "openai-compatible";
const capital = (t: string) => t[0]!.toUpperCase() + t.slice(1);

/** `programs`: undefined while they are asked for, or where there are none to have. `own`: this computer's own AI (`useOwnStatus`), not the chosen one's. */
export function aiRows(mine: AiMine, programs: AiProgram[] | undefined, own: ChatStatus | undefined): AiRow[] {
  const rows: AiRow[] = (programs ?? []).filter((p) => p.computer).map((p) => computerRow(p, mine));
  for (const kind of ["gemini", "anthropic", "compat"] as const) {
    const o = mine.own[kind];
    if (!o) continue;
    rows.push({
      key: `own:${kind}`, name: KEYS[kind], about: `Your own key${kind === "compat" ? ` for ${o.model}` : ""}${kbPrefix() ? ", for the chat in this knowledge base" : ""}`, can: { does: "manage", kind },
      ...(o.over ? { state: `Daily limit reached, again ${aiUntilText({ span: "day", until: o.over })}`, is: "warn" as const } : o.unchecked ? { state: "Not tried yet" } : { state: "Ready", is: "ok" as const }),
      picks: [{ choice: `own:${kind}`, label: KEYS[kind], ...(o.over ? { why: `daily limit reached, again ${aiUntilText({ span: "day", until: o.over })}` } : {}) }],
    });
  }
  for (const p of programs ?? []) if (!p.computer) rows.push({
    key: p.id, name: `${p.name}, its own window`, about: "Your own coding agent. You chat there, and it works in Qixi", can: { does: "disconnect", id: p.id, computer: false },
    ...(p.lastSeen ? { state: `Connected, last used ${day(p.lastSeen)}`, is: "ok" as const } : { state: "Not connected yet", is: "warn" as const }),
  });
  if (mine.computer) {
    // One that was never set up isn't one of theirs (Ben, 2026-12-30): "Add an AI…" has it.
    const model = own?.config.model, set = !!own && setUpHere(own), why = set ? ownWhy(own) : undefined, name = ownAiName(mine, own);
    // Not known yet, and it is the one in use: said, so that it isn't lost from sight.
    if (!own && mine.choice === "computer") rows.push({ key: "computer", name, about: "Set in Settings, under Chat and models", can: { does: "settings" }, state: "Asking…" });
    if (set) rows.push({
      key: "computer", name, about: "Set in Settings, under Chat and models", can: { does: "settings" },
      state: why ? capital(why) : model ? `Set up: ${model}` : "Set up", is: why ? "warn" as const : "ok" as const, picks: [{ choice: "computer" as const, label: model ? `${name}: ${model}` : name, ...(why ? { why } : {}) }],
    });
  }
  for (const s of mine.server) rows.push({
    key: `server:${s.id}`, name: `Server AI: ${s.name}`, about: `Offered by ${s.by ?? "this Qixi"}`,
    ...(s.use.full ? { state: `${s.use.full.span === "everyone" ? "Used up by everyone" : `${AI_SPAN_NAMES[s.use.full.span]}: limit reached`}, again ${aiUntilText(s.use.full)}`, is: "warn" as const } : { state: "Ready", is: "ok" as const }),
    picks: [{ choice: `server:${s.id}`, label: `Server AI: ${s.name}`, ...(s.use.full ? { why: "used up" } : {}) }],
  });
  return rows;
}

/** The names of a person's agents with windows of their own that have connected, the default one first: Your account names it, and the box fills in its @. */
export const seenAgents = (programs: readonly AiProgram[] | undefined): string[] =>
  [...new Set((programs ?? []).filter((p) => !p.computer && p.lastSeen).map((p) => p.name))].sort((a, b) => a.localeCompare(b));

/** What there is for the chat, in the same order, also what can't answer now (`why`). An AI on two computers, and several agents with windows of their own, are one choice each. */
export function chatAis(mine: AiMine, programs: AiProgram[] | undefined, own: ChatStatus | undefined): AiPick[] {
  const list: AiPick[] = [];
  for (const p of aiRows(mine, programs, own).flatMap((r) => r.picks ?? [])) {
    const at = list.findIndex((x) => x.choice === p.choice), had = list[at];
    if (!had || (had.why && !p.why)) list.splice(at < 0 ? list.length : at, had ? 1 : 0, { ...p });
    else if (!had.why === !p.why) had.label += ` or ${p.label.replace(/^.*? on /, "")}`;
  }
  const agent = seenAgents(programs)[0];
  if (agent !== undefined) list.push({ choice: "program", label: `${agent}, in its own window` });
  return list;
}
/** Whether an agent that connected becomes the chat's choice: only for somebody without any other AI, not while the chosen one just can't answer (a computer that is off, a day used up). */
export const agentTakesChat = (mine: AiMine): boolean =>
  !mine.ready && (mine.choice === "none" || mine.choice === "computer") && !mine.server.length && !mine.connect?.has && !Object.keys(mine.own).length;
/** Of these the chat's list offers the ones that are ready (Q0370). */
export const readyAis = (...a: Parameters<typeof chatAis>): AiPick[] => chatAis(...a).filter((p) => !p.why);
