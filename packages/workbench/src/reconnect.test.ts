/** A page whose server went away (D0534): it asks again with growing pauses, and loads itself again once nothing can be lost. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const store = new Map<string, string>();
let reload: ReturnType<typeof vi.fn<() => void>>, assign: ReturnType<typeof vi.fn<(to: string) => void>>, asked: number[], answer: () => Response, on: Record<string, () => void>;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const load = async () => {
  vi.resetModules();
  return import("./reconnect.ts");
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

it("keeps what isn't saved first, waits while a person types, and stays when it can't be kept", async () => {
  const { connectionLost, keepOverReload } = await load(), order: string[] = [];
  reload.mockImplementation(() => void order.push("reload"));
  keepOverReload(() => (order.push("keep"), true));
  answer = () => json(200, {});
  connectionLost();
  await vi.advanceTimersByTimeAsync(900);
  on["keydown"]!();
  await vi.advanceTimersByTimeAsync(1000);
  expect(order).toEqual([]);
  await vi.advanceTimersByTimeAsync(1000);
  expect(order).toEqual(["keep", "reload"]);

  const two = await load();
  two.keepOverReload(() => false);
  two.connectionLost();
  await vi.advanceTimersByTimeAsync(120_000);
  expect(order).toEqual(["keep", "reload"]);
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
