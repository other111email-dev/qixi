/** What a notification says (Q0260): little, as it stands on a lock screen. Names only where the person wants them. */
import type { NoticeKind } from "@zhinu/core";

/** Something happened that a person may want to hear of, as whoever knows it says it. */
export interface NoticeFact {
  /** The person's id in the server's list. */
  person: string;
  kind: NoticeKind;
  /** `report`: something was reported to the server admins (Q0420). It goes with "called", so a browser needs no new choice. */
  /** `ok`: the person's own agent waits for an OK that is given in Your account (Q0420). */
  what?: "drawing" | "failed" | "agent" | "report" | "ok";
  /** The AI's name. */
  ai?: string;
  /** Shown only with names on. */
  cell?: string;
  who?: string;
  /** Who calls, the same for their agents: each may make only some calls. Never shown. */
  from?: string;
  /** Where a tap leads. */
  chat?: string;
  room?: string;
}

const line = (s: unknown, most: number): string => {
  const t = typeof s === "string" ? s.normalize("NFC").replace(/[\p{C}\p{Z}]+/gu, " ").trim() : "";
  return [...t].slice(0, most).join("");
};
/** The tools that put something on a sheet or a board. */
const DRAWS = /(^|__)(draw_\w+|sketch\w*|place_\w+|connect\w*|add_net_wires|bus_breakout|expand_sketch|create_library_symbol)$/;
export const drew = (tools: readonly string[]): boolean => tools.some((t) => DRAWS.test(t));

export function noticeWords(f: NoticeFact, names: boolean): { title: string; body: string } {
  const who = (names && line(f.who, 60)) || "Somebody", cell = names ? line(f.cell, 80) : "";
  const title = f.what === "report" ? `${who} reported something: see Settings, Reports`
    : f.what === "ok" ? "Your agent needs your OK: see Your account"
    : f.kind === "called" ? `${who} calls you in a room`
    : f.kind === "asks" ? (f.what === "agent" ? `${who} calls your agent: it waits for your yes` : `${line(f.ai, 40) || "Your AI"} asks you something`)
    : f.what === "drawing" ? "Your drawing is ready" : f.what === "failed" ? "Your answer isn't finished" : "Your answer is ready";
  return { title, body: cell };
}

const ID = /^[\w.:#-]{1,100}$/;
/** Made by somebody else's writing in a room, not by the person's own AI. */
export const isCall = (f: NoticeFact): boolean => f.kind === "called" || f.what === "agent";

/** The page a tap opens: `kb` is a knowledge base's id on a server with several. */
export function noticeOpens(f: NoticeFact, kb?: string): string {
  if (f.what === "report") return `${kb ? `/k/${kb}` : ""}/?settings=reports`;
  if (f.what === "ok") return `${kb ? `/k/${kb}` : ""}/?settings=account`;
  const q = typeof f.room === "string" && ID.test(f.room) ? `?room=${encodeURIComponent(f.room)}` : typeof f.chat === "string" && ID.test(f.chat) ? `?chat=${encodeURIComponent(f.chat)}` : "";
  return `${kb ? `/k/${kb}` : ""}/${q}`;
}
