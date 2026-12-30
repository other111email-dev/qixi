/** "Your AIs" as rows (Qixi Q0300): each AI of a person's with how it is, whatever kind it is. No React here. */
import { AI_SPAN_NAMES, type AiMine, type AiOwnKind, type AiProgram, aiUntilText, type ChatStatus, CONNECT_AIS, type ConnectMine, kbPrefix } from "@zhinu/core";

export interface AiRow {
  key: string;
  name: string;
  about: string;
  state: string;
  /** Good, or something to do or wait for; neither: only said. */
  is?: "ok" | "warn";
  /** What its one button does. */
  can?: { does: "manage"; kind: AiOwnKind } | { does: "disconnect"; id: string; computer: boolean } | { does: "settings" };
}

const KEYS: Record<AiOwnKind, string> = { gemini: "Gemini", anthropic: "Anthropic", compat: "Your own model" };
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
const and = (l: string[]) => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l.at(-1)}`);

function computerRow(p: AiProgram, c: ConnectMine | undefined): AiRow {
  const there = c?.computers?.find((x) => x.id === p.id), ais = there?.ais.filter((a) => a.state !== "missing") ?? [], ready = ais.filter((a) => a.state === "ready");
  const on = `on ${p.name}`, names = (l: typeof ais) => and(l.map((a) => CONNECT_AIS[a.ai]));
  return {
    key: p.id, name: `${ais.length ? names(ready.length ? ready : ais) : "AI"} ${on}`, about: "With your own plan there. Works while that computer is on and awake",
    can: { does: "disconnect", id: p.id, computer: true },
    ...(!there ? { state: p.lastSeen ? "Not connected now" : "Not connected yet", is: "warn" as const } : ready.length ? { state: "Ready", is: "ok" as const } : { state: ais.length ? "Needs signing in on that computer" : "No AI is installed there", is: "warn" as const }),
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
      ...(o.over ? { state: `Daily limit reached, again ${aiUntilText({ span: "day", until: o.over })}`, is: "warn" as const } : o.unchecked ? { state: "Not tried yet" } : { state: "Ready", is: "ok" as const }),
    });
  }
  for (const p of programs ?? []) if (!p.computer) rows.push({
    key: p.id, name: p.name, about: "Your own coding agent, works in Qixi from its own window", can: { does: "disconnect", id: p.id, computer: false },
    ...(p.lastSeen ? { state: `Connected, last used ${day(p.lastSeen)}`, is: "ok" as const } : { state: "Not connected yet", is: "warn" as const }),
  });
  if (mine.computer) {
    const model = status?.config.model || (status && status.config.provider !== "openai-compatible" ? "" : undefined);
    rows.push({ key: "computer", name: mine.hosted ? "This server's own" : "This computer's own", about: "Set in Settings, under Chat and models", can: { does: "settings" }, ...(model === undefined ? { state: "Not set up" } : { state: model ? `Set up: ${model}` : "Set up", is: "ok" as const }) });
  }
  for (const s of mine.server) rows.push({
    key: `server:${s.id}`, name: `Server AI: ${s.name}`, about: `Offered by ${s.by ?? "this Qixi"}`,
    ...(s.use.full ? { state: `${s.use.full.span === "everyone" ? "Used up by everyone" : `${AI_SPAN_NAMES[s.use.full.span]}: limit reached`}, again ${aiUntilText(s.use.full)}`, is: "warn" as const } : { state: "Ready", is: "ok" as const }),
  });
  return rows;
}
