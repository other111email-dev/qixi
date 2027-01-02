/**
 * A live-session connection plus a local copy of the open cell, kept in
 * sync with the server's patches. Gives the tools their ToolContext.
 */
import type { Actor, Project, SessionClient } from "@zhinu/core";
import { applyPatches, enablePatches } from "immer";
import type { ToolContext } from "./tools.ts";

enablePatches();

export class SessionLink implements ToolContext {
  private client?: SessionClient;
  private connecting?: Promise<SessionClient>;
  private current?: Project;
  designId?: string;
  private connect: () => Promise<SessionClient>;
  /** The tools may start programs of this computer themselves (tools.ts). */
  get programs(): boolean {
    return this.mayPrograms();
  }
  private readonly mayPrograms: () => boolean;
  /** Who the agent on this connection is, where its host says so (Qixi Q0592). */
  readonly me?: () => Actor;

  /** `connect` opens the session connection (called lazily, again after it drops). */
  constructor(connect: () => Promise<SessionClient>, o: { programs?: boolean | (() => boolean); me?: () => Actor } = {}) {
    this.connect = connect;
    if (o.me) this.me = o.me;
    const p = o.programs ?? true;
    this.mayPrograms = typeof p === "function" ? p : () => p;
  }

  async get(): Promise<SessionClient> {
    if (this.client) return this.client;
    this.connecting ??= (async () => {
      let c: SessionClient;
      try {
        c = await this.connect();
      } catch (e) {
        this.connecting = undefined;
        throw e;
      }
      // A failed reload (the connection closing meanwhile) must not become an unhandled rejection, which ends the MCP bridge's process.
      c.on("opened", () => void this.reload().catch(() => undefined));
      c.on("txn", (t) => {
        if (this.current) this.current = applyPatches(this.current, t.patches);
      });
      void c.closed.then(() => {
        // Only this connection's: a newer one may already be in place.
        if (this.client !== c && this.client !== undefined) return;
        this.client = undefined;
        this.connecting = undefined;
      });
      this.client = c;
      await this.reload();
      return c;
    })();
    return this.connecting;
  }

  /**
   * A call on the live session. If the connection had already closed (Zhinü's
   * dev server restarting, a socket that dropped between two tool calls), it
   * reconnects and sends it once more: the server never saw the first try. A
   * call the connection closed under is not repeated (it may have taken
   * effect); the next call reconnects.
   */
  call: ToolContext["call"] = async (method, params) => {
    const c = await this.get();
    try {
      return await c.call(method, params);
    } catch (e) {
      if (!(e as { notSent?: boolean }).notSent) {
        if ((e as Error).message === "Connection closed") throw new Error(`The connection to Zhinü closed while ${method} ran (it reconnects by itself on the next call). Check whether it took effect before repeating it.`);
        throw e;
      }
      if (this.client === c) {
        this.client = undefined;
        this.connecting = undefined;
      }
      return (await this.get()).call(method, params);
    }
  };

  async project() {
    await this.get();
    if (!this.current) await this.reload(true); // one may be open now, or Qixi says why this agent has none (Q0250)
    return this.current;
  }

  async reload(why = false) {
    if (!this.client) return;
    const st = await this.client.call("state.get", why ? { why } : {});
    this.current = st?.project;
    this.designId = st?.designId;
  }

  close() {
    this.client?.close();
  }
}
