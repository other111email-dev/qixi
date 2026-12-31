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
/** An open field with half a name in it. */
const half = () => {
  const el: Record<string, unknown> = { tagName: "INPUT", type: "text", value: "half a na", isConnected: true, parentElement: null, ownerDocument: { defaultView: { closed: false } }, getAttribute: (a: string) => (a === "aria-label" ? "Thread title" : null), getRootNode: () => ({}) };
  return Object.assign(el, { closest: (q: string) => (q.includes("data-kept") ? null : el) });
};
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
  const field = half(), kept = { closest: () => ({}) };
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
    const its: Record<string, (e?: unknown) => void> = {}, win = { addEventListener: (e: string, f: () => void) => void (its[e] = f), document: { activeElement: { tagName: "IFRAME", isConnected: true } } } as never;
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

it("asks whether the line is alive when the network is back and when the page is looked at, until it is told to stop", async () => {
  const m = await load(), asked: string[] = [];
  vi.stubGlobal("window", { ...window, removeEventListener: (e: string) => void delete on[e] });
  vi.stubGlobal("document", { ...document, removeEventListener: (e: string) => void delete on[e] });
  const stop = m.watchLine({ beat: () => ({ now: () => void asked.push("now"), stop: () => void asked.push("stop") }) });
  on["online"]!();
  on["visibilitychange"]!();
  expect(asked).toEqual(["now", "now"]);
  stop();
  expect(asked.at(-1)).toBe("stop");
  expect(on["online"] ?? on["visibilitychange"]).toBeUndefined();
  expect(() => m.watchLine({})()).not.toThrow(); // the engine in the page has no line
});

it("waits while a button or a finger is down: a stroke, a drag", async () => {
  const { connectionLost } = await load();
  answer = () => json(200, {});
  on["pointerdown"]!({ buttons: 1 });
  connectionLost();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(reload).not.toHaveBeenCalled();
  on["pointerup"]!({ buttons: 0 });
  await vi.advanceTimersByTimeAsync(2000);
  expect(reload).toHaveBeenCalledTimes(1);
});

/** Lines of one page, in the test's hands. */
const lines = (m: { watchLine: typeof import("./reconnect.ts").watchLine }, n: number) => Array.from({ length: n }, () => {
  let tell!: (is: boolean) => void;
  m.watchLine({ beat: (f) => ((tell = f!), { now: () => undefined, stop: () => undefined }) });
  return tell;
});

it("a silent line is said, with a way to load again, and nothing reloads by itself; heard again, it says nothing", async () => {
  const m = await load(), [tell] = lines(m, 1);
  answer = () => json(200, {});
  tell!(true);
  expect(m.lineSays()!.words).toBe(m.SILENT);
  expect(m.lostNow()).toBeUndefined(); // the chat and the rest go on
  await vi.advanceTimersByTimeAsync(300_000);
  expect(reload).not.toHaveBeenCalled();
  m.lineSays()!.button!.run();
  await vi.advanceTimersByTimeAsync(10);
  expect(reload).toHaveBeenCalledTimes(1);
  tell!(false);
  expect(m.lineSays()).toBeUndefined();
});

it("Load again with no network: the page stays, says so, and can be asked again", async () => {
  const m = await load(), { popoutWindows } = await import("./shell/popout-windows.ts"), [tell] = lines(m, 1);
  let left = 0;
  m.keepOverReload({ keep: () => true, leave: () => void left++ });
  tell!(true);
  m.lineSays()!.button!.run();
  await vi.advanceTimersByTimeAsync(10);
  expect([reload.mock.calls.length, left]).toEqual([0, 0]);
  expect(m.lineSays()!.words).toBe(m.SILENT_AWAY);
  const w = { addEventListener: () => undefined } as never;
  popoutWindows.add(w);
  expect(m.lineSays()!.words).toContain("closes its popped-out windows");
  popoutWindows.remove(w);
  expect(m.lineSays()!.words).toBe(m.SILENT_AWAY);
  answer = () => json(200, {});
  m.lineSays()!.button!.run();
  await vi.advanceTimersByTimeAsync(10);
  expect([reload.mock.calls.length, left]).toEqual([1, 1]);
});

