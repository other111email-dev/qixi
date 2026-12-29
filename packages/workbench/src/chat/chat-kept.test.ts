/** What waits in the chat's boxes over a reload of the page (Zhinü D0534, Q0126): there again once, for the same person, never sent twice. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const tab = new Map<string, string>();
let disk: Map<string, unknown>, full = false, broken = false;
/** The least of a browser's database that chat-kept.ts asks for; each answer comes a moment later. */
const database = () => ({
  databases: async () => [{ name: "qixi-chat" }],
  open() {
    const r: Record<string, unknown> = { result: { close() {}, transaction: () => {
      const t: Record<string, unknown> = {};
      const done = (result?: unknown) => (setTimeout(() => (broken ? (t["onerror"] as () => void)() : (t["oncomplete"] as () => void)()), 5), { result });
      t["objectStore"] = () => ({
        put: (f: { key: string }) => (broken || disk.set(f.key, structuredClone(f)), done()),
        get: (k: string) => done(disk.get(k)),
        delete: (k: string) => (disk.delete(k), done()),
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

let on: Record<string, () => void>, keep: () => boolean | "wait", leave: () => void;
/** A page that has just loaded: its modules are new, the tab's storage and the browser's database are as they were. */
async function page(path = "/") {
  vi.resetModules();
  vi.stubGlobal("location", { pathname: path });
  vi.doMock("../reconnect.ts", () => ({ keepOverReload: (k: { keep(): boolean | "wait"; leave(): void }) => ((keep = () => k.keep()), (leave = () => k.leave()), () => undefined) }));
  const { createChatStore } = await import("./chat-store.ts"), { boxText } = await import("./box-text.ts"), { roomBoxes, sendBox } = await import("./rooms/room-box.ts");
  return { store: createChatStore(), box: boxText, rooms: roomBoxes, sendBox };
}
const talk = (s: { items: { kind: string; text?: string }[] }) => s.items.map((x) => `${x.kind}: ${x.text}`);
beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000_000 });
  tab.clear();
  disk = new Map();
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

it("words, a message that wasn't sent, a room's words and the room come back, once, and only for the same person, app and knowledge base", async () => {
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

  for (const [who, app, path] of [["mei", "zhinu", "/k/one/"], ["ben", "niulang", "/k/one/"], ["ben", "zhinu", "/k/two/"]] as const) {
    const b = await page(path);
    b.store.kept.bringBack(who, app);
    expect([b.box.get(), b.store.items, b.rooms.get("general").text, b.store.place.room], `${who} ${app} ${path}`).toEqual(["", [], "", undefined]);
    expect(keep()).toBe(true);
    leave();
  }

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

it("the page stays when words can't be stored or are too many, for queued messages, and for the photo of an unsent one", async () => {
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
  a.store.queue("later");
  expect(keep()).toBe(false);
  a.store.unqueue(0);
  expect(keep()).toBe(true);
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
  a.store.removedGps.set(PHOTO, { lat: 1, lon: 2 });
  a.store.attach(PHOTO);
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
  expect(b.store.pending.map((p) => p.title)).toEqual(["board", "back"]);
  expect(b.store.removedGps.get(b.store.pending[0]!)).toEqual({ lat: 1, lon: 2 });
  expect(b.rooms.get("t1").files).toEqual([FILE]);
  expect(b.store.seen.pending).toBe(2);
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
