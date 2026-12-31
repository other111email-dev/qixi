/** What a knowledge base keeps for one person alone, when their account is deleted (Q0400). The front's side: apps/qixi/src/front/leaving.test.ts. */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { AccessStore } from "./access/store.ts";
import { AlwaysRules } from "./chat.ts";
import { FollowedChats } from "./chat-focus.ts";
import { AskedStore } from "./chat-turns.ts";
import { readIndex } from "./chat-folder.ts";
import { ConsentStore } from "./consent.ts";
import { deleteAccountPage } from "./access/delete-page.ts";
import { chatsLeave } from "./leave-for-good.ts";
import { PrefsStore } from "./prefs.ts";
import { PeopleState } from "./rooms/store.ts";
import { TaskPeople } from "./tasks/store.ts";
import { AiUseStore } from "./ai/use.ts";

let kb: string;
beforeEach(() => (kb = mkdtempSync(join(tmpdir(), "qixi-leave-"))));
afterEach(() => rmSync(kb, { recursive: true, force: true }));
const put = (path: string, v: unknown) => (mkdirSync(join(kb, path, ".."), { recursive: true }), writeFileSync(join(kb, path), typeof v === "string" ? v : JSON.stringify(v)));
const text = (path: string) => readFileSync(join(kb, path), "utf8");
const line = (by: string, n: number, image?: string) => `${JSON.stringify({ at: `2026-11-0${n}T00:00:00.000Z`, by, model: "m", question: `${by} asks ${n}`, answer: "a", tools: [], ...(image ? { attachments: [{ image: `attachments/${image}` }] } : {}) })}\n`;
const entry = (id: string, by: string, more = {}) => ({ id, title: `${by} asks`, titleBy: "question", created: "2026-11-01T00:00:00.000Z", last: "2026-11-01T00:00:00.000Z", model: "m", by, exchanges: 1, file: `chats/${id}.jsonl`, ...more });
const MEI = { name: "Mei", id: "id-mei" };

it("a chat of several people keeps the others' lines and pictures, and copies lose the same ones", () => {
  put("_kb/kb.json", { kbSchemaVersion: 21 });
  put("chat/index.json", { schemaVersion: 4, chats: [entry("transcript", "Mei", { file: "transcript.jsonl", exchanges: 3, legacy: true }), entry("m1", "Mei", { person: MEI.id }), entry("a1", "Ann", { person: "id-ann" })] });
  put("chat/transcript.jsonl", line("Mei", 1, "m.png") + line("Ann", 2, "a.png") + "half a li\n" + line("Mei", 3, "a.png"));
  put("chat/chats/m1.jsonl", line("Mei", 4));
  put("chat/chats/a1.jsonl", line("Ann", 5));
  for (const p of ["m.png", "a.png"]) put(`chat/attachments/${p}`, p);
  put("_kb/local/backups/chat-index-v4/index.json", { schemaVersion: 3, chats: [entry("m1", "Mei", { person: MEI.id }), entry("a1", "Ann", { person: "id-ann" })] });
  put("_kb/local/backups/untangle-x/chat/chats/m1.jsonl", line("Mei", 4));
  put("_kb/local/backups/untangle-x/chat/chats/a1.jsonl", line("Ann", 5));
  put("_kb/local/trash/t1/chat/index.json", { schemaVersion: 4, chats: [entry("m9", "Mei", { person: MEI.id })] });
  put("_kb/local/trash/t1/chat/chats/m9.jsonl", line("Mei", 9));
  for (let twice = 0; twice < 2; twice++) {
    chatsLeave(kb, { ...MEI, before: true }); // here since before there were ids: lines without one are theirs
    expect(text("chat/transcript.jsonl")).toBe(line("Ann", 2, "a.png") + "half a li\n");
    expect(readIndex(join(kb, "chat")).chats).toEqual([expect.objectContaining({ id: "transcript", by: "Ann", title: "Ann asks 2", exchanges: 1 }), expect.objectContaining({ id: "a1" })]);
    expect([existsSync(join(kb, "chat/attachments/m.png")), existsSync(join(kb, "chat/attachments/a.png"))]).toEqual([false, true]);
    expect(["chat/chats/m1.jsonl", "_kb/local/backups/untangle-x/chat/chats/m1.jsonl", "_kb/local/trash/t1/chat/chats/m9.jsonl"].filter((p) => existsSync(join(kb, p)))).toEqual([]);
    expect(["chat/chats/a1.jsonl", "_kb/local/backups/untangle-x/chat/chats/a1.jsonl"].filter((p) => !existsSync(join(kb, p)))).toEqual([]);
    expect(text("_kb/local/backups/chat-index-v4/index.json")).not.toContain("Mei");
    expect(text("_kb/local/backups/chat-index-v4/index.json")).toContain("Ann");
  }
});