it("several lines: the note stays while one is silent, and another that is lost doesn't reload the page until then", async () => {
  const m = await load(), [a, b] = lines(m, 2);
  answer = () => json(200, {});
  a!(true);
  b!(true);
  a!(false);
  expect(m.lineSays()!.words).toBe(m.SILENT);
  m.connectionLost(); // a third, idle one was dead; b may carry an upload
  await vi.advanceTimersByTimeAsync(120_000);
  expect(reload).not.toHaveBeenCalled();
  expect(m.lineSays()!.button!.label).toBe("Load again"); // not only "Trying again…"
  b!(false);
  expect(m.lineSays()!.words).toBe(m.LOST);
  await vi.advanceTimersByTimeAsync(3000);
  expect(reload).toHaveBeenCalledTimes(1);
});

it("the button: Connection lost again when Qixi went away meanwhile, else it reloads", async () => {
  const m = await load();
  answer = () => json(200, {});
  on["input"]!({ target: half() });
  m.connectionLost();
  await vi.advanceTimersByTimeAsync(2000);
  expect(m.lostNow()!.words).toBe(`${m.BACK} It is in “Thread title”.`);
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
      if (how === "typed, then closed") on["input"]!({ target: half() });
      popoutWindows.remove(b);
    }
    await vi.advanceTimersByTimeAsync(5000);
    expect(reload, how).toHaveBeenCalledTimes(how === "typed, then closed" ? 0 : 1);
    if (how === "typed, then closed") expect(m.lostNow()!.words).toContain(m.BACK);
  }
});

it("somebody comes back to the page: asked at once whatever the pause was, not spoken of for two seconds, and never slower the more often they come", async () => {
  answer = () => json(200, {});
  // Gone while it was away, and the page hears of it only now; three times within the time in which a page's own reloads wait longer.
  for (let i = 0; i < 3; i++) {
    reload.mockClear();
    const m = await load();
    on["visibilitychange"]!();
    await vi.advanceTimersByTimeAsync(300);
    m.connectionLost();
    expect([m.lostNow()!.words, m.lineSays()]).toEqual([m.CONNECTING, undefined]);
    await vi.advanceTimersByTimeAsync(20);
    expect(reload).toHaveBeenCalledTimes(1);
  }
  // Lost while nobody looked, long ago: the pauses had grown to half a minute.
  reload.mockClear();
  store.clear();
  answer = () => { throw new TypeError("fetch failed"); };
  const m = await load(), page = document as { visibilityState: string };
  page.visibilityState = "hidden";
  m.connectionLost();
  await vi.advanceTimersByTimeAsync(100_000);
  expect([m.lostNow()!.words, m.lineSays()]).toEqual([m.LOST, undefined]); // nobody looks: nothing to flash up when they do
  page.visibilityState = "visible";
  asked = [];
  on["visibilitychange"]!();
  expect(m.lineSays()).toBeUndefined();
  await vi.advanceTimersByTimeAsync(1100); // the radio isn't there for the first question
  expect(asked).toHaveLength(2);
  expect(m.lineSays()).toBeUndefined();
  await vi.advanceTimersByTimeAsync(1000);
  expect(m.lineSays()!.words).toBe(m.CONNECTING);
  answer = () => json(200, {});
  await vi.advanceTimersByTimeAsync(2000);
  expect(reload).toHaveBeenCalledTimes(1);
});

it("a page the browser had put aside whole counts as come back, its first showing doesn't; a question that hung since then holds nothing up", async () => {
  let open!: (r: Response) => void;
  const m = await load();
  on["pageshow"]!({ persisted: false });
  m.connectionLost();
  expect(m.lostNow()!.words).toBe(m.LOST);
  vi.stubGlobal("fetch", () => (asked.push(Date.now()), new Promise<Response>((ok) => (open = ok))));
  await vi.advanceTimersByTimeAsync(1100);
  expect(asked).toHaveLength(1);
  const old = open;
  on["pageshow"]!({ persisted: true });
  await vi.advanceTimersByTimeAsync(1);
  expect(asked).toHaveLength(2);
  old(new Response("too late", { status: 500 }));
  open(json(200, {}));
  await vi.advanceTimersByTimeAsync(1);
  expect(reload).toHaveBeenCalledTimes(1);
});

