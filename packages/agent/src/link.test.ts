/**
 * SessionLink reconnects by itself (overnight batch item 12, 2026-11-20).
 * A fake WebSocket lets the test close the connection without delivering the
 * close event yet: before the fix, a call then was sent into a closed socket
 * and waited forever.
 */
import { connectSession } from "@zhinu/core";
import { expect, it } from "vitest";
import { SessionLink } from "./link.ts";

const sockets: FakeSocket[] = [];
class FakeSocket {
  readyState = 0;
  private fns = new Map<string, ((e?: unknown) => void)[]>();
  constructor(_url: string) {
    sockets.push(this);
    setTimeout(() => {
      this.readyState = 1;
      this.emit("open");
    }, 0);
  }
  addEventListener(type: string, fn: (e?: unknown) => void) {
    this.fns.set(type, [...(this.fns.get(type) ?? []), fn]);
  }
  emit(type: string, e?: unknown) {
    for (const fn of this.fns.get(type) ?? []) fn(e);
  }
  send(data: string) {
    if (this.readyState !== 1) return; // what a real closed WebSocket does: drops it
    const { id, method } = JSON.parse(data) as { id: number; method: string };
    const result = method === "hello" ? { protocol: 1, server: "fake" } : method === "state.get" ? { project: undefined } : { echo: method, socket: sockets.indexOf(this) };
    setTimeout(() => this.emit("message", { data: JSON.stringify({ id, result }) }), 0);
  }
  close() {
    this.readyState = 3;
    setTimeout(() => this.emit("close"), 0);
  }
}

const link = () => new SessionLink(() => connectSession("ws://fake/rpc", { kind: "agent", id: "t", model: "test-model", provider: "vitest (not an AI)" }, FakeSocket as never, 1000));
const within = <T>(p: Promise<T>) => Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error("the call never settled")), 2000))]);

it("a call on a connection that has closed (close event not seen yet) reconnects and goes through", async () => {
  sockets.length = 0;
  const l = link();
  expect(await l.call("design.list" as never, {} as never)).toMatchObject({ socket: 0 });
  sockets[0]!.readyState = 3; // closed; the event comes later
  expect(await within(l.call("design.list" as never, {} as never))).toMatchObject({ socket: 1 });
});

it("after the close event, the next call reconnects", async () => {
  sockets.length = 0;
  const l = link();
  await l.call("design.list" as never, {} as never);
  sockets[0]!.close();
  await new Promise((r) => setTimeout(r, 10));
  expect(await within(l.call("design.list" as never, {} as never))).toMatchObject({ socket: 1 });
});
