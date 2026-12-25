/** A page whose server went away (D0534): it asks again with growing pauses, and loads itself again once nothing can be lost. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const store = new Map<string, string>();
let reload: ReturnType<typeof vi.fn<() => void>>, assign: ReturnType<typeof vi.fn<(to: string) => void>>, asked: number[], answer: () => Response, on: Record<string, (e?: unknown) => void>;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const load = async () => {
  vi.resetModules();
  const m = await import("./reconnect.ts");
  m.watchTyping(window);
  return m;
};
beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
  store.clear();
  reload = vi.fn();
  assign = vi.fn();
  asked = [];
  on = {};
  answer = () => { throw new TypeError("fetch failed"); };
  const listen = (e: string, f: () => void) => void (on[e] = f);
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
  vi.stubGlobal("window", { addEventListener: listen });
  vi.stubGlobal("document", { addEventListener: listen, visibilityState: "visible" });
  vi.stubGlobal("location", { reload, assign });
  vi.stubGlobal("fetch", async () => (asked.push(Date.now()), answer()));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const gaps = () => asked.slice(1).map((t, i) => (t - asked[i]!) / 1000);

it("asks with growing pauses, not taken in by a proxy's own page, and reloads once when the server is back", async () => {
  const { connectionLost } = await load();
  connectionLost();
  connectionLost();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(gaps()).toEqual([1, 2, 4, 8]);
  answer = () => new Response("<h1>Back soon</h1>", { status: 200, headers: { "content-type": "text/html" } });
  await vi.advanceTimersByTimeAsync(20_000);
  expect(reload).not.toHaveBeenCalled();
  answer = () => json(200, { name: "Ben" });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(reload).toHaveBeenCalledTimes(1);
});

it("keeps what isn't saved first and waits while a person types; the tab's question goes only at the last moment", async () => {
  const { connectionLost, keepOverReload } = await load(), order: string[] = [];
  reload.mockImplementation(() => void order.push("reload"));
  keepOverReload({ keep: () => (order.push("keep"), true), leave: () => void order.push("leave") });
  answer = () => json(200, {});
  connectionLost();
  await vi.advanceTimersByTimeAsync(900);
  on["keydown"]!();
  await vi.advanceTimersByTimeAsync(1000);
  expect(order).toEqual([]);
  await vi.advanceTimersByTimeAsync(1000);
  expect(order[0]).toBe("keep");
  expect(order.slice(-2)).toEqual(["leave", "reload"]);
  expect(order.filter((x) => x === "leave")).toHaveLength(1);
});

it("stays when something was typed in any field, or can't be kept, until the person reloads", async () => {
  const field = { closest: () => null }, kept = { closest: () => ({}) };
  answer = () => json(200, {});
  for (const how of ["typed", "popped out", "a page inside", "not kept", "kept"] as const) {
    reload.mockClear();
    store.clear();
    const { connectionLost, keepOverReload, watchTyping } = await load();
    let left = 0;
    keepOverReload({ keep: () => true, leave: () => void left++ });
    if (how === "typed") on["input"]!({ target: field });
    if (how === "kept") on["input"]!({ target: kept });
    if (how === "not kept") keepOverReload({ keep: () => false });
    const its: Record<string, (e?: unknown) => void> = {}, win = { addEventListener: (e: string, f: () => void) => void (its[e] = f), document: { activeElement: { tagName: "IFRAME" } } } as never;
    watchTyping(win);
    if (how === "popped out") its["input"]!({ target: field });
    if (how === "a page inside") its["blur"]!();
    connectionLost();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(reload, how).toHaveBeenCalledTimes(how === "kept" ? 1 : 0);
    // The question before the tab is closed is still there.
    expect(left, how).toBe(how === "kept" ? 1 : 0);
  }
});

it("the button: Connection lost again when Qixi went away meanwhile, else it reloads", async () => {
  const m = await load();
  answer = () => json(200, {});
  on["input"]!({ target: { closest: () => null } });
  m.connectionLost();
  await vi.advanceTimersByTimeAsync(2000);
  expect(m.lostNow()!.words).toBe(m.BACK);
  const { run } = m.lostNow()!.button!;
  answer = () => { throw new TypeError("fetch failed"); };
  run();
  await vi.advanceTimersByTimeAsync(10);
  expect(m.lostNow()).toEqual({ words: m.LOST });
  answer = () => json(200, {});
  await vi.advanceTimersByTimeAsync(5000);
  expect(reload).not.toHaveBeenCalled();
  m.lostNow()!.button!.run();
  await vi.advanceTimersByTimeAsync(10);
  expect(reload).toHaveBeenCalledTimes(1);
});

it("signed out meanwhile: to the sign-in page", async () => {
  const { connectionLost } = await load();
  answer = () => json(403, { refused: true, signIn: true });
  connectionLost();
  await vi.advanceTimersByTimeAsync(1000);
  expect(assign).toHaveBeenCalledWith("/sign-in");
  expect(reload).not.toHaveBeenCalled();
});

it("a server that takes the page and drops it again isn't asked every second", async () => {
  answer = () => json(200, {});
  const waits: number[] = [];
  for (let i = 0; i < 4; i++) {
    const { connectionLost } = await load(), from = Date.now(), n = reload.mock.calls.length;
    connectionLost();
    while (reload.mock.calls.length === n) await vi.advanceTimersByTimeAsync(500);
    waits.push(Math.round((Date.now() - from) / 1000));
  }
  expect(waits).toEqual([1, 2, 4, 8]);
});

it("popped-out windows hold the page, which would close them; it goes when the last one is closed, or on Reload", async () => {
  answer = () => json(200, {});
  for (const how of ["closed", "typed, then closed", "Reload"] as const) {
    reload.mockClear();
    store.clear();
    const m = await load(), { popoutWindows } = await import("./shell/popout-windows.ts");
    const a = { addEventListener: () => undefined } as never, b = { addEventListener: () => undefined } as never;
    popoutWindows.add(a);
    popoutWindows.add(b);
    m.connectionLost();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(reload, how).not.toHaveBeenCalled();
    expect(m.lostNow()!.words).toBe(m.BACK_POPPED);
    if (how === "Reload") m.lostNow()!.button!.run();
    else {
      popoutWindows.remove(a);
      await vi.advanceTimersByTimeAsync(5000);
      expect(reload, how).not.toHaveBeenCalled();
      if (how === "typed, then closed") on["input"]!({ target: { closest: () => null } });
      popoutWindows.remove(b);
    }
    await vi.advanceTimersByTimeAsync(5000);
    expect(reload, how).toHaveBeenCalledTimes(how === "typed, then closed" ? 0 : 1);
    if (how === "typed, then closed") expect(m.lostNow()!.words).toBe(m.BACK);
  }
});
