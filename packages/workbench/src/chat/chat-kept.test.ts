/** What waits in the chat's boxes over a reload of the page (Zhinü D0534, Q0126): there again once, for the same person, never sent twice. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// Read and translated once before the tests: a page of theirs then only runs them anew.
vi.stubGlobal("window", { addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) });
await Promise.all([import("./chat-store.ts"), import("./box-text.ts"), import("./rooms/room-box.ts")]);
vi.unstubAllGlobals();

const tab = new Map<string, string>();
let names = new Set<string>(), disk: Map<string, unknown>, full = false, broken = false;
/** The least of a browser's database that chat-kept.ts asks for; each answer comes a moment later. */
const database = () => ({
  databases: async () => [...names].map((name) => ({ name })),
  deleteDatabase(name: string) {
    const r: Record<string, unknown> = {};
    if (names.delete(name)) disk.clear();
    setTimeout(() => (r["onsuccess"] as () => void)(), 1);
    return r;
  },
  open() {
    const r: Record<string, unknown> = { result: { close() {}, transaction: () => {
      const t: Record<string, unknown> = {};
      const done = (result?: unknown) => (setTimeout(() => (broken ? (t["onerror"] as () => void)() : (t["oncomplete"] as () => void)()), 5), { result });
      t["objectStore"] = () => ({
        put: (f: { key: string }) => (broken || disk.set(f.key, structuredClone(f)), done()),
        get: (k: string) => done(disk.get(k)),
        delete: (k: string) => (disk.delete(k), done()),
        clear: () => (disk.clear(), done()),
        openCursor: () => {
          const c: Record<string, unknown> = {}, left = [...disk.entries()];
          const next = () => setTimeout(() => {
            const e = left.shift();
            c["result"] = e && { value: e[1], delete: () => disk.delete(e[0]), continue: next };
            (c["onsuccess"] as () => void)();
            if (!e) (t["oncomplete"] as () => void)();
          }, 1);
          next();
          return c;
        },
      });
      return t;
    } } };
    setTimeout(() => (r["onsuccess"] as () => void)(), 1);
    return r;
  },
});

interface K { keep(): boolean | "wait"; leave(): void; lose(): void; loses(): string | undefined }
let on: Record<string, (e?: unknown) => void>, keep: () => boolean | "wait", leave: () => void, k: K;
/** A page that has just loaded: its modules are new, the tab's storage and the browser's database are as they were. */
async function page(path = "/") {
  vi.resetModules();
  vi.stubGlobal("location", { pathname: path });
  vi.doMock("../reconnect.ts", () => ({ keepOverReload: (x: K) => ((k = x), (keep = () => x.keep()), (leave = () => x.leave()), () => undefined) }));
  const { createChatStore } = await import("./chat-store.ts"), { boxText } = await import("./box-text.ts"), { roomBoxes, sendBox } = await import("./rooms/room-box.ts");
  return { store: createChatStore(), box: boxText, rooms: roomBoxes, sendBox };
}
const talk = (s: { items: { kind: string; text?: string }[] }) => s.items.map((x) => `${x.kind}: ${x.text}`);
beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000_000 });
  tab.clear();
  disk = new Map();
  names = new Set(["qixi-chat"]);
  full = broken = false;
  on = {};
  vi.stubGlobal("window", { addEventListener: (e: string, f: () => void) => void (on[e] = f), matchMedia: () => ({ matches: false, addEventListener() {} }) });
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => tab.get(k) ?? null, removeItem: (k: string) => void tab.delete(k), setItem: (k: string, v: string) => {
    if (full) throw new Error("QuotaExceededError");
    tab.set(k, v);
  } });
  vi.stubGlobal("indexedDB", database());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.doUnmock("../reconnect.ts");
});

