/** The chat's own state: a mode set from the session map (Qixi Q0087) is noticed and adds nothing to the transcript. */
import { expect, it } from "vitest";
import type { ChatEvent, PermissionRequest } from "@zhinu/core";
import { type ChatItem, createChatStore, goOnWords, toGoOn } from "./chat-store.ts";

it("a mode set elsewhere is counted and told; the transcript and a running answer stay as they were", () => {
  const store = createChatStore();
  store.set([{ kind: "text", text: "hello" }], true);
  let told = 0;
  store.subscribe(() => told++);
  store.onEvent({ type: "mode", mode: "auto" });
  expect([store.modeSet, told, store.items.length, store.running]).toEqual([1, 1, 1, true]);
});

it("queued messages go once each and in order, also with two chats drawn, and only when nothing runs", () => {
  const store = createChatStore();
  store.set([], true);
  store.queue("one");
  store.queue("two");
  store.queue("one"); // the same words again are a message of their own
  store.queue("gone");
  store.unqueue(3);
  expect(store.takeQueued()).toBeUndefined(); // an answer runs
  const sent: string[] = [];
  // Two chats that both look at each change, as the one that goes and the one that comes do.
  const look = () => {
    const t = store.takeQueued();
    if (t !== undefined) sent.push(t);
  };
  const off = [store.subscribe(look), store.subscribe(look)];
  store.set(store.items, false);
  expect([sent, store.queued.map((q) => q.text)]).toEqual([["one"], ["two", "one"]]);
  store.set(store.items, true); // its answer runs, and ends before the call itself is back
  store.set(store.items, false);
  expect(sent).toEqual(["one"]);
  store.queuedDone();
  store.queuedDone();
  expect(sent).toEqual(["one", "two", "one"]);
  expect(store.queued).toEqual([]);
  off.forEach((f) => f());
});

it("a chat drawn anew on the same connection finds all of it; another connection finds nothing, and neither does another app's chat", () => {
  const store = createChatStore(), other = createChatStore(), client = {}, on = () => () => undefined;
  store.connect(client, on);
  store.set([{ kind: "text", text: "hello" }], true);
  store.queue("later");
  store.goTo({ room: { id: "t1" }, side: "shared" });
  store.connect(client, on);
  expect([store.items.length, store.running, store.queued.map((q) => q.text), store.place]).toEqual([1, true, ["later"], { room: { id: "t1" }, side: "shared" }]);
  expect([other.queued, other.place]).toEqual([[], { side: "me" }]);
  store.connect({}, on);
  expect([store.items, store.running, store.queued, store.place]).toEqual([[], false, [], { side: "me" }]);
});

it("one written with something else open is held for the person, and those after it go on", () => {
  const store = createChatStore(), left = () => store.queued.map((q) => `${q.text}${q.held ? " (held)" : ""}`);
  const take = (key?: string) => {
    const t = store.takeQueued(key);
    if (t !== undefined) store.queuedDone();
    return t;
  };
  store.queue("before anything was open", "");
  store.queue("for the box", "box");
  store.queue("for the lid", "lid");
  store.queue("for the lid too", "lid");
  expect(take("lid")).toBe("before anything was open");
  // Nothing is open for a moment, as while another item loads: it waits, and nothing is decided.
  expect([take(""), take(undefined), left()]).toEqual([undefined, undefined, ["for the box", "for the lid", "for the lid too"]]);
  expect(take("lid")).toBe("for the lid");
  expect(left()).toEqual(["for the box (held)", "for the lid too"]);
  // Held stays held, also with its own item open again: it is the person's to send.
  expect([take("box"), left()]).toEqual([undefined, ["for the box (held)", "for the lid too (held)"]]);
  store.release(1, "box");
  expect([take("box"), left()]).toEqual(["for the lid too", ["for the box (held)"]]);
  store.unqueue(0);
  expect([take("box"), store.queued]).toEqual([undefined, []]);
});

it("an answer that went on comes back once: its question, its steps, its card not twice, and what follows; the saved one gives way (Q0250)", () => {
  const s = createChatStore();
  let say = (_: ChatEvent) => {};
  s.connect({}, (f) => ((say = f), () => undefined));
  const saved: ChatItem[] = [{ kind: "user", text: "box" }, { kind: "text", text: "Done" }];
  const request = { id: "p1", tool: "x", title: "X", offers: ["allow", "deny"] } as unknown as PermissionRequest;
  s.lastSaved = saved;
  s.set([{ kind: "user", text: "before" }, { kind: "text", text: "yes" }, ...saved]);
  say({ type: "permission", request });
  say({ type: "resume", id: "a", question: "box", events: [{ type: "tool_call", id: "1", name: "find_tools", args: {} }, { type: "tool_result", id: "1", name: "find_tools", text: "ok", isError: false } as ChatEvent, { type: "permission", request }], running: true, instead: true });
  expect(s.items.map((x) => x.kind)).toEqual(["user", "text", "user", "tool", "permission"]);
  expect(s.running).toBe(true);
  say({ type: "text", text: "Do" });
  // The page asked once more, when it knew its cell: in its own place, not under it.
  say({ type: "resume", id: "a", question: "box", events: [{ type: "text", text: "Do" }], running: true });
  expect(s.items.map((x) => x.kind)).toEqual(["user", "text", "user", "text"]);
  say({ type: "text", text: "Done" });
  say({ type: "done" });
  expect(s.items.at(-1)).toEqual({ kind: "text", text: "Done", by: "", at: expect.any(String) });
  expect(s.running).toBe(false);
});

