/** Qixi Connect's own folder: what connects it, readable by this account only. */
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONNECT_LATER, CONNECT_LINK, CONNECT_SWITCHED, CONNECT_YES, type ConnectAi } from "../../../packages/core/src/connect-protocol.ts";

export interface Link {
  qixi: string;
  link: string;
  key: string;
  mcp: string;
  person: string;
  level: "edit" | "look";
  /** Of the AIs that came later (Q0470), those that this Qixi offered last. The others aren't even looked for. */
  more?: ConnectAi[];
  /** Those that its person turned off in Qixi (Q0571), as last heard. */
  off?: ConnectAi[];
}
/** Of what a Qixi says, only what is known here. */
export const laterOnes = (more: unknown): ConnectAi[] => CONNECT_LATER.filter((a) => Array.isArray(more) && more.includes(a));
export const offOnes = (off: unknown): ConnectAi[] => CONNECT_SWITCHED.filter((a) => Array.isArray(off) && off.includes(a));

export function ownFolder(): string {
  const config = process.env["XDG_CONFIG_HOME"];
  return join(config?.startsWith("/") ? config : join(process.env["HOME"] ?? "/nonexistent", ".config"), "qixi-connect");
}

/** An address the secrets may go to: HTTPS, or this same computer. */
export function safeAddress(address: string): URL | undefined {
  try {
    const u = new URL(address);
    if (u.username || u.password || u.search || u.hash) return undefined;
    return u.protocol === "https:" || (u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)) ? u : undefined;
  } catch {
    return undefined;
  }
}
/** The same from what a person pasted, in the one form that is shown and used: where it is, and plain names after it. */
export function pastedAddress(address: string): string | undefined {
  const u = safeAddress(address);
  return u && /^(\/[\w.~-]+)*\/?$/.test(u.pathname) ? u.origin + u.pathname.replace(/\/$/, "") : undefined;
}
/** The key goes only where the link came from. */
export const sameQixi = (qixi: string, mcp: string) => {
  const a = safeAddress(qixi), b = safeAddress(mcp);
  return !!a && !!b && a.origin === b.origin;
};

function write(dir: string, name: string, what: unknown) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const p = join(dir, name);
  writeFileSync(`${p}.new`, JSON.stringify(what), { mode: 0o600 });
  renameSync(`${p}.new`, p);
}
function read(dir: string, name: string): unknown {
  try {
    return JSON.parse(readFileSync(join(dir, name), "utf8"));
  } catch {
    return undefined;
  }
}

export const saveLink = (dir: string, l: Link) => write(dir, "link.json", l);
/** Forgets the connection, but only this one: another may have taken its place meanwhile. */
export function forgetLink(dir: string, link: string): void {
  if ((read(dir, "link.json") as Link | undefined)?.link === link) rmSync(join(dir, "link.json"), { force: true });
}
export function loadLink(dir: string): Link | undefined {
  const l = read(dir, "link.json") as Link | undefined;
  return l && CONNECT_LINK.test(l.link) && typeof l.key === "string" && l.key && sameQixi(l.qixi, l.mcp) ? l : undefined;
}

/** One Qixi, whichever of its knowledge bases the line came from: whoever runs it is the same. */
export const sameServer = (a: string, b: string): boolean => a.replace(/\/k\/[^/]+$/, "") === b.replace(/\/k\/[^/]+$/, "");
/**
 * Those of `CONNECT_YES` that the person said yes to at this computer, for the Qixi at this address: a server alone can't have one started
 * (Q0470, Q0571). In a file of its own, so that a yes in a terminal reaches the one that runs, and a new connection or an update keeps it.
 * Codex needs none: the question at pairing names it.
 */
export function saidYes(dir: string, qixi: string, ai: ConnectAi): boolean {
  return !CONNECT_YES.includes(ai) || Object.entries(yesses(dir)).some(([to, ais]) => sameServer(to, qixi) && Array.isArray(ais) && ais.includes(ai));
}
export function sayYes(dir: string, qixi: string, ai: ConnectAi): void {
  if (!saidYes(dir, qixi, ai)) write(dir, "yes.json", { ...yesses(dir), [qixi]: [...CONNECT_YES.filter((a) => saidYes(dir, qixi, a)), ai] });
}
/** Takes it back. */
export function sayNo(dir: string, qixi: string, ai: ConnectAi): void {
  if (saidYes(dir, qixi, ai)) write(dir, "yes.json", Object.fromEntries(Object.entries(yesses(dir)).map(([to, ais]) => [to, sameServer(to, qixi) && Array.isArray(ais) ? ais.filter((a) => a !== ai) : ais])));
}
function yesses(dir: string): Record<string, unknown> {
  const y = read(dir, "yes.json");
  return y && typeof y === "object" && !Array.isArray(y) ? (y as Record<string, unknown>) : {};
}

/**
 * Conversations begun here. The server names the one to go on with, and only these are taken: any other could be one the
 * person had with Codex themself.
 */
export const CONVERSATION = /^[a-z0-9][\w-]{5,99}$/i;
export function knowsConversation(dir: string, id: string): boolean {
  return CONVERSATION.test(id) && conversations(dir).includes(id);
}
export function rememberConversation(dir: string, id: string) {
  const all = conversations(dir);
  if (!all.includes(id)) write(dir, "conversations.json", [...all, id].slice(-1000));
}
function conversations(dir: string): string[] {
  const all = read(dir, "conversations.json");
  return Array.isArray(all) ? all.filter((x) => typeof x === "string") : [];
}