it("what takes a moment to put away is waited for; after twenty seconds the page stays, with its button", async () => {
  for (const ends of [true, false]) {
    reload.mockClear();
    store.clear();
    const m = await load();
    let is: boolean | "wait" = "wait";
    m.keepOverReload({ keep: () => is });
    answer = () => json(200, {});
    m.connectionLost();
    await vi.advanceTimersByTimeAsync(5000);
    expect(reload).not.toHaveBeenCalled();
    expect(m.lostNow()!.button).toBeUndefined();
    if (ends) is = true;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(reload).toHaveBeenCalledTimes(ends ? 1 : 0);
    if (!ends) expect(m.lostNow()!.words).toBe(m.BACK);
  }
});

it("a photo being taken for the page: no reload while the camera is in front, nor before the photo has come", async () => {
  const m = await load(), file = { target: { matches: (q: string) => q === 'input[type="file"]' } };
  answer = () => json(200, {});
  (on["click"] as (e: unknown) => void)(file);
  m.connectionLost();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(reload).not.toHaveBeenCalled();
  on["visibilitychange"]!();
  await vi.advanceTimersByTimeAsync(1000);
  expect(reload).not.toHaveBeenCalled();
  on["change"]!();
  await vi.advanceTimersByTimeAsync(1000);
  expect(reload).toHaveBeenCalledTimes(1);
});

it("a list of files opened right after coming back isn't reloaded away", async () => {
  const { connectionLost } = await load();
  answer = () => json(200, {});
  on["visibilitychange"]!();
  await vi.advanceTimersByTimeAsync(1000);
  on["click"]!({ target: { matches: () => true } });
  await vi.advanceTimersByTimeAsync(10_000);
  connectionLost();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(reload).not.toHaveBeenCalled();
  on["change"]!();
  await vi.advanceTimersByTimeAsync(2000);
  expect(reload).toHaveBeenCalledTimes(1);
});

it("the server is away again when Reload is pressed: said, also when the line went while nobody looked", async () => {
  const m = await load(), doc = document as { visibilityState: string };
  doc.visibilityState = "hidden";
  on["input"]!({ target: half() });
  answer = () => json(200, {});
  m.connectionLost();
  await vi.advanceTimersByTimeAsync(4000);
  doc.visibilityState = "visible";
  on["visibilitychange"]!();
  answer = () => { throw new TypeError("fetch failed"); };
  m.lineSays()!.button!.run();
  await vi.advanceTimersByTimeAsync(100);
  expect(m.lineSays()?.words).toBe(m.LOST);
});

it("the camera and a microphone in use hold the page for as long as they are open, and it goes by itself after", async () => {
  const { connectionLost, pageBusy } = await load();
  answer = () => json(200, {});
  const done = pageBusy(), other = pageBusy();
  connectionLost();
  await vi.advanceTimersByTimeAsync(60_000);
  done();
  done();
  await vi.advanceTimersByTimeAsync(2000);
  expect(reload).not.toHaveBeenCalled();
  other();
  await vi.advanceTimersByTimeAsync(2000);
  expect(reload).toHaveBeenCalledTimes(1);
});

it("says before Reload what it would lose, and lets those who can't keep it do what they can", async () => {
  const m = await load(), did: string[] = [];
  m.keepOverReload({ keep: () => false, leave: () => void did.push("leave"), lose: () => void did.push("lose"), loses: () => "the photos and files in the chat" });
  m.keepOverReload({ keep: () => true, leave: () => void did.push("kept") });
  answer = () => json(200, {});
  m.connectionLost();
  await vi.advanceTimersByTimeAsync(5000);
  expect(m.lineSays()?.words).toMatch(/^Qixi is back\. .*the photos and files in the chat/);
  m.lineSays()!.button!.run();
  await vi.advanceTimersByTimeAsync(100);
  expect([did, reload.mock.calls.length]).toEqual([["lose", "kept"], 1]);
});