/** Ben leaves the page with something in each place. */
async function left() {
  const a = await page("/k/one/");
  a.store.kept.bringBack("ben", "zhinu");
  a.box.set("Test");
  a.store.set([{ kind: "user", text: "said" }, (a.store.notSent = { kind: "error", text: "Not sent. No AI." })]);
  const spoken = { kind: "user", text: "🎤 undo" } as const, why = { kind: "error", text: "Not sent. There is no connection to Qixi." } as const;
  a.store.unsent.add(spoken).add(why);
  a.store.set([...a.store.items, spoken, why]);
  a.rooms.set("general", () => ({ text: "for all", err: "Not sent. x" }));
  a.store.goTo({ room: { id: "general" }, side: "shared" });
  expect(keep()).toBe(true);
  leave();
}
it.each([["mei", "zhinu", "/k/one/"], ["ben", "niulang", "/k/one/"], ["ben", "zhinu", "/k/two/"]] as const)("nothing of it comes back for %s in %s at %s, and it is there for the right one afterwards", async (who, app, path) => {
  await left();
  const b = await page(path);
  b.store.kept.bringBack(who, app);
  expect([b.box.get(), b.store.items, b.rooms.get("general").text, b.store.place.room]).toEqual(["", [], "", undefined]);
  expect(keep()).toBe(true);
  leave();
  const c = await page("/k/one/");
  c.store.kept.bringBack("ben", "zhinu");
  expect([c.box.get(), c.rooms.get("general").text]).toEqual(["Test", "for all"]);
});
it("words, a message that wasn't sent, a room's words and the room come back, once", async () => {
  await left();
  const c = await page("/k/one/");
  // Not connected yet, and gone again: what was kept stays kept.
  expect(keep()).toBe(true);
  on["pagehide"]!();
  c.store.kept.bringBack("ben", "zhinu");
  c.store.kept.bringBack("ben", "zhinu");
  c.store.connect({}, () => () => undefined);
  expect(c.box.get()).toBe("Test");
  expect(talk(c.store)).toEqual(["user: 🎤 undo", "error: Not sent. There is no connection to Qixi.", "error: Not sent. No AI."]);
  expect(c.rooms.get("general")).toMatchObject({ text: "for all", err: "Not sent. x", busy: false });
  expect(c.store.place).toMatchObject({ room: { id: "general" }, side: "shared" });

  // Sent and emptied: gone at once, so nothing is offered again.
  await c.box.send(() => true);
  c.rooms.set("general", () => ({ text: "", err: undefined }));
  c.store.set([]);
  const d = await page("/k/one/");
  d.store.kept.bringBack("ben", "zhinu");
  expect([d.box.get(), d.store.items, d.rooms.get("general").text]).toEqual(["", [], ""]);
});

it("a page that ends while a message is on its way gives it back with a line that says so, and the reload waits for its answer", async () => {
  const a = await page();
  a.store.kept.bringBack("ben", "zhinu");
  a.box.set("hello");
  let done = (_: boolean) => {}, wrote = () => {};
  void a.box.send(() => new Promise((ok) => (done = ok)));
  a.rooms.set("t1", () => ({ text: "which screw?" }));
  void a.sendBox("t1", { write: () => new Promise<void>((ok) => (wrote = ok)), went() {}, open() {} });
  expect(keep()).toBe("wait");
  // No key, no reload of the page's own, no `pagehide`: a phone just ends it.
  const b = await page(), { MAYBE_SENT } = await import("./chat-kept.ts");
  b.store.kept.bringBack("ben", "zhinu");
  expect([b.box.get(), talk(b.store)]).toEqual(["hello", [`error: ${MAYBE_SENT}`]]);
  expect(b.rooms.get("t1")).toMatchObject({ text: "which screw?", err: MAYBE_SENT, busy: false });
  done(true);
  wrote();
});

it("what is typed is copied a second later, and any reload finds it; typed before the page was connected, it comes after what was kept", async () => {
  const a = await page();
  a.store.kept.bringBack("ben", "zhinu");
  a.box.set("one");
  await vi.advanceTimersByTimeAsync(1100);
  a.box.set("one two");
  const b = await page();
  b.box.set("three");
  expect(keep()).toBe(false); // whose is it?
  b.store.kept.bringBack("ben", "zhinu");
  expect(b.box.get()).toBe("one\nthree");
  on["pagehide"]!();
  const c = await page();
  c.store.kept.bringBack("ben", "zhinu");
  expect(c.box.get()).toBe("one\nthree");
});

