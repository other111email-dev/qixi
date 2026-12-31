/** What goes along when a conversation goes to another page of its person's (Q0250), and what doesn't. */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, it } from "vitest";
import { ChatHost } from "./chat.ts";

type Inside = {
  conversations: Map<string, unknown>; pendingModes: Map<string, string>; held: Map<string, unknown>;
  defaultMode(person: string): string;
  askPerson(window: string, person: string, ask: object, o: object): Promise<unknown>;
  answer(person: string, id: string, answer: string, from: object): void;
  handTo(from: string, to: string): void;
  drop(window: string, keepMode?: boolean, cards?: boolean): void;
  windowsOf(window: string): string[];
  toWindow(window: string, e: { type: string }): void;
};
let host: Inside, links: unknown[];
const talk = (window: string, mode: string) => ({
  id: "chat-of-x", window, askedIn: window, person: "ann", since: Date.now() - 1000, waiting: new Map(), allowed: new Set(), mode, actor: { kind: "agent", id: "a", model: "m" },
  route: { key: "g", config: { provider: "openai-compatible", model: "m" } }, agent: { running: false, reset() {}, stop() {}, goOnWith: (l: unknown) => links.push(l) }, link: { close: () => links.push("closed") }, model: {},
});
beforeEach(() => {
  links = [];
  host = new ChatHost(class {} as never, () => undefined, mkdtempSync(join(tmpdir(), "zhinu-hand-over-"))) as unknown as Inside;
});

it("another agent's card stays where it waits: a page opened after it was asked can't say yes by asking something in the chat", () => {
  host.conversations.set("A", talk("A", host.defaultMode("ann")));
  void host.askPerson("A", "ann", { tool: "arduino", title: "Install" }, { asker: "mcp" });
  const id = [...host.held.keys()][0]!, late = { id: "B", since: Date.now() + 5000 };
  expect(() => host.answer("ann", id, "allow", late)).toThrow(/opened after/);
  host.handTo("A", "B");
  expect([...host.conversations.keys()]).toEqual(["B"]);
  expect(() => host.answer("ann", id, "allow", late)).toThrow(/opened after/);
  // Nor is it taken back where the conversation is dropped instead.
  host.conversations.set("A", talk("A", host.defaultMode("ann")));
  host.drop("A", true, false);
  expect(host.held.has(id)).toBe(true);
  expect(links).toEqual(["closed", expect.any(Object), "closed"]); // and its agent comes anew, by the new page's sign-in
});

it("each page keeps the mode that was chosen in it", () => {
  host.conversations.set("A", talk("A", "acceptEdits"));
  host.pendingModes.set("B", "plan");
  host.handTo("A", "B");
  expect((host.conversations.get("B") as { mode: string }).mode).toBe("plan");
  host.drop("B"); // B's AI is another one now
  expect([host.pendingModes.get("A"), host.pendingModes.get("B")]).toEqual(["acceptEdits", "plan"]);
  // Nothing was chosen in B: the person's own default, not A's.
  host.pendingModes.clear();
  host.conversations.set("A", talk("A", "acceptEdits"));
  host.handTo("A", "B");
  expect((host.conversations.get("B") as { mode: string }).mode).toBe(host.defaultMode("ann"));
});

it("the old page hears that such a card is over, also while the conversation answers in the new one", async () => {
  const heard: string[] = [];
  host.windowsOf = (w) => [w];
  host.toWindow = (w, e) => void heard.push(`${w} ${e.type}`);
  host.conversations.set("A", talk("A", host.defaultMode("ann")));
  const card = host.askPerson("A", "ann", { tool: "arduino", title: "Install" }, { asker: "mcp" });
  host.handTo("A", "B");
  Object.assign((host.conversations.get("B") as { agent: object }).agent, { running: true });
  Object.assign(host.conversations.get("B")!, { tell: (e: { type: string }) => heard.push(`B ${e.type}`) });
  host.answer("ann", [...host.held.keys()][0]!, "deny", { id: "A", since: 0 });
  await card;
  expect(heard).toContain("A permission_done");
});