it("the browser asks whether to leave and the person stays: closing the page asks again", async () => {
  const m = await load(), did: string[] = [];
  m.keepOverReload({ keep: () => true, leave: () => void did.push("leave"), stay: () => void did.push("stay") });
  answer = () => json(200, {});
  reload.mockImplementation(() => on["beforeunload"]?.({ defaultPrevented: false }));
  m.connectionLost();
  await vi.advanceTimersByTimeAsync(5000);
  expect(did).toEqual(["leave"]); // nothing was asked: it goes
  on["beforeunload"]!({ defaultPrevented: true });
  await vi.advanceTimersByTimeAsync(10);
  expect(did).toEqual(["leave", "stay"]);
});

it("words that come in without a key, by dictation or a swipe, aren't cut off", async () => {
  const { connectionLost } = await load();
  answer = () => json(200, {});
  connectionLost();
  for (let i = 0; i < 20; i++) {
    on["input"]!({ target: { closest: () => ({}) } });
    await vi.advanceTimersByTimeAsync(500);
  }
  expect(reload).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(3000);
  expect(reload).toHaveBeenCalledTimes(1);
});

it("a page that stays for a field goes by itself once the field is saved, emptied or closed, and not while it is typed in", async () => {
  const m = await load(), field = half();
  answer = () => json(200, {});
  on["input"]!({ target: field });
  m.connectionLost();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(reload).not.toHaveBeenCalled();
  field["value"] = "";
  on["input"]!({ target: field });
  await vi.advanceTimersByTimeAsync(1000);
  expect(reload).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(3000);
  expect(reload).toHaveBeenCalledTimes(1);
});

it("a name typed and saved long ago holds no page back (Ben, 2026-12-31)", async () => {
  const m = await load(), field = half();
  answer = () => json(200, {});
  on["input"]!({ target: field });
  field["value"] = "";
  await vi.advanceTimersByTimeAsync(3_600_000);
  m.connectionLost();
  await vi.advanceTimersByTimeAsync(2000);
  expect(reload).toHaveBeenCalledTimes(1);
});

it("words that no field shows hold the page as long as there are any: half a task, a refused one said under the bar", { timeout: 30_000 }, async () => { // it loads much code
  const m = await load(), { taskPlace } = await import("./chat/rooms/task-place.ts"), { lostWords, closeLostWords, lostWordsNow } = await import("./settings/not-saved.ts");
  answer = () => json(200, {});
  taskPlace.write({ title: "Print the st" });
  lostWords("A note", "The disk is full.");
  m.connectionLost();
  await vi.advanceTimersByTimeAsync(5000);
  expect(m.lostNow()!.button).toBeDefined();
  taskPlace.closeForm();
  closeLostWords(lostWordsNow()[0]!);
  await vi.advanceTimersByTimeAsync(5000);
  expect(reload).toHaveBeenCalledTimes(1); // by itself
});

it("a field that closes while the line is gone saved nothing: its words are said and hold the page until the line is closed", { timeout: 30_000 }, async () => {
  const m = await load(), { closeLostWords, lostWordsNow } = await import("./settings/not-saved.ts");
  vi.stubGlobal("document", Object.assign(globalThis.document ?? {}, { querySelectorAll: () => [] }));
  Object.assign(window, { document: globalThis.document });
  const field: Record<string, unknown> = { ...half(), __reactFiber$x: {}, parentElement: null, getRootNode: () => ({}) };
  field["closest"] = (q: string) => (q.startsWith("input,") ? field : null);
  answer = () => json(200, {});
  on["input"]!({ target: field });
  m.connectionLost();
  await vi.advanceTimersByTimeAsync(5000);
  expect([m.lostNow()!.button !== undefined, lostWordsNow().length]).toEqual([true, 0]);
  delete field["__reactFiber$x"]; // Enter: the cell closes, and its save is refused
  field["isConnected"] = false;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(reload).not.toHaveBeenCalled();
  expect(lostWordsNow()).toHaveLength(1);
  closeLostWords(lostWordsNow()[0]!);
  await vi.advanceTimersByTimeAsync(5000);
  expect(reload).toHaveBeenCalledTimes(1);
});