it("what an earlier person of the name left without saying whose isn't taken for a later one's", () => {
  put("chat/index.json", { schemaVersion: 4, chats: [entry("old", "Mei"), entry("other", "Mei", { person: "id-earlier" }), entry("new", "Mei", { person: MEI.id })] });
  for (const id of ["old", "other", "new"]) put(`chat/chats/${id}.jsonl`, line("Mei", 1));
  chatsLeave(kb, MEI);
  expect(readIndex(join(kb, "chat")).chats.map((c) => c.id)).toEqual(["old", "other"]);
  expect(existsSync(join(kb, "chat/chats/old.jsonl"))).toBe(true);
  chatsLeave(kb, { ...MEI, all: true });
  expect(readIndex(join(kb, "chat")).chats).toEqual([]);
});

it("nothing outside the chat folder is touched, whatever a file says", () => {
  put("precious.txt", "x");
  put("chat/index.json", { schemaVersion: 4, chats: [entry("e", "Mei", { person: MEI.id, file: "../precious.txt" })] });
  put("chat/chats/e.jsonl", `${JSON.stringify({ at: "t", by: "Mei", question: "q", answer: "a", tools: [], attachments: [{ image: "attachments/../../precious.txt" }, { image: "../precious.txt" }] })}\n`);
  chatsLeave(kb, MEI);
  expect(text("precious.txt")).toBe("x");
});