it("an answer that ended on an error offers its question again; one with pictures says they are gone", () => {
  const s = createChatStore();
  let say = (_: ChatEvent) => {};
  s.connect({}, (f) => ((say = f), () => undefined));
  say({ type: "resume", id: "a", question: "box", events: [{ type: "error", text: "Too late" }], running: false, ended: "Too late" });
  expect(s.items.at(-1)).toEqual({ kind: "error", text: "Too late", again: { text: "box" } });
  s.set([...s.items, { kind: "user", text: "🎤 this", attachments: [{ title: "a.png" }] as never }], true);
  say({ type: "error", text: "Limit" });
  say({ type: "done" });
  expect(s.items.at(-1)).toMatchObject({ again: { text: "this", files: true } });
  // Another model can go on: that is offered, not to ask the one whose day is over again.
  const goOn = { model: "m", name: "M" };
  say({ type: "resume", id: "b", question: "box", events: [{ type: "error", text: "Day over", goOn }], running: false, ended: "This answer isn't finished: Day over" });
  expect(s.items.at(-1)).toEqual({ kind: "error", text: "Day over", goOn });
});

it("another model is told that the request may be begun, also when the one before it did nothing (Q0210)", () => {
  const user = (text: string) => ({ kind: "user" as const, text }), over = { kind: "error" as const, text: "limit" };
  expect(goOnWords([user("draw a light"), over])).toBe("draw a light");
  expect(goOnWords([user("draw a light"), { kind: "text", text: "R1 is there" }, over])).toBe("Go on where you stopped: draw a light");
  expect(goOnWords([user("Go on where you stopped: draw a light"), over])).toBe("Go on where you stopped: draw a light");
});

it("once a tool has run it offers to go on, not the whole question again (Q0250)", () => {
  const s = createChatStore();
  let say = (_: ChatEvent) => {};
  s.connect({}, (f) => ((say = f), () => undefined));
  const tool = { type: "tool_call", id: "1", name: "place_part", args: {} } as ChatEvent, steps = 'This answer isn\'t finished: Qixi stops the AI after 12 steps for one message. Write "Go on" and it goes on from here.';
  s.set([{ kind: "user", text: "🎤 draw a light" }], true);
  say(tool);
  say({ type: "error", text: steps });
  say({ type: "done" });
  expect(s.items.at(-1)).toEqual({ kind: "error", text: steps, again: { text: "draw a light", begun: true } });
  // A tool of an answer before counts for that one only.
  s.set([...s.items, { kind: "user", text: "and a switch" }], true);
  say({ type: "error", text: "Busy" });
  say({ type: "done" });
  expect(s.items.at(-1)).toMatchObject({ again: { text: "and a switch" } });
  expect(s.items.at(-1)).not.toHaveProperty("again.begun");
  // Come back to, stopped, with a picture; and one's own computer that went away: what it did meanwhile nobody heard.
  say({ type: "resume", id: "a", question: "box", attachments: [{ title: "a.png" }] as never, events: [tool], running: false, ended: "You stopped this answer." });
  expect(s.items.at(-1)).toMatchObject({ kind: "info", again: { text: "box", files: true, begun: true } });
  say({ type: "resume", id: "b", question: "lid", events: [{ type: "error", text: "Your computer went away while it worked. Part of it may be done: look at it first." }], running: false, ended: "x" });
  expect(s.items.at(-1)).toMatchObject({ again: { text: "lid", begun: true } });
  expect([toGoOn("draw a light"), toGoOn(toGoOn("draw a light")), toGoOn("")]).toEqual(["Go on where you stopped: draw a light", "Go on where you stopped: draw a light", "Go on where you stopped."]);
});

it("the next AI that a message calls begins under the same question, also for a page that comes back (Qixi Q0450)", () => {
  const s = createChatStore();
  let say = (_: ChatEvent) => {};
  s.connect({}, (f) => ((say = f), () => undefined));
  s.set([{ kind: "user", text: "compare", called: "Gemini", ai: "own:gemini" }], true);
  s.queue("later");
  say({ type: "error", text: "Busy" });
  const second = { type: "resume", id: "2", question: "compare", called: "Codex", calledAi: "connect:codex", follows: 1, events: [], running: true } satisfies ChatEvent;
  say(second);
  // The first one's can be asked again, that one alone; and nothing that waits goes in between.
  expect(s.items).toMatchObject([{ kind: "user", called: "Gemini" }, { kind: "error", again: { text: "compare", ai: "own:gemini" } }, { kind: "user", follows: true, called: "Codex" }]);
  expect([s.running, s.takeQueued()]).toEqual([true, undefined]);
  say({ type: "text", text: "two" });
  // Told again: it takes its own place.
  say({ ...second, events: [{ type: "text", text: "two" }] });
  expect(s.items.map((i) => i.kind)).toEqual(["user", "error", "user", "text"]);
  say({ type: "done" });
  expect(s.takeQueued()).toBe("later");
});

