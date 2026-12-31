/** Qixi Connect's own folder: what connects it, readable by this account only. */
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { CONNECT_LATER, CONNECT_LINK, type ConnectAi } from "../../../packages/core/src/connect-protocol.ts";

export interface Link {
  qixi: string;
  link: string;
  key: string;
  mcp: string;
  person: string;
  level: "edit" | "look";
  /** Of the AIs that came later (Q0470), those that this Qixi offered last. The others aren't even looked for. */
  more?: ConnectAi[];
}
/** Of what a Qixi says, only what is known here. */
export const laterOnes = (more: unknown): ConnectAi[] => CONNECT_LATER.filter((a) => Array.isArray(more) && more.includes(a));

export function ownFolder(): string {
  // Beside the program there, which setup puts next to it (installed.ts).
  if (process.platform === "win32") return join(process.env["LOCALAPPDATA"] ?? join(homedir(), "AppData\\Local"), "qixi-connect", "data");
  if (process.platform === "darwin") return join(process.env["HOME"] ?? homedir(), "Library/Application Support/qixi-connect/data");
  const config = process.env["XDG_CONFIG_HOME"];
  return join(config?.startsWith("/") ? config : join(process.env["HOME"] ?? "/nonexistent", ".config"), "qixi-connect");
}

/**
 * Where a running one is asked how it is. On Windows a pipe: others on that computer could read what it says (that it runs, and which AIs are there), but
 * only its own person's programs may write, so only those may end it (`stopDoor`), which on Windows no signal can do gently.
 */
const pipe = (dir: string, what: string) => `\\\\.\\pipe\\qixi-connect-${what}-${createHash("sha256").update(dir.toLowerCase()).digest("hex").slice(0, 24)}`;
export const doorOf = (dir: string) => (process.platform === "win32" ? pipe(dir, "door") : join(dir, "door"));
export const stopDoorOf = (dir: string) => (process.platform === "win32" ? pipe(dir, "stop") : undefined);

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

/**
 * The later AIs that the person said yes to at this computer, for the Qixi at this address: a server alone can't have one started (Q0470).
 * In a file of its own, so that a yes in a terminal reaches the one that runs. Codex needs none: the question at pairing names it.
 */
export function saidYes(dir: string, qixi: string, ai: ConnectAi): boolean {
  const y = read(dir, "yes.json") as Partial<Record<string, unknown>> | undefined, to = y && typeof y === "object" && Object.hasOwn(y, qixi) ? y[qixi] : undefined;
  return !CONNECT_LATER.includes(ai) || (Array.isArray(to) && to.includes(ai));
}
export function sayYes(dir: string, qixi: string, ai: ConnectAi): void {
  if (!saidYes(dir, qixi, ai)) write(dir, "yes.json", { ...(read(dir, "yes.json") as object | undefined), [qixi]: [...CONNECT_LATER.filter((a) => saidYes(dir, qixi, a)), ai] });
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