it("the page stays when words can't be stored or are too many, and for the photo of an unsent message", async () => {
  const a = await page(), { MOST_WORDS } = await import("./chat-kept.ts");
  a.store.kept.bringBack("ben", "zhinu");
  full = true;
  a.box.set("Test");
  expect(keep()).toBe(false);
  full = false;
  expect(keep()).toBe(true);
  a.box.set("x".repeat(MOST_WORDS));
  expect(keep()).toBe(false);
  a.box.set("");
  const said = { kind: "user", text: "look", attachments: [{ title: "photo" }] } as const;
  a.store.unsent.add(said as never);
  a.store.set([said as never]);
  expect(keep()).toBe(false);
  a.store.set([]);
  a.store.reading = 1; // a photo just taken is being made smaller
  expect(keep()).toBe("wait");
});

const PHOTO = { kind: "image", title: "board", image: { mediaType: "image/jpeg", data: "AAAA" } } as never, FILE = { name: "screw.txt", size: 4, data: "TTN4OA==" };
it("photos and files are put away for the reload and taken out again; the page waits until they are on the disk", async () => {
  const a = await page();
  a.store.kept.bringBack("ben", "zhinu");
  const placed = { ...(PHOTO as object), title: "placed" } as never;
  a.store.removedGps.set(PHOTO, { lat: 1, lon: 2 });
  a.store.removedGps.set(placed, { lat: 3, lon: 4, keep: true });
  a.store.attach(PHOTO);
  a.store.attach(placed);
  a.rooms.set("t1", () => ({ files: [FILE] }));
  await vi.advanceTimersByTimeAsync(2000);
  expect(disk.size).toBe(0); // only when the page goes
  expect(keep()).toBe("wait");
  await vi.advanceTimersByTimeAsync(20);
  expect(keep()).toBe(true);
  expect(disk.size).toBe(1);
  // Another one is added before it goes: put away anew, and the first copy is gone.
  a.store.attach({ ...(PHOTO as object), title: "back" } as never);
  expect(keep()).toBe("wait");
  await vi.advanceTimersByTimeAsync(20);
  expect(keep()).toBe(true);
  expect(disk.size).toBe(1);
  leave();
  on["pagehide"]!(); // comes with every reload, and takes nothing back

  const other = await page();
  other.store.kept.bringBack("mei", "zhinu");
  await vi.advanceTimersByTimeAsync(50);
  expect([other.store.pending, other.rooms.get("t1").files]).toEqual([[], []]);

  const b = await page();
  b.store.kept.bringBack("ben", "zhinu");
  expect(keep()).toBe("wait"); // gone again while they are being read
  await vi.advanceTimersByTimeAsync(50);
  expect(b.store.pending.map((p) => p.title)).toEqual(["board", "placed", "back"]);
  // Where a photo was taken is put on the disk only when the person chose to send it along.
  expect(b.store.pending.map((p) => b.store.removedGps.get(p))).toEqual([undefined, { lat: 3, lon: 4, keep: true }, undefined]);
  expect(b.rooms.get("t1").files).toEqual([FILE]);
  expect(b.store.seen.pending).toBe(3);
  expect(disk.size).toBe(0);
});

