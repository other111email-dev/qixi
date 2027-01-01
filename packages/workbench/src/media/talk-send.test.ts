/** Releasing the talk key sends the words and the drawing at once (D0356): plain code, typed words, no model. */
import type { ChatAttachment, SpokenWord } from "@zhinu/core";
import { afterEach, describe, expect, it } from "vitest";
import { drawMode } from "../ink/draw-mode.ts";
import { talkInk } from "./talk-ink.ts";
import { beginTalk, createTalkInsert, deliverRelease, finishTalk, type InkForChat, inkToChat, planRelease, talkAutoSend, type TalkChat, viewStrokesText } from "./talk-send.ts";

const arrow: ChatAttachment = { title: "Ink on the 3D view of Cube", text: "an arrow into the top face", overlays: ["ink-1"] };
const inkOf = (list = [arrow]) => {
  const out = { commits: 0 } as InkForChat & { commits: number };
  out.attachments = list;
  out.commit = () => void out.commits++;
  return out;
};
// "hole this way through": "this way" said while the arrow was drawn (1.0 – 1.6 s).
const words: SpokenWord[] = [
  { word: " hole", start: 0.2, end: 0.5 },
  { word: " this", start: 0.9, end: 1.1 },
  { word: " way", start: 1.1, end: 1.3 },
  { word: " through", start: 1.5, end: 1.9 },
];
const stroke = { start: 1.0, end: 1.6, chip: "drew an arrow into the top face", ref: { id: "s1" } };

/** A chat that records what was done to it. */
function recorder() {
  const log: string[] = [];
  const chat: TalkChat = {
    attachInk: (l) => void log.push(`attach ${l.map((a) => a.title).join(", ")}`),
    send: async (t, refs) => void log.push(`send ${t}${refs.length ? ` [${refs.length} ref]` : ""}`),
    review: (t, refs) => void log.push(`review ${t}${refs.length ? ` [${refs.length} ref]` : ""}`),
    words: (t) => void log.push(`words ${t}`),
    say: (t) => void log.push(`say ${t}`),
  };
  return { log, chat };
}

afterEach(() => {
  drawMode.set(false);
  talkInk.end();
});

describe("planRelease", () => {
  it("sends the words with the chip where it was said, and the ink, at once", () => {
    const ink = inkOf();
    const r = planRelease({ text: "hole this way through", words, strokes: [stroke], ink, auto: true });
    expect(r).toEqual({ kind: "send", text: "hole this ⟨drew an arrow into the top face⟩ way through", refs: [{ id: "s1" }], ink });
  });
  it("without ink, words alone go the words path, as before", () => {
    expect(planRelease({ text: " rotate ", strokes: [], auto: true })).toEqual({ kind: "words", text: "rotate" });
    expect(planRelease({ text: "  ", strokes: [], auto: true })).toEqual({ kind: "nothing" });
  });
  it("strokes with no ink to send (a board sketch): chips into the input, as D0165", () => {
    expect(planRelease({ text: "this one", strokes: [stroke], auto: true })).toMatchObject({ kind: "review", text: "this one ⟨drew an arrow into the top face⟩" });
  });
  it("auto-send off: words into the input, ink attached", () => {
    const ink = inkOf();
    expect(planRelease({ text: "deeper", strokes: [], ink, auto: false })).toEqual({ kind: "review", text: "deeper", refs: [], ink });
  });
  it("ink but nothing said and nothing drawn while talking: the ink waits, nothing sent", () => {
    expect(planRelease({ text: "", strokes: [], ink: inkOf(), auto: true })).toMatchObject({ kind: "review", text: "" });
  });
  it("nothing said but drawn while talking: the chips are the message", () => {
    expect(planRelease({ text: "", strokes: [stroke], ink: inkOf(), auto: true })).toMatchObject({ kind: "send", text: "⟨drew an arrow into the top face⟩" });
  });
  it("the setting: auto unless the person chose review", () => {
    expect(talkAutoSend(undefined)).toBe(true);
    expect(talkAutoSend({})).toBe(true);
    expect(talkAutoSend({ talkSend: "review" })).toBe(false);
  });
});

describe("deliverRelease", () => {
  it("send: ink attached and marked shown, then one message with the refs", async () => {
    const { log, chat } = recorder();
    const ink = inkOf();
    await deliverRelease({ kind: "send", text: "hole this ⟨…⟩ way through", refs: [{ id: "s1" }], ink }, chat);
    expect(log).toEqual(["attach Ink on the 3D view of Cube", "send hole this ⟨…⟩ way through [1 ref]"]);
    expect(ink.commits).toBe(1);
  });
  it("review: ink attached, words into the input, nothing sent", async () => {
    const { log, chat } = recorder();
    await deliverRelease({ kind: "review", text: "deeper", refs: [], ink: inkOf() }, chat);
    expect(log).toEqual(["attach Ink on the 3D view of Cube", "review deeper"]);
  });
  it("words and nothing", async () => {
    const { log, chat } = recorder();
    await deliverRelease({ kind: "words", text: "undo" }, chat);
    await deliverRelease({ kind: "nothing" }, chat);
    expect(log).toEqual(["words undo", "say 🎤 Didn't catch that."]);
  });
});

