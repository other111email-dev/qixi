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
  can?: { does: "manage"; kind: AiOwnKind } | { does: "disconnect"; id: string; computer: boolean } | { does: "settings" };
  /** Ready: what the chat's list offers of it. */
  picks?: AiPick[];
}
export interface AiPick { choice: AiChoice; label: string }

const KEYS: Record<AiOwnKind, string> = { gemini: "Gemini", anthropic: "Anthropic", compat: "Your own model" };
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
const and = (l: string[]) => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l.at(-1)}`);

function computerRow(p: AiProgram, c: ConnectMine | undefined): AiRow {
  const there = c?.computers?.find((x) => x.id === p.id), ais = there?.ais.filter((a) => a.state !== "missing") ?? [], ready = ais.filter((a) => a.state === "ready");
  const old = !!c?.old?.includes(p.id), on = `on ${p.name}`, names = (l: typeof ais) => and(l.map((a) => CONNECT_AIS[a.ai]));
  return {
    key: p.id, name: `${ais.length ? names(ready.length ? ready : ais) : "AI"} ${on}`, about: "With your own plan there. Works while that computer is on and awake",
    can: { does: "disconnect", id: p.id, computer: true },
    ...(old ? { state: "Needs a newer Qixi Connect: add it again", is: "warn" as const } : !there ? { state: p.lastSeen ? "Not connected now" : "Not connected yet", is: "warn" as const } : ready.length ? { state: "Ready", is: "ok" as const, picks: ready.map((a) => ({ choice: `connect:${a.ai}` as const, label: `${CONNECT_AIS[a.ai]} ${on}` })) } : { state: ais.length ? "Needs signing in on that computer" : "No AI is installed there", is: "warn" as const }),
  };
}

/** `programs`: undefined while they are asked for, or where there are none to have. */
export function aiRows(mine: AiMine, programs: AiProgram[] | undefined, status: ChatStatus | undefined): AiRow[] {
  const rows: AiRow[] = (programs ?? []).filter((p) => p.computer).map((p) => computerRow(p, mine.connect));
  for (const kind of ["gemini", "anthropic", "compat"] as const) {
    const o = mine.own[kind];
    if (!o) continue;
    rows.push({
      key: `own:${kind}`, name: KEYS[kind], about: `Your own key${kind === "compat" ? ` for ${o.model}` : ""}${kbPrefix() ? ", for the chat in this knowledge base" : ""}`, can: { does: "manage", kind },
      ...(o.over ? { state: `Daily limit reached, again ${aiUntilText({ span: "day", until: o.over })}`, is: "warn" as const } : { ...(o.unchecked ? { state: "Not tried yet" } : { state: "Ready", is: "ok" as const }), picks: [{ choice: `own:${kind}` as const, label: KEYS[kind] }] }),
    });
  }
  for (const p of programs ?? []) if (!p.computer) rows.push({
    key: p.id, name: p.name, about: "Your own coding agent, works in Qixi from its own window", can: { does: "disconnect", id: p.id, computer: false },
    ...(p.lastSeen ? { state: `Connected, last used ${day(p.lastSeen)}`, is: "ok" as const } : { state: "Not connected yet", is: "warn" as const }),
  });
  if (mine.computer) {
    const name = mine.hosted ? "This server's own" : "This computer's own";
    const model = status?.config.model || (status && status.config.provider !== "openai-compatible" ? "" : undefined);
    rows.push({ key: "computer", name, about: "Set in Settings, under Chat and models", can: { does: "settings" }, ...(model === undefined ? { state: "Not set up" } : { state: model ? `Set up: ${model}` : "Set up", is: "ok" as const, picks: [{ choice: "computer" as const, label: model ? `${name}: ${model}` : name }] }) });
  }
  for (const s of mine.server) rows.push({
    key: `server:${s.id}`, name: `Server AI: ${s.name}`, about: `Offered by ${s.by ?? "this Qixi"}`,
    ...(s.use.full ? { state: `${s.use.full.span === "everyone" ? "Used up by everyone" : `${AI_SPAN_NAMES[s.use.full.span]}: limit reached`}, again ${aiUntilText(s.use.full)}`, is: "warn" as const } : { state: "Ready", is: "ok" as const, picks: [{ choice: `server:${s.id}` as const, label: `Server AI: ${s.name}` }] }),
  });
  return rows;
}

/** What the chat's list has: everything that is ready, in the same order. An AI on two computers, and several agents with windows of their own, are one choice each. */
export function readyAis(mine: AiMine, programs: AiProgram[] | undefined, status: ChatStatus | undefined): AiPick[] {
  const list: AiPick[] = [];
  for (const p of aiRows(mine, programs, status).flatMap((r) => r.picks ?? [])) {
    const had = list.find((x) => x.choice === p.choice);
    if (had) had.label += ` or ${p.label.replace(/^.*? on /, "")}`;
    else list.push({ ...p });
  }
  const agents = [...new Set((programs ?? []).filter((p) => !p.computer && p.lastSeen).map((p) => p.name))];
  if (agents.length) list.push({ choice: "program", label: `${and(agents)}, in ${agents.length > 1 ? "their own windows" : "its own window"}` });
  return list;
}
