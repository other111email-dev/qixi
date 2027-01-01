import { describe, expect, it } from "vitest";
import { READ_CACHE_MAX, wrapCalls } from "./calls.ts";

/** A fake session client: counts what is sent, answers each call with its count, fires events on demand. */
function fake() {
  const sent: { method: string; params: unknown }[] = [];
  const fns = new Map<string, Set<(d: unknown) => void>>();
  let close!: () => void;
  const closed = new Promise<void>((r) => (close = r));
  const fail = new Set<string>();
  const client = {
    call: async (method: string, params: unknown) => {
      sent.push({ method, params });
      await Promise.resolve();
      if (fail.has(method)) throw new Error(`${method} failed`);
      return { n: sent.length, method };
    },
    on: (e: string, fn: (d: unknown) => void) => {
      const s = fns.get(e) ?? new Set();
      s.add(fn);
      fns.set(e, s);
      return () => s.delete(fn);
    },
    closed,
  };
  const fire = (e: string, d: unknown = {}) => { for (const f of fns.get(e) ?? []) f(d); };
  return { client, sent, fire, close, fail };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("every read once (batch 41 v1)", () => {
  it("answers the same read again from the first answer, and shares one in flight", async () => {
    const f = fake();
    const w = wrapCalls(f.client);
    const a = w.client.call("niulang.measurements.get", { item: "x" });
    const b = w.client.call("niulang.measurements.get", { item: "x" });
    expect(await a).toEqual(await b);
    await w.client.call("niulang.measurements.get", { item: "x" });
    expect(f.sent.map((s) => s.method)).toEqual(["niulang.measurements.get"]);
    // Other params are another read.
    await w.client.call("niulang.measurements.get", { item: "y" });
    expect(f.sent).toHaveLength(2);
  });

  it("keeps the answers when the page only asks who is here and for the shared parts' state (batch 43)", async () => {
    const f = fake();
    const w = wrapCalls(f.client);
    await w.client.call("niulang.items.list", {});
    await w.client.call("people.list", {});
    await w.client.call("libraries.shared", {});
    await w.client.call("niulang.items.list", {});
    expect(f.sent.map((s) => s.method)).toEqual(["niulang.items.list", "people.list", "libraries.shared"]);
  });

  it("keeps the answers when the page asks whether an example is an older copy, and asks that itself each time (batch 49)", async () => {
    const f = fake();
    const w = wrapCalls(f.client);
    await w.client.call("niulang.measurements.get", { item: "x" });
    await w.client.call("examples.newer", { cell: "x" });
    await w.client.call("niulang.measurements.get", { item: "x" });
    await w.client.call("examples.newer", { cell: "x" });
    expect(f.sent.map((s) => s.method)).toEqual(["niulang.measurements.get", "examples.newer", "examples.newer"]);
  });

  it("shares the add-on list only while it is on its way, and not across a change (batch 46)", async () => {
    const f = fake();
    const w = wrapCalls(f.client);
    const read = () => w.client.call("features.list", {});
    const [a, b, c] = await Promise.all([read(), read(), read()]);
    expect([a, b, c]).toEqual([a, a, a]);
    expect(f.sent).toHaveLength(1);
    // Answered: asked again, it is sent again.
    await read();
    expect(f.sent).toHaveLength(2);
    // An add-on switched while one is on its way: the next ask is a new one.
    const early = read();
    f.fire("features", { on: [] });
    const late = read();
    expect(f.sent).toHaveLength(4);
    // The first one's answer doesn't end the sharing of the second.
    await early;
    await late;
    const change = read();
    void w.client.call("features.set", { id: "companion", on: false });
    await Promise.all([change, read()]);
    expect(f.sent.filter((x) => x.method === "features.list")).toHaveLength(6);
    // A failed one isn't shared afterwards.
    f.fail.add("features.list");
    await expect(read()).rejects.toThrow();
    f.fail.clear();
    await read();
  });

  it("keeps the answers when the chat box asks which of the person's own agents are there (batch 58)", async () => {
    const f = fake(), client = wrapCalls(f.client).client;
    await client.call("niulang.measurements.get", { item: "x" });
    await Promise.all([client.call("rooms.own.programs", {}), client.call("rooms.own.programs", {})]);
    await client.call("niulang.measurements.get", { item: "x" });
    expect(f.sent.filter((x) => x.method === "niulang.measurements.get")).toHaveLength(1);
    expect(f.sent.filter((x) => x.method === "rooms.own.programs")).toHaveLength(1);
  });

  it("asks again after any change: a kbChanged or kbInk event, or a change this page sends", async () => {
    const f = fake();
    const w = wrapCalls(f.client);
    const read = () => w.client.call("niulang.sketch.list", { item: "x" });
    await read();
    f.fire("kbChanged", { paths: ["a"], items: { created: [], removed: [] } });
    await read();
    f.fire("kbInk", { by: "Ben" });
    await read();
    await w.client.call("niulang.feature.edit", { feature: "f" });
    await read();
    expect(f.sent.map((s) => s.method)).toEqual(["niulang.sketch.list", "niulang.sketch.list", "niulang.sketch.list", "niulang.feature.edit", "niulang.sketch.list"]);
    // Calls that change nothing (view.set, prefs) leave it.
    await w.client.call("niulang.view.set", { item: "x" });
    await read();
    expect(f.sent.filter((s) => s.method === "niulang.sketch.list")).toHaveLength(4);
  });

  it("never keeps a read that a change overtook, nor one that failed", async () => {
    const f = fake();
    const w = wrapCalls(f.client);
    const p = w.client.call("niulang.open", { item: "x" });
    f.fire("kbChanged", { paths: ["x"], items: { created: [], removed: [] } });
    await p;
    await w.client.call("niulang.open", { item: "x" });
    expect(f.sent).toHaveLength(2);
    f.fail.add("niulang.fit.check");
    await expect(w.client.call("niulang.fit.check", { assembly: "a" })).rejects.toThrow(/failed/);
    f.fail.clear();
    await w.client.call("niulang.fit.check", { assembly: "a" });
    expect(f.sent.filter((s) => s.method === "niulang.fit.check")).toHaveLength(2);
  });

  it("forgets everything when the connection closes", async () => {
    const f = fake();
    const w = wrapCalls(f.client);
    await w.client.call("niulang.items.list", {});
    f.close();
    await tick();
    expect(w.cacheSize().now).toBe(0);
  });

  it("stays within its bound, dropping the oldest first", async () => {
    const f = fake();
    const w = wrapCalls(f.client);
    for (let i = 0; i < READ_CACHE_MAX + 20; i++) await w.client.call("niulang.open", { item: `c${i}` });
    expect(w.cacheSize()).toEqual({ now: READ_CACHE_MAX, max: READ_CACHE_MAX });
    // The newest are kept, the oldest went.
    await w.client.call("niulang.open", { item: `c${READ_CACHE_MAX + 19}` });
    await w.client.call("niulang.open", { item: "c0" });
    expect(f.sent).toHaveLength(READ_CACHE_MAX + 21);
  });
});

describe("the item first (batch 41 v1, Ben's (a))", () => {
  it("holds side panels' calls until the item is drawn; the item's own calls go at once", async () => {
    const f = fake();
    const w = wrapCalls(f.client);
    w.holdSide();
    const side = w.client.call("niulang.measurements.get", { item: "x" });
    const ink = w.client.call("kb.ink.list", { marks: true });
    await w.client.call("niulang.open", { item: "x" });
    await w.client.call("niulang.items.list", {});
    // The chat's model line is shown from the start, so its status isn't held (a held one read "no model chosen").
    await w.client.call("chat.status", {});
    await tick();
    expect(f.sent.map((s) => s.method)).toEqual(["niulang.open", "niulang.items.list", "chat.status"]);
    w.releaseSide();
    await Promise.all([side, ink]);
    expect(f.sent.map((s) => s.method)).toEqual(["niulang.open", "niulang.items.list", "chat.status", "niulang.measurements.get", "kb.ink.list"]);
    // Released for good: later side calls go at once.
    await w.client.call("niulang.mates.get", { assembly: "a" });
    expect(f.sent).toHaveLength(6);
  });

  it("a key or a click lets them go at once", async () => {
    const f = fake();
    let input!: () => void;
    const w = wrapCalls(f.client, { input: (go) => (input = go) });
    w.holdSide();
    const side = w.client.call("files.list", {});
    await tick();
    expect(f.sent).toEqual([]);
    input();
    await side;
    expect(f.sent.map((s) => s.method)).toEqual(["files.list"]);
  });
});

describe("changes no event tells of (batch 41 ra review)", () => {
  /** A fake whose answers show a board for the cells in `boards` (item.get / niulang.open of a board, an assembly with one). */
  function boardFake(boards: Set<string>) {
    const f = fake();
    const call = f.client.call;
    (f.client as { call: (m: string, p: unknown) => Promise<unknown> }).call = async (method: string, params: unknown) => {
      const r = (await call(method, params)) as Record<string, unknown>;
      const id = (params as { item?: string; assembly?: string }).item ?? (params as { assembly?: string }).assembly;
      if (!id || !boards.has(id)) return r;
      if (method === "niulang.open") return { ...r, kind: "item", item: { board: { outline: [] } } };
      if (method === "niulang.assembly.get") return { ...r, instances: [{ view: { board: { outline: [] } } }] };
      return r;
    };
    return f;
  }

  it("never keeps an answer that shows a board, nor other reads about that cell", async () => {
    const f = boardFake(new Set(["pcb", "asm"]));
    const w = wrapCalls(f.client);
    // Shared while in flight (React's double effects), asked again once answered.
    await Promise.all([w.client.call("niulang.open", { item: "pcb" }), w.client.call("niulang.open", { item: "pcb" })]);
    expect(f.sent.filter((s) => s.method === "niulang.open")).toHaveLength(1);
    await w.client.call("niulang.open", { item: "pcb" });
    expect(f.sent.filter((s) => s.method === "niulang.open")).toHaveLength(2);
    await w.client.call("niulang.assembly.get", { item: "asm" });
    await w.client.call("niulang.fit.check", { assembly: "asm" });
    await w.client.call("niulang.fit.check", { assembly: "asm" });
    expect(f.sent.filter((s) => s.method === "niulang.fit.check")).toHaveLength(2);
    // A cell with no board is still kept.
    await w.client.call("niulang.open", { item: "part" });
    await w.client.call("niulang.open", { item: "part" });
    expect(f.sent.filter((s) => s.method === "niulang.open" && (s.params as { item: string }).item === "part")).toHaveLength(1);
    expect(w.cacheSize().now).toBe(1);
  });

  it("forgets everything when the page is shown again", async () => {
    const f = fake();
    let shown!: () => void;
    const w = wrapCalls(f.client, { shown: (fn) => (shown = fn) });
    await w.client.call("niulang.items.list", {});
    shown();
    await w.client.call("niulang.items.list", {});
    expect(f.sent).toHaveLength(2);
  });

  it("counts the calls not answered yet, held ones too (batch 41 fx6: the browser tests' page signal)", async () => {
    const f = fake();
    const w = wrapCalls(f.client);
    w.holdSide();
    const a = w.client.call("niulang.open", { item: "x" });
    const b = w.client.call("chat.history", {});
    expect(w.inFlight()).toBe(2);
    await a;
    expect(w.inFlight()).toBe(1); // the held one
    w.releaseSide();
    await b;
    await tick();
    expect(w.inFlight()).toBe(0);
    f.fail.add("prefs.get");
    await expect(w.client.call("prefs.get", {})).rejects.toThrow();
    await tick();
    expect(w.inFlight()).toBe(0); // a failed call is answered too
  });
});
