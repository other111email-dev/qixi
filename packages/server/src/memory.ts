/**
 * An in-process connection to the session: the same protocol as a WebSocket,
 * without the network. The built-in chat agent joins the session this way,
 * so it goes through exactly the same checks as any other client.
 */
import type { SocketCtor, SocketLike } from "@zhinu/core";

/** What the Session needs from a server-side socket (a `ws` WebSocket fits). */
export interface ServerSocket {
  readonly readyState: number;
  readonly OPEN: number;
  send(data: string): void;
  /** End the connection (a device signed out, Q0058). */
  close?(): void;
  on(type: "message", fn: (raw: unknown) => void): void;
  on(type: "close", fn: () => void): void;
}

/** A socket constructor for connectSession; each `new` hands the server end to `accept`. */
export function memorySocket(accept: (server: ServerSocket) => void): SocketCtor {
  return class implements SocketLike {
    readyState = 0;
    private fns = new Map<string, ((e?: unknown) => void)[]>();
    private serverFns = new Map<string, ((e?: unknown) => void)[]>();

    constructor(_url: string) {
      const self = this;
      const fire = (m: Map<string, ((e?: unknown) => void)[]>, type: string, e?: unknown) => {
        for (const fn of m.get(type) ?? []) fn(e);
      };
      const server: ServerSocket = {
        get readyState() {
          return self.readyState;
        },
        OPEN: 1,
        send: (data) => queueMicrotask(() => fire(this.fns, "message", { data })),
        close: () => self.close(),
        on: (type: string, fn: (e?: unknown) => void) => this.serverFns.set(type, [...(this.serverFns.get(type) ?? []), fn]),
      };
      this.fireServer = (type, e) => fire(this.serverFns, type, e);
      this.fireClient = (type, e) => fire(this.fns, type, e);
      queueMicrotask(() => {
        accept(server);
        this.readyState = 1;
        this.fireClient("open");
      });
    }
    private fireServer: (type: string, e?: unknown) => void;
    private fireClient: (type: string, e?: unknown) => void;

    send(data: string) {
      queueMicrotask(() => this.fireServer("message", data));
    }
    close() {
      if (this.readyState === 3) return;
      this.readyState = 3;
      queueMicrotask(() => {
        this.fireServer("close");
        this.fireClient("close");
      });
    }
    addEventListener(type: string, fn: (e: never) => void) {
      this.fns.set(type, [...(this.fns.get(type) ?? []), fn as (e?: unknown) => void]);
    }
  };
}