it("a program's answer stands under what it answers, before a question that is being answered; one taken back is a note (Q0490)", () => {
  const store = createChatStore(), to = { call: "c1", id: "program:k", name: "Codex" }, two = { ...to, call: "c2" };
  store.set([{ kind: "note", text: "which pin?", to: { ...to, state: "waits" } }, { kind: "note", text: "never mind", to: { ...two, state: "waits" } }, { kind: "user", text: "and R1?" }, { kind: "text", text: "10k", by: "" }], true);
  store.onEvent({ type: "program", call: "c2", state: "back" });
  store.onEvent({ type: "program", call: "c1", state: "has" });
  const answer = { type: "program", call: "c1", state: "answered", answer: { name: "Codex", text: "Pin 3" } } as const;
  store.onEvent(answer);
  store.onEvent(answer); // told twice, it stands there once
  expect(store.items).toEqual([
    { kind: "note", text: "which pin?", to: { ...to, state: "answered" } }, { kind: "note", text: "never mind" },
    { kind: "program", text: "Pin 3", name: "Codex", call: "c1", of: "which pin?", at: expect.any(String) }, { kind: "user", text: "and R1?" }, { kind: "text", text: "10k", by: "" },
  ]);
  expect(store.running).toBe(true);
  // Another AI that goes on gets the question to it, not the program's words.
  expect(goOnWords(store.items)).not.toContain("Pin 3");
});

it("a message that went to programs as well says so under its question, once, also for a page that has it from the saved chat (Q0510)", () => {
  const X = { call: "c1", id: "program:k", name: "Codex", with: ["Gemini"], beside: "question" as const }, line = (state: string) => ({ kind: "note", text: "who are you?", to: { ...X, state } });
  const live = createChatStore();
  live.set([{ kind: "user", text: "before" }, { kind: "text", text: "yes", by: "g" }, { kind: "user", text: "who are you?", called: "Gemini" }], true);
  const called = { type: "called", to: [{ ...X, state: "waits" as const }] } satisfies ChatEvent;
  live.onEvent(called);
  live.onEvent({ type: "text", text: "I am" });
  live.onEvent({ type: "program", call: "c1", state: "answered", answer: { name: "Codex", text: "Codex here" } });
  const answer = { kind: "program", text: "Codex here", name: "Codex", call: "c1", of: "who are you?", at: expect.any(String) };
  expect(live.items.slice(2)).toMatchObject([{ kind: "user" }, line("answered"), answer, { kind: "text", text: "I am" }]);
  // Loaded in the middle of it: the saved chat has the line before the question, which comes after.
  const page = createChatStore();
  page.set([{ kind: "user", text: "before" }, line("answered") as never, answer as never]);
  page.onEvent({ type: "resume", id: "1", question: "who are you?", called: "Gemini", events: [called, { type: "text", text: "I am" }], running: true });
  expect(page.items.slice(1)).toMatchObject([{ kind: "user", text: "who are you?" }, line("answered"), answer, { kind: "text", text: "I am" }]);
  // Taken back from one, the others have it still.
  live.onEvent({ type: "program", call: "c1", state: "back" });
  expect(live.items[3]).toMatchObject(line("back"));
});

it("every answer gets the time it was over: one that ended while no page was open, each AI of a row, and not a command's answer between", () => {
  const a = createChatStore();
  a.onEvent({ type: "resume", id: "a", question: "box", events: [{ type: "text", text: "Done" }], running: false, over: "2026-12-31T20:00:00.000Z" });
  expect(a.items.at(-1)).toMatchObject({ text: "Done", at: "2026-12-31T20:00:00.000Z" });
  const b = createChatStore();
  b.set([{ kind: "user", text: "compare" }], true);
  b.onEvent({ type: "text", text: "One" });
  b.onEvent({ type: "resume", id: "2", question: "compare", follows: 1, events: [], running: true });
  expect(b.items[1]).toMatchObject({ text: "One", at: expect.any(String) });
  b.onEvent({ type: "text", text: "Two" });
  b.set([...b.items, { kind: "user", text: "/help" }, { kind: "text", text: "Commands" }], true);
  b.onEvent({ type: "done" });
  expect(b.items.map((x) => (x.kind === "text" ? [x.text, !!x.at] : x.kind))).toEqual(["user", ["One", true], "user", ["Two", true], "user", ["Commands", false]]);
});