it("photos that can't be put away hold the page; ones that are gone are spoken of; a closed tab's are forgotten after a day", async () => {
  const a = await page();
  a.store.kept.bringBack("ben", "zhinu");
  a.store.attach(PHOTO);
  broken = true;
  expect(keep()).toBe("wait");
  await vi.advanceTimersByTimeAsync(20);
  expect([keep(), keep()]).toEqual([false, false]);
  broken = false;
  a.store.pending = [];
  a.store.set([]);
  a.store.attach(PHOTO);
  keep();
  await vi.advanceTimersByTimeAsync(20);
  expect(keep()).toBe(true);
  leave();
  // The tab was closed. A day later another begins.
  const was = new Map(tab);
  tab.clear();
  vi.setSystemTime(Date.now() + 90_000_000);
  (await page()).store.kept.bringBack("ben", "zhinu");
  await vi.advanceTimersByTimeAsync(50);
  expect(disk.size).toBe(0);
  for (const [k, v] of was) tab.set(k, v);
  const c = await page();
  c.store.kept.bringBack("ben", "zhinu");
  await vi.advanceTimersByTimeAsync(50);
  expect(talk(c.store).at(-1)).toMatch(/couldn't be kept.*Add them again/);
});

const back = async (who = "ben") => {
  const p = await page();
  p.store.kept.bringBack(who, "zhinu");
  p.store.connect({}, () => () => undefined);
  await vi.advanceTimersByTimeAsync(50);
  return p;
};
it("what is typed between the reload and the old page's end is kept too, with the room; also when somebody stays after all", async () => {
  const a = await page();
  a.store.kept.bringBack("ben", "zhinu");
  a.store.goTo({ room: { id: "general" }, side: "shared" });
  a.box.set("one");
  expect(keep()).toBe(true);
  leave();
  a.box.set("one two three");
  on["pagehide"]!();
  const b = await back();
  expect([b.box.get(), b.store.place.room]).toEqual(["one two three", { id: "general" }]);
  leave();
  // "Stay" was the answer: a second after the last key a copy is made again, as always.
  b.box.set("four");
  await vi.advanceTimersByTimeAsync(1100);
  expect((await back()).box.get()).toBe("four");
});

it("a photo or a file without words comes back with the line that it may have been sent", async () => {
  const { MAYBE_SENT } = await import("./chat-kept.ts");
  const a = await page();
  a.store.kept.bringBack("ben", "zhinu");
  a.store.attach(PHOTO);
  a.store.set([(a.store.notSent = { kind: "error", text: MAYBE_SENT })]);
  a.rooms.set("t1", () => ({ files: [FILE], err: MAYBE_SENT }));
  keep();
  await vi.advanceTimersByTimeAsync(20);
  expect(keep()).toBe(true);
  leave();
  const b = await back();
  expect([b.store.pending.length, talk(b.store)]).toEqual([1, [`error: ${MAYBE_SENT}`]]);
  expect(b.rooms.get("t1")).toMatchObject({ files: [FILE], err: MAYBE_SENT });
  // On its way when a phone just ends the page: the photo is gone, and that something was under way is said.
  void b.box.send(() => new Promise(() => undefined));
  b.store.pending = [];
  b.store.set([]);
  expect(talk((await back()).store)).toEqual([`error: ${MAYBE_SENT}`]);
});

it("queued messages come back in order, and go only when the person sends them", async () => {
  const { MAYBE_SENT } = await import("./chat-kept.ts");
  const a = await page();
  a.store.kept.bringBack("ben", "zhinu");
  a.store.connect({}, () => () => undefined);
  a.store.queue("first", "cell");
  a.store.queue("second", "cell");
  expect(keep()).toBe(true);
  leave();
  const b = await back();
  expect(b.store.queued.map((q) => [q.text, q.held])).toEqual([["first", true], ["second", true]]);
  expect(b.store.queued[0]!.why).toMatch(/^Not sent/);
  expect(b.store.takeQueued("cell")).toBeUndefined();
  b.store.release(0, "cell");
  expect(b.store.takeQueued("cell")).toBe("first");
  // Taken out and on its way when the page ends: it isn't lost, and isn't sent twice.
  const c = await back();
  expect(c.store.queued.map((q) => [q.text, q.why])).toEqual([["first", MAYBE_SENT], ["second", b.store.queued[0]!.why]]);
  c.store.unqueue(0);
  c.store.unqueue(0);
  expect((await back()).store.queued).toEqual([]);
});

it("Reload pressed although the photos can't be kept: the words come back, and the next page says that the photos are gone", async () => {
  const LOST = /photos and files.*couldn't be kept.*Add them again/;
  const a = await page();
  a.store.kept.bringBack("ben", "zhinu");
  a.box.set("which screw?");
  a.store.queue("and then this");
  a.store.attach(PHOTO);
  expect(k.loses()).toBeUndefined();
  broken = true;
  keep();
  await vi.advanceTimersByTimeAsync(20);
  expect(keep()).toBe(false);
  expect(k.loses()).toMatch(/photos and files/);
  k.lose();
  broken = false;
  const b = await back();
  expect([b.box.get(), b.store.queued.map((q) => q.text), b.store.pending]).toEqual(["which screw?", ["and then this"], []]);
  expect(talk(b.store).join()).toMatch(LOST);

  // Still being written when the page goes: there if it got that far, else spoken of.
  b.store.set([]);
  b.store.attach(PHOTO);
  expect(keep()).toBe("wait");
  leave();
  const c = await back();
  expect([c.store.pending.length, talk(c.store)]).toEqual([1, []]);
  broken = true; // it doesn't get there
  expect(keep()).toBe("wait");
  leave();
  expect(talk((await back()).store).join()).toMatch(LOST);
  broken = false;

  // Words that don't fit are said before.
  const d = await page();
  d.store.kept.bringBack("ben", "zhinu");
  full = true;
  d.box.set("long");
  expect([keep(), k.loses()]).toEqual([false, expect.stringMatching(/wrote in the chat/)]);
});

it("a page that ends while its photos are being taken out loses none, and they leave the disk only once they are in the box", async () => {
  const a = await page();
  a.store.kept.bringBack("ben", "zhinu");
  a.store.attach(PHOTO);
  keep();
  await vi.advanceTimersByTimeAsync(20);
  keep();
  leave();
  const b = await page();
  b.store.kept.bringBack("ben", "zhinu");
  on["pagehide"]!();
  expect([b.store.pending.length, disk.size]).toEqual([0, 1]);
  const c = await back();
  expect([c.store.pending.map((p) => p.title), disk.size]).toEqual([["board"], 0]);
});

it("another person on the same page gets nothing, and nothing more is written for either", async () => {
  const a = await page();
  a.store.kept.bringBack("mei", "zhinu");
  a.box.set("Mei's");
  keep();
  const b = await page();
  b.store.kept.bringBack("ben", "zhinu");
  b.box.set("Ben's");
  expect(keep()).toBe(true);
  b.store.kept.bringBack("mei", "zhinu");
  expect(b.box.get()).toBe("Ben's");
  b.box.set("Ben's and more");
  on["pagehide"]!();
  expect([...tab.entries()].filter(([n]) => n.startsWith("qixi.chat:")).map(([n, w]) => [n.split(":").at(-1), (JSON.parse(w) as { text: string }).text])).toEqual([["mei", "Mei's"], ["ben", "Ben's"]]);
  expect(keep()).toBe(false);
});

it("signed out: nothing of the chat stays, of no app and no knowledge base; the page that goes writes nothing again, nor do other tabs", async () => {
  // As a page of a knowledge base sees them (kb-address.ts): the storage has three calls, and the databases' names begin with its address.
  names = new Set(["/k/one:qixi-chat", "/k/two:qixi-chat", "/k/one:zhinu"]);
  for (const [app, path] of [["niulang", "/k/one/"], ["zhinu", "/k/two/"]] as const) {
    const x = await page(path);
    x.store.kept.bringBack("ben", app);
    x.box.set("secret");
    keep();
  }
  tab.set("else", "1");
  const other = await page("/k/two/"), elsewhere = on["storage"]!;
  other.store.kept.bringBack("ben", "zhinu");
  const a = await page("/k/one/"), { forgetChats } = await import("./chat-kept.ts");
  a.store.kept.bringBack("ben", "zhinu");
  a.box.set("secret");
  a.store.attach(PHOTO);
  keep();
  await vi.advanceTimersByTimeAsync(20);
  expect([keep(), disk.size, [...tab.values()].filter((x) => x.includes("secret")).length]).toEqual([true, 1, 3]);
  const heard: string[] = [];
  vi.stubGlobal("localStorage", { setItem: (key: string) => void heard.push(key) });
  const done = forgetChats();
  await vi.advanceTimersByTimeAsync(20);
  await done;
  elsewhere({ key: heard[0] });
  other.box.set("secret 3");
  a.box.set("secret 2");
  expect(keep()).toBe(true);
  leave();
  on["pagehide"]!();
  await vi.advanceTimersByTimeAsync(2000);
  expect([[...tab.keys()], [...names], disk.size]).toEqual([["else"], ["/k/one:zhinu"], 0]);
});

it("what was lost over a reload is said until the next message has gone, however often the page is loaded again", async () => {
  const a = await page(), said = "What you said couldn't be written down.";
  a.store.kept.bringBack("ben", "zhinu");
  a.store.tell(said);
  // A photo alone is on its way, and a phone ends the page.
  a.store.attach(PHOTO);
  void a.box.send(async () => { a.store.pending = []; a.store.set(a.store.items); return new Promise<boolean>(() => undefined); });
  await vi.advanceTimersByTimeAsync(5);
  on["pagehide"]!();
  const { MAYBE_SENT } = await import("./chat-kept.ts"), all = [`error: ${said}`, `error: ${MAYBE_SENT}`, expect.stringMatching(/photos and files.*Add them again/)];
  const b = await back();
  expect(talk(b.store)).toEqual(all);
  keep();
  leave();
  const c = await back();
  expect(talk(c.store)).toEqual(all);
  c.store.wentOn();
  expect(c.store.items.length).toBe(3); // still there to read
  leave();
  expect(talk((await back()).store)).toEqual([]);
});
it("a photo that comes back unsent isn't said to be gone", async () => {
  const a = await page();
  a.store.kept.bringBack("ben", "zhinu");
  a.store.attach(PHOTO);
  await a.box.send(async () => {
    const own = a.store.pending;
    a.store.pending = [];
    a.store.set([]);
    a.store.pending = own;
    a.store.set([]);
    return false;
  });
  keep();
  await vi.advanceTimersByTimeAsync(20);
  expect(keep()).toBe(true);
  leave();
  const b = await back();
  expect([b.store.pending.length, talk(b.store)]).toEqual([1, []]);
});

it("asked whether it arrived (Q0250): then it leaves the box, what was typed meanwhile stays; else it stays, and that is said", async () => {
  const { MAYBE_SENT, NOT_THERE } = await import("./chat-kept.ts");
  const ask = { id: "0123456789abcdef0123456789abcdef", raw: "hello", text: "hello", files: 0 };
  for (const yes of [true, false]) {
    tab.clear();
    const a = await page();
    a.store.kept.bringBack("ben", "zhinu");
    a.box.set("hello");
    void a.box.send(() => new Promise(() => undefined));
    a.store.asked = ask;
    a.store.set([]);
    const b = await back();
    expect(b.store.asked).toEqual(ask);
    expect(talk(b.store)).toEqual([`error: ${MAYBE_SENT}`]);
    b.box.set((t) => `${t}\nand more`);
    b.store.kept.arrived(yes);
    expect([b.box.get(), talk(b.store)]).toEqual(yes ? ["and more", []] : ["hello\nand more", [`error: ${NOT_THERE}`]]);
    // Known now: the next page asks for its answer, or for nothing.
    expect((await back()).store.asked).toEqual(yes ? { ...ask, there: true } : undefined);
  }
});

it("one that arrived leaves the box, and a note typed after it stays a note (Q0450)", async () => {
  const a = await page();
  a.store.kept.bringBack("ben", "zhinu");
  a.box.put("@Sonnet 5.6 hello", true);
  void a.box.send(() => new Promise(() => undefined));
  a.store.asked = { id: "0123456789abcdef0123456789abcdef", raw: "@Sonnet 5.6 hello", text: "hello", files: 0 };
  a.store.set([]);
  const b = await back();
  b.box.set((t) => `${t}\nmy own`);
  b.store.kept.arrived(true);
  expect([b.box.get(), b.box.plain()]).toEqual(["my own", true]);
});
