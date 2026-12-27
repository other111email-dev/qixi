/**
 * Live-session client (browser, Node 24, agents). Works with any standard
 * WebSocket implementation passed in, so the core stays portable (D0019).
 */
import type { CellThere } from "./cell-there.ts";
import type { Actor } from "./provenance.ts";
import { type ClientInfo, type Events, type JoinOptions, type Methods, PROTOCOL } from "./protocol.ts";

// Timers exist in every JavaScript host we run on (browsers, Node, workers); declared
// here because the portable packages don't load DOM or Node types (D0019).
declare function setTimeout(fn: () => void, ms: number): unknown;
declare function clearTimeout(id: unknown): void;

/** The parts of the standard WebSocket API we use. */
export interface SocketLike {
  readyState: number;
  send(data: string): void;
  close(): void;
  addEventListener(type: "open" | "close" | "error", fn: () => void): void;
  addEventListener(type: "message", fn: (e: { data: unknown }) => void): void;
}
export type SocketCtor = new (url: string) => SocketLike;

/** Any method table: Zhinü's `Methods`, or it with a host add-on's (e.g. `Methods & NiulangSessionMethods`, D0224). */
export type MethodTable<T> = { [K in keyof T]: { params: unknown; result: unknown } };

/** `T`: the methods this client may call; Zhinü's own by default. Host add-ons' methods are added by the host's types (D0224). */
export interface SessionClient<T extends MethodTable<T> = Methods> {
  call<M extends keyof T & string>(method: M, params: T[M]["params"]): Promise<T[M]["result"]>;
  on<E extends keyof Events>(event: E, fn: (data: Events[E]) => void): () => void;
  hello: Methods["hello"]["result"];
  close(): void;
  /** Resolves when the connection closes. */
  closed: Promise<void>;
}

export class SessionError extends Error {
  /** True when the call never reached the server (the connection was already closed), so it is safe to send again. */
  notSent?: boolean;
  /** The cell that has the name already: nothing was made (Qixi Q0101). */
  there?: CellThere;
}

let callError: ((method: string, message: string, refused: boolean) => void) | undefined;
/** Hear of every call the server refuses or fails, on any connection of this page (batch 43 a4: "Report a problem" offers the last one). One listener. */
export function onCallError(fn: (method: string, message: string, refused: boolean) => void): void {
  callError = fn;
}

const OPEN = 1; // WebSocket.OPEN

/**
 * `client`: what kind of client this is, for the session map (D0078); optional.
 * `join`: which design this connection is on (D0189): follow a window, or name a design.
 */
// Overloads: a call without a type argument gets Zhinü's own client (the first); `connectSession<Methods & X>(…)`
// a host's (the second, D0224); the last repeats the first so `ReturnType<typeof connectSession>` is Zhinü's.
export function connectSession(url: string, actor: Actor, Socket: SocketCtor, timeoutMs?: number, client?: ClientInfo, join?: JoinOptions): Promise<SessionClient>;
export function connectSession<T extends MethodTable<T>>(url: string, actor: Actor, Socket: SocketCtor, timeoutMs?: number, client?: ClientInfo, join?: JoinOptions): Promise<SessionClient<T>>;
export function connectSession(url: string, actor: Actor, Socket: SocketCtor, timeoutMs?: number, client?: ClientInfo, join?: JoinOptions): Promise<SessionClient>;
export function connectSession(url: string, actor: Actor, Socket: SocketCtor, timeoutMs = 5000, client?: ClientInfo, join?: JoinOptions): Promise<SessionClient<never>> {
  return new Promise((resolve, reject) => {
    const ws = new Socket(url);
    let nextId = 1;
    const pending = new Map<number, { method: string; resolve(v: unknown): void; reject(e: Error): void }>();
    const listeners = new Map<string, Set<(d: unknown) => void>>();
    let closedResolve!: () => void;
    const closed = new Promise<void>((r) => (closedResolve = r));
    const timer = setTimeout(() => reject(new SessionError(`Couldn't connect to ${url}`)), timeoutMs);

    const call = (method: string, params: unknown) =>
      new Promise((res, rej) => {
        // A closed (or closing) socket drops what is sent without a word, so the call would wait forever.
        if (ws.readyState !== OPEN) {
          const e = new SessionError("Connection closed");
          e.notSent = true;
          return rej(e);
        }
        const id = nextId++;
        pending.set(id, { method, resolve: res, reject: rej });
        ws.send(JSON.stringify({ id, method, params }));
      });

    ws.addEventListener("message", (e) => {
      const msg = JSON.parse(String(e.data)) as { id?: number; result?: unknown; error?: { message: string; refused?: true; there?: CellThere }; event?: string; data?: unknown };
      if (msg.event) {
        for (const fn of listeners.get(msg.event) ?? []) fn(msg.data);
        return;
      }
      const p = msg.id !== undefined ? pending.get(msg.id) : undefined;
      if (!p) return;
      pending.delete(msg.id!);
      if (msg.error) {
        callError?.(p.method, msg.error.message, msg.error.refused === true || !!msg.error.there); // both by design, not a fault
        p.reject(Object.assign(new SessionError(msg.error.message), msg.error.there ? { there: msg.error.there } : {}));
      } else p.resolve(msg.result);
    });
    ws.addEventListener("close", () => {
      for (const p of pending.values()) p.reject(new SessionError("Connection closed"));
      pending.clear();
      closedResolve();
    });
    ws.addEventListener("error", () => {
      clearTimeout(timer);
      reject(new SessionError(`Couldn't connect to ${url}`));
    });
    ws.addEventListener("open", async () => {
      clearTimeout(timer);
      try {
        const hello = (await call("hello", { protocol: PROTOCOL, actor, ...(client ? { client } : {}), ...(join?.follow ? { follow: join.follow } : {}), ...(join?.cell ?? join?.design ? { cell: join.cell ?? join.design } : {}), ...(join?.scoped ? { scoped: true } : {}) })) as Methods["hello"]["result"];
        resolve({
          call: (m, p) => call(m, p) as never,
          on: (event, fn) => {
            const set = listeners.get(event) ?? new Set();
            set.add(fn as (d: unknown) => void);
            listeners.set(event, set);
            return () => set.delete(fn as (d: unknown) => void);
          },
          hello,
          close: () => ws.close(),
          closed,
        });
      } catch (e) {
        reject(e);
      }
    });
  });
}
