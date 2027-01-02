/** Which fields hold the page back (D0534): open ones with words that nobody saved; React's own marks tell closed from hidden. */
import { beforeEach, expect, it, vi } from "vitest";

const KEPT = "[data-kept]", MARK = "__reactFiber$abc";
interface Fake {
  tagName: string; value?: string; textContent?: string; checked?: boolean; type?: string; isContentEditable?: boolean; isConnected: boolean;
  parentElement: Fake | null; attrs: Record<string, string>; [k: string]: unknown;
}
const all = new Set<Fake>(), win = { closed: false, document: { querySelectorAll: () => [...all].filter((e) => e.isConnected && e.tagName !== "DIV") } };
function el(tagName: string, p: Partial<Fake> = {}, attrs: Record<string, string> = {}, parent: Fake | null = null): Fake {
  const e: Fake = {
    tagName, isConnected: true, parentElement: parent, attrs, [MARK]: {}, ...p,
    ownerDocument: { defaultView: win },
    getAttribute: (a: string) => attrs[a] ?? null,
    getRootNode: () => ({}),
    closest: (q: string) => (q.includes("data-kept") ? ("data-kept" in attrs ? e : null) : q.startsWith("input") && /^(INPUT|TEXTAREA|SELECT)$/.test(tagName) ? e : null),
  };
  all.add(e);
  return e;
}
const on = (target: Fake) => ({ target }) as unknown as Event;
let m: typeof import("./typed-fields.ts");
const still = () => m.stillTyped([win as never], KEPT);
const type = (e: Fake, to: string) => { m.wentInto(on(e)); m.beforeTyping(on(e)); if (e.value === undefined) e.textContent = to; else e.value = to; m.typedIn(on(e)); };
/** As React does it: out of the page, and its marks gone. */
const unmount = (...es: Fake[]) => { for (const e of es) { e.isConnected = false; e.parentElement = null; delete e[MARK]; } };
beforeEach(async () => {
  all.clear();
  win.closed = false;
  vi.resetModules();
  m = await import("./typed-fields.ts");
});

it("half-written text holds, with the field's name; emptied, put back as it was, or closed it doesn't", () => {
  const e = el("INPUT", { value: "Old name" }, { "aria-label": "Thread title" });
  type(e, "Half a na");
  expect(still()).toEqual({ name: "Thread title" });
  e.value = " ";
  expect(still()).toBeUndefined();
  e.value = "Old name";
  expect(still()).toBeUndefined();
  type(e, "New name");
  expect(still()).toBeDefined();
  m.wentInto(on(e)); // a look elsewhere and back doesn't make its words old ones
  expect(still()).toBeDefined();
  unmount(e);
  expect(still()).toBeUndefined();
});

it("a field nobody was seen going into: what it held is noted before the first key, and unknown means typed", () => {
  const e = el("TEXTAREA", { value: "a" });
  m.typedIn(on(e));
  expect(still()).toEqual({});
});

it("a hidden tab's field is out of the page and still there; a field without React's mark is held in doubt", () => {
  const panel = el("DIV", {}, {}, null), e = el("INPUT", { value: "" }, {}, panel);
  type(e, "half");
  panel.isConnected = e.isConnected = false; // the dock took the tab's elements out, React still has them
  expect(still()).toBeDefined();
  unmount(e, panel);
  expect(still()).toBeUndefined();
  const bare = el("INPUT", { value: "" });
  delete bare[MARK];
  type(bare, "half");
  bare.isConnected = false;
  expect(still()).toBeDefined();
});

it("an editor of its own inside React's element is closed when it is taken out of that, or when that goes", () => {
  for (const how of ["taken out", "goes"]) {
    const host = el("DIV"), e = el("DIV", { isContentEditable: true, textContent: "" }, {}, host);
    delete e[MARK];
    type(e, "half");
    expect(still(), how).toBeDefined();
    if (how === "goes") { unmount(host); e.isConnected = false; }
    else { e.isConnected = false; e.parentElement = null; }
    expect(still(), how).toBeUndefined();
  }
});

it("drawn anew with the same words, the field goes on holding them; another field, or a kept one, with the same words doesn't", () => {
  const e = el("TEXTAREA", { value: "" }, { "aria-label": "Note" });
  type(e, "half a note");
  unmount(e);
  const other = el("INPUT", { value: "half a note" }, { "aria-label": "Find" }), kept = el("TEXTAREA", { value: "half a note" }, { "aria-label": "Note", "data-kept": "" });
  expect(still()).toBeUndefined();
  const again = el("TEXTAREA", { value: "half a note" }, { "aria-label": "Note" });
  expect(still()).toEqual({ name: "Note" });
  again.value = "";
  expect(still()).toBeUndefined();
  expect([other, kept]).toHaveLength(2);
});

it("a tick or a choice holds while its field is open and it isn't as before", () => {
  const box = el("INPUT", { type: "checkbox", checked: false, value: "on" }), list = el("SELECT", { value: "a" });
  m.wentInto(on(box));
  box.checked = true;
  m.typedIn(on(box));
  expect(still()).toBeDefined();
  box.checked = false;
  expect(still()).toBeUndefined();
  type(list, "b");
  expect(still()).toBeDefined();
  unmount(list);
  expect(still()).toBeUndefined();
});

it("a page shown inside holds as long as it is there; a window that was closed holds nothing", () => {
  const frame = el("IFRAME");
  m.wentIntoFrame(frame as never);
  expect(still()).toEqual({});
  frame.isConnected = false;
  expect(still()).toBeUndefined();
  type(el("INPUT", { value: "" }), "half");
  expect(still()).toBeDefined();
  win.closed = true;
  all.clear();
  expect(still()).toBeUndefined();
});