describe("finishTalk", () => {
  it("Draw on, a stroke while talking, release: one message with words, chip and ink (scripted words)", async () => {
    const ink = inkOf();
    const off = inkToChat.register(async (o) => (o.since ? ink : undefined));
    drawMode.set(true);
    talkInk.begin(1000);
    talkInk.zero(1000);
    talkInk.add(2000, 2600, stroke.chip, stroke.ref);
    let askedWords = false;
    const r = await finishTalk(async (w) => ((askedWords = w), { text: "hole this way through", words }), { auto: true });
    off();
    expect(askedWords).toBe(true);
    const { log, chat } = recorder();
    await deliverRelease(r, chat);
    expect(log).toEqual(["attach Ink on the 3D view of Cube", "send hole this ⟨drew an arrow into the top face⟩ way through [1 ref]"]);
  });
  it("speaking again while the first words are written down: each talk has its own chips", async () => {
    let heard: (t: string) => void = () => undefined;
    await beginTalk(async () => undefined);
    talkInk.point(0, 1, "tapped R1");
    const first = finishTalk(() => new Promise((ok) => (heard = (text) => ok({ text }))), { auto: true });
    await beginTalk(async () => undefined);
    talkInk.point(0, 1, "tapped C1");
    heard("this");
    expect(await first).toMatchObject({ text: "this ⟨tapped R1⟩" });
    expect(await finishTalk(async () => ({ text: "that" }), { auto: true })).toMatchObject({ text: "that ⟨tapped C1⟩" });
  });
  it("Draw off and nothing drawn: ink isn't looked for, words go as before", async () => {
    let asked = 0;
    const off = inkToChat.register(async () => (asked++, inkOf()));
    const r = await finishTalk(async () => ({ text: "what is this part" }), { auto: true });
    off();
    expect(asked).toBe(0);
    expect(r).toEqual({ kind: "words", text: "what is this part" });
  });
  it("Draw on with new ink from before the talk: sent with the words", async () => {
    const off = inkToChat.register(async () => inkOf());
    drawMode.set(true);
    const r = await finishTalk(async () => ({ text: "make this a pocket" }), { auto: true });
    off();
    expect(r.kind).toBe("send");
  });
  it("a collector with nothing new: words alone", async () => {
    const off = inkToChat.register(async () => ({ attachments: [], commit() {} }));
    drawMode.set(true);
    expect(await finishTalk(async () => ({ text: "hi" }), { auto: true })).toEqual({ kind: "words", text: "hi" });
    off();
  });
});

describe("viewStrokesText", () => {
  it("gives a 3D view's strokes with item, camera and size, as niulang_draw_read takes them", () => {
    const space = { type: "view" as const, item: "cube", camera: { position: [1, 2, 3], target: [0, 0, 0] }, size: [800, 600] as [number, number] };
    const t = viewStrokesText(space as never, [{ id: "a", width: 2, color: "red", tool: "pen" as const, points: [{ x: 1.234, y: 5.678 }, { x: 10, y: 20 }] }]);
    expect(t).toContain("niulang_draw_read");
    const json = JSON.parse(t!.slice(t!.indexOf("{")));
    expect(json).toEqual({ item: "cube", camera: { position: [1, 2, 3], target: [0, 0, 0] }, size: [800, 600], strokes: [[{ x: 1.2, y: 5.7 }, { x: 10, y: 20 }]] });
  });
  it("thins long strokes to 200 points, and says nothing for other places", () => {
    const space = { type: "view" as const, item: "cube", camera: { position: [1, 2, 3], target: [0, 0, 0] }, size: [800, 600] as [number, number] };
    const pts = Array.from({ length: 1000 }, (_, i) => ({ x: i, y: i }));
    const json = JSON.parse(viewStrokesText(space as never, [{ id: "a", width: 2, color: "red", tool: "pen" as const, points: pts }])!.split(": ").slice(1).join(": "));
    expect(json.strokes[0]).toHaveLength(200);
    expect(json.strokes[0][199]).toEqual({ x: 999, y: 999 });
    expect(viewStrokesText({ type: "sheet", path: "/" }, [])).toBeUndefined();
  });
});

describe("createTalkInsert", () => {
  it("hands words to the input once", () => {
    const ins = createTalkInsert();
    let n = 0;
    ins.subscribe(() => n++);
    ins.put("deeper ⟨an arrow⟩");
    expect(n).toBe(1);
    expect(ins.take()).toBe("deeper ⟨an arrow⟩");
    expect(ins.take()).toBeUndefined();
  });
});
