/**
 * What a page asks about who may come in (Q0144), asked of the front and not of a knowledge base's process: `/api/access`, POST
 * `{ method, params, kb }`. The methods are the session's own (`access.*`, `ai.program…`, `backups.*`), with the same handlers and the same rights as on a
 * server with one knowledge base. Their answers have links and keys in them that open everything the person is in.
 *
 * Only for a browser that is signed in, from a page of this Qixi. "Owner" is the server's here: that a page shows somebody's own knowledge base
 * gives them nothing.
 */
import type { IncomingMessage } from "node:http";
import { accessAllows, accessRefusal, AccessRefusal, isFrontMethod } from "@zhinu/core";
import { accessHandlers } from "@zhinu/server/access-handlers";
import { backupHandlers } from "@zhinu/server/backups";
import { type Access, type Gate } from "@zhinu/server/gate";
import { METHOD_ACCESS } from "@zhinu/server/methods";
import { programHandlers } from "@zhinu/server/ai-programs";
import { type SafetyHost, safetyHandlers } from "@zhinu/server/safety";

export const ACCESS_PATH = "/api/access";
/** Characters: a report may bring an answer and a question along (Q0420); all else is short. */
const BODY_MAX = 100_000, BODY_MS = 10_000;

export interface AccessApiOptions {
  gate: Gate;
  origin: string;
  /** The devices with a connection open now, in any knowledge base. */
  connected(): Set<string>;
  /** Where a program of theirs connects for that knowledge base: "/k/<id>", or "" for the shared one and for one they aren't in. */
  prefix(kb: string, device: string): string;
  /** What `safety.*` and `report.*` need (Q0420), for whoever asks from that knowledge base. */
  safety(kb: string, device: string): SafetyHost;
  /** Somebody may have come, gone or changed. */
  changed(): void;
}
export interface Said {
  status: number;
  body: { result: unknown } | { error: string };
}

type Asked = { method?: unknown; params?: unknown; kb?: unknown };
export async function askAccess(o: AccessApiOptions, req: IncomingMessage, access: Access): Promise<Said | undefined> {
  const no = (status: number, error: string): Said => ({ status, body: { error } });
  if (req.method !== "POST") return no(405, "Ask with POST");
  if (req.headers.origin !== o.origin || !/^application\/json\b/.test(req.headers["content-type"] ?? "")) return no(403, "Only a page of this Qixi can ask that");
  let text = "";
  const late = setTimeout(() => req.destroy(), BODY_MS);
  try {
    for await (const c of req.iterator({ destroyOnReturn: false })) if ((text += c).length > BODY_MAX) return no(413, "Too long");
  } catch {
    return undefined; // the caller went
  } finally {
    clearTimeout(late);
  }
  let a: Asked | null = null;
  try {
    a = JSON.parse(text) as Asked | null;
  } catch {
    /* said below */
  }
  if (!a || typeof a !== "object" || typeof a.method !== "string" || !isFrontMethod(a.method)) return no(400, "Qixi doesn't know that question");
  // As of now, not of when the question began.
  const { gate } = o, now = gate.standing(access), method = a.method;
  if (!now?.person || access.via !== "device") return no(403, "Sign in first");
  const needs = METHOD_ACCESS[method];
  if (!accessAllows(now.level, needs)) return no(409, accessRefusal(now.level, needs));
  const c = { actor: { kind: "human" as const, id: now.person }, access };
  const host = { gate: () => gate, standing: () => gate.standing(access), connected: o.connected, prefix: o.prefix(typeof a.kb === "string" ? a.kb : "", access.device!) };
  const handlers = { ...accessHandlers(host), ...programHandlers(host), ...backupHandlers(host), ...safetyHandlers(() => o.safety(typeof a.kb === "string" ? a.kb : "", access.device!)) } as unknown as Record<string, (p: unknown, c: unknown) => unknown>;
  try {
    const result = await handlers[method]!(a.params && typeof a.params === "object" ? a.params : {}, c);
    return { status: 200, body: { result: result ?? null } };
  } catch (e) {
    const m = (e as Error).message;
    if (!(e instanceof AccessRefusal) && ("code" in (e as object) || /(^|[\s("'])\/\w/.test(m))) {
      console.error(`Qixi: ${method}: ${m}`);
      return no(500, "That didn't work. Whoever runs this server finds why in Qixi's log");
    }
    return no(409, m);
  } finally {
    o.changed();
  }
}