it("each store forgets them and nobody else, by the id where there is one", () => {
  const put2 = (id: string) => ({ by: "Mei", person: id });
  // Settings, and the copies of them.
  put("prefs.json", { Mei: { theme: "dark" }, Ann: { theme: "dark" } });
  put("backups/prefs-before-v3.json", { Mei: { a: 1 }, Ann: { a: 1 } });
  put("backups/prefs-before-v2.json", "{");
  new PrefsStore(kb).erase((p) => p === "Mei");
  expect([Object.keys(JSON.parse(text("prefs.json"))), JSON.parse(text("backups/prefs-before-v3.json")), text("backups/prefs-before-v2.json")]).toEqual([["Ann"], { Ann: { a: 1 } }, "{"]);
  // A yes to send something out: one of an earlier Mei isn't used by anybody, nor is it this one's.
  const c = new ConsentStore(kb);
  for (const who of [MEI, { name: "Mei", id: "id-earlier" }, { name: "Mei" }, { name: "Ann", id: "id-ann" }]) c.allow(who, "images", "h", "t");
  c.forget(MEI);
  expect(Object.keys(JSON.parse(text("cloud-consent.json")).people)).toEqual(["Mei\u0000id-earlier", "Mei", "Ann\u0000id-ann"]);
  const file = join(kb, "always.json"), at = "2026-11-01T00:00:00.000Z";
  put("always.json", { schemaVersion: 1, kbs: { "/a": [{ folder: "/x", scope: "write", at, ...put2(MEI.id) }, { folder: "/x", scope: "write", at, ...put2("id-earlier") }], "/b": [{ folder: "/x", scope: "write", at, ...put2(MEI.id) }] } });
  new AlwaysRules(file, () => "/a").forget(MEI);
  expect(Object.values(JSON.parse(text("always.json")).kbs as Record<string, { person: string }[]>).flat().map((r) => r.person)).toEqual(["id-earlier"]);
  const f = new FollowedChats(kb, kb);
  for (const p of ["Mei", "Ann"]) f.set(p, "design:x", { dir: kb, id: "c" });
  f.forget((p) => p === "Mei");
  expect([f.get("Mei", "design:x"), new FollowedChats(kb, kb).get("Mei", "design:x"), new FollowedChats(kb, kb).get("Ann", "design:x")?.id]).toEqual([undefined, undefined, "c"]);
  const asked = new AskedStore(kb), q = { kb, at, model: "m", question: "secret", dir: "chat", chat: "c" };
  asked.put("one", { ...q, person: "Mei", who: MEI.id });
  asked.put("two", { ...q, person: "Mei", who: "id-earlier" });
  asked.forget(MEI);
  expect([existsSync(join(kb, "chat-answering/one.json")), existsSync(join(kb, "chat-answering/two.json"))]).toEqual([false, true]);
  const rooms = new PeopleState(join(kb, "rooms/people.json")), tasks = new TaskPeople(join(kb, "rooms/tasks.json"));
  for (const w of [{ name: "Mei", person: MEI.id }, { name: "Ann", person: "id-ann" }]) rooms.set(w, (p) => void (p.read["r"] = at)), tasks.set("l", w, { choose: "self" });
  // By another reader, as the session does: the one that is open sees it.
  new PeopleState(join(kb, "rooms/people.json")).forget({ name: "Mei", person: MEI.id });
  new TaskPeople(join(kb, "rooms/tasks.json")).forget({ name: "Mei", person: MEI.id });
  expect([rooms.get({ name: "Mei", person: MEI.id }).read, rooms.get({ name: "Ann", person: "id-ann" }).read]).toEqual([{}, { r: at }]);
  expect([tasks.get("l", { name: "Mei", person: MEI.id }).choose, tasks.get("l", { name: "Ann", person: "id-ann" }).choose]).toEqual(["told", "self"]);
  const use = new AiUseStore(kb), t = { in: 1, cached: 0, written: 0, out: 1 };
  use.add("mei", "m", t), use.add("ann", "m", t);
  use.erase("mei");
  expect([Object.keys(JSON.parse(text("ai-use.json")).people), Object.keys(JSON.parse(text("ai-use.json")).everyone)]).toEqual([["ann"], ["m"]]);
});

it("where there is one knowledge base nobody can ask for it: the server admin removes people", () => {
  const store = new AccessStore(kb), came = store.redeem(store.invite({ person: "Mei", level: "editor", by: "t" }).code, "B")!, d = store.byToken(came.token)!.device;
  expect(() => store.askToLeave(d, "Mei")).toThrow(/server admin deletes accounts/);
  expect(existsSync(join(kb, "leaving.json"))).toBe(false);
});

it("the page says who can do it where Qixi itself can't, and shows no button that would fail", () => {
  const one = deleteAccountPage({ nonce: "n", kind: "one", host: "q.example.com", signedIn: true }), open = deleteAccountPage({ nonce: "n", kind: "open", signedIn: false });
  expect(one).toMatch(/server admin deletes accounts[\s\S]*What is deleted[\s\S]*What stays[\s\S]*Your chats with AIs/);
  // Reports, blocks and OKs (Q0420): what goes, what stays, and how long.
  for (const p of [one, deleteAccountPage({ nonce: "n", kind: "several", host: "q.example.com", signedIn: false } as never)]) {
    const [goes, stays] = p.split("What stays");
    expect(goes).toMatch(/What you said OK to, and whom you blocked[\s\S]*your name and what you wrote with them[\s\S]*answer in your own chat/);
    expect(stays).toMatch(/you reported, without your name[\s\S]*about you too: your name, the message and its files[\s\S]*30 days[\s\S]*365 days/);
  }
  expect(open).toMatch(/Nobody signs in to this Qixi/);
  for (const p of [one, open]) expect(p).not.toMatch(/<button|<script/);
});
