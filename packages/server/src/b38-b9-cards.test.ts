/**
 * Batch 38 b9 (Qixi Q0047): cards show only the basics; what's known is the Knowledge wiki. Through the command API:
 *  - zhinu/v5: `view.show` takes only the card's Fields and Pins, and `wiki` to open the object's wiki page;
 *  - the migration (hard rule 4): an old knowledge / groups / history section asks for the wiki page instead;
 *  - a zhinu/v4 window still gets its old Knowledge section for that (it has no wiki link), and keeps "kb" words;
 *  - the agent's show_details says wiki, and no longer takes knowledge / groups / history.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { TOOLS, type ToolContext } from "@zhinu/agent";
import { type Actor, connectSession, type Events, INFO_SECTIONS, oldViewEvent, PROTOCOL, PROTOCOLS_ACCEPTED, type SessionClient, viewShowSections } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
import { madeOf, modelOf } from "./wiki.ts";
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-b9-")); // never the real knowledge base
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-b9-cfg-"));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "b9-agent", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

const settle = () => new Promise((r) => setTimeout(r, 150));
const record = <E extends keyof Events>(c: SessionClient, e: E) => {
  const got: Events[E][] = [];
  c.on(e, (d) => got.push(d));
  return got;
};

/** A window speaking an older protocol: a bare WebSocket with its own hello (the core client always says PROTOCOL). */
async function oldWindow(protocol: string) {
  const ws = new WebSocket(url);
  await new Promise<void>((r, j) => { ws.onopen = () => r(); ws.onerror = () => j(new Error("no socket")); });
  const events: { event: string; data: unknown }[] = [];
  const replies = new Map<number, (v: { result?: unknown; error?: unknown }) => void>();
  ws.onmessage = (m) => {
    const msg = JSON.parse(String(m.data)) as { id?: number; event?: string; data?: unknown; result?: unknown; error?: unknown };
    if (msg.event) events.push({ event: msg.event, data: msg.data });
    else if (msg.id !== undefined) replies.get(msg.id)?.(msg);
  };
  let n = 0;
  const call = (method: string, params: unknown) => new Promise<{ result?: unknown; error?: unknown }>((r) => { const id = ++n; replies.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
  const hello = await call("hello", { protocol, actor: ben });
  return { ws, events, call, hello };
}

describe("cards show only the basics; knowledge is the wiki (Qixi Q0047)", () => {
  it("speaks zhinu/v6 and still takes v5, v4 and older clients", () => {
    expect(PROTOCOL).toBe("zhinu/v6");
    expect(PROTOCOLS_ACCEPTED).toEqual(expect.arrayContaining(["zhinu/v6", "zhinu/v5", "zhinu/v4", "zhinu/v3", "zhinu/v2", "zhinu/v1"]));
    expect([...INFO_SECTIONS]).toEqual(["fields", "pins"]);
  });

  it("migrates old sections: knowledge, groups, history ask for the wiki; the card keeps Fields and Pins; anything else is dropped", () => {
    expect(viewShowSections(["fields", "knowledge"])).toEqual({ sections: ["fields"], wiki: true });
    expect(viewShowSections(["groups"])).toEqual({ sections: [], wiki: true });
    expect(viewShowSections(["history", "pins"])).toEqual({ sections: ["pins"], wiki: true });
    expect(viewShowSections(["pins", "fields"], undefined)).toEqual({ sections: ["fields", "pins"], wiki: false });
    expect(viewShowSections(["chains", 3, null], true)).toEqual({ sections: [], wiki: true });
    expect(viewShowSections(undefined)).toEqual({ sections: [], wiki: false });
    // Twice is the same as once.
    const once = viewShowSections(["knowledge", "fields"]);
    expect(viewShowSections(once.sections, once.wiki)).toEqual(once);
    // Down to a v4 window: the wiki as its old Knowledge section.
    expect(oldViewEvent({ anchor: { type: "net", name: "GND" }, sections: ["fields"], by: ben, wiki: true })).toEqual({ anchor: { type: "net", name: "GND" }, sections: ["fields", "knowledge"], by: ben });
    expect(oldViewEvent({ anchor: { type: "net", name: "GND" }, sections: [], by: ben })).toEqual({ anchor: { type: "net", name: "GND" }, sections: [], by: ben });
  });

  it("view.show carries wiki to a v5 window, and a v4 window gets its old Knowledge section and keeps saying kb", async () => {
    const w = await connectSession(url, ben, WebSocket as never);
    await w.call("cell.open", { id: "fixture/rc_filter" });
    const bot = await connectSession(url, agent, WebSocket as never, 5000, undefined, { follow: w.hello.connection });
    const seen = record(w, "view");
    const { anchors } = await bot.call("query.resolve", { target: "R1" });
    // A v4 agent's old section (the server takes it from any client).
    expect((await bot.call("view.show", { anchor: anchors[0]!, sections: ["knowledge", "fields"] as never })).delivered).toBe(1);
    await bot.call("view.show", { anchor: anchors[0]!, sections: ["pins"], wiki: true });
    await bot.call("view.show", { anchor: anchors[0]!, sections: [] });
    await settle();
    expect(seen.map((v) => ({ sections: v.sections, wiki: v.wiki }))).toEqual([{ sections: ["fields"], wiki: true }, { sections: ["pins"], wiki: true }, { sections: [], wiki: undefined }]);

    const old = await oldWindow("zhinu/v4");
    expect(old.hello.error).toBeUndefined();
    await old.call("cell.open", { id: "fixture/rc_filter" });
    const bot4 = await connectSession(url, { ...agent, id: "b9-agent-4" }, WebSocket as never, 5000, undefined, { follow: (old.hello.result as { connection: string }).connection });
    await bot4.call("view.show", { anchor: anchors[0]!, sections: [], wiki: true });
    await settle();
    const views = old.events.filter((e) => e.event === "view").map((e) => e.data as { sections: string[]; wiki?: boolean });
    expect(views).toHaveLength(1);
    expect(views[0]!.sections).toEqual(["knowledge"]);
    expect(views[0]!.wiki).toBeUndefined();
    // v4 still says "kb" (D0472): its words aren't turned back to "workspace" by the bump.
    const feats = (await old.call("features.list", {})).result as { source?: string } | undefined;
    expect(feats?.source).not.toBe("workspace");
    old.ws.close();
    bot4.close();
    bot.close();
    w.close();
  });

  it("oldViewEvent is total: no list of sections is none, and Knowledge is added once (fixK9)", () => {
    const a = { type: "net", name: "GND" } as const;
    expect(oldViewEvent({ anchor: a, sections: undefined as never, by: ben, wiki: true })).toEqual({ anchor: a, sections: ["knowledge"], by: ben });
    expect(oldViewEvent({ anchor: a, sections: ["knowledge"], by: ben, wiki: true })).toEqual({ anchor: a, sections: ["knowledge"], by: ben });
    expect(oldViewEvent({ anchor: a, sections: "fields" as never, by: ben })).toEqual({ anchor: a, sections: [], by: ben });
  });

  it("a Niulang feature's maker and reasons and a face's maker are read for its wiki page (the card's folds until Q0047, fixK9)", () => {
    const dir = mkdtempSync(join(tmpdir(), "zhinu-b9-3d-"));
    mkdirSync(join(dir, "views", "3d"), { recursive: true });
    const lines = [
      { kind: "3d", bodies: { b1: { title: "Base", features: ["f1"] } } },
      { id: "f1", kind: "feature", title: "Pocket", feature: "pocket", body: "b1", depth: 3, reasons: [{ text: "to save material", by: "claude-opus-5-5", at: "2026-12-03T09:00:00Z", action: "add", proposed: true }, { by: "x" }], prov: { by: "claude-opus-5-5", at: "2026-12-03T09:00:00Z", origin: "ai", verification: { level: "unverified" } } },
      { id: "ref-1", kind: "named-ref", name: "Floor", body: "b1", about: [{ subject: "feature:f1" }], prov: { by: "Ben", date: "2026-12-04T08:00:00Z", verified: true } },
    ];
    writeFileSync(join(dir, "views", "3d", "3d.jsonl"), lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
    const m = modelOf(dir)!;
    expect(m.features![0]).toMatchObject({ id: "f1", params: { depth: 3 }, made: { by: "claude-opus-5-5", at: "2026-12-03T09:00:00Z", verification: "unverified" }, reasons: [{ text: "to save material", by: "claude-opus-5-5", action: "add", proposed: true }] });
    expect(m.features![0]!.reasons).toHaveLength(1); // a reason with no text isn't one
    expect(m.faces![0]).toMatchObject({ id: "ref-1", feature: "f1", made: { by: "Ben", at: "2026-12-04T08:00:00Z", verification: "verified" } });
  });

  it("a part's own history (the card's History until Q0047) is on its wiki page (fixK9)", async () => {
    const made = madeOf({ origin: "ai", createdBy: agent, createdAt: "2026-12-01T10:00:00Z", why: "the filter", modifiedBy: ben, modifiedAt: "2026-12-02T11:00:00Z", verification: { level: "verified", stale: false, history: [{ level: "verified", by: "Ben", at: "2026-12-02T11:00:00Z" }] } } as never);
    expect(made).toMatchObject({ by: expect.stringContaining("test-model"), at: "2026-12-01T10:00:00Z", why: "the filter", changedBy: "Ben", verification: "verified by Ben" });
    expect(madeOf(undefined)).toBeUndefined();

    const w = await connectSession(url, ben, WebSocket as never);
    await w.call("cell.open", { id: "fixture/rc_filter" });
    const { anchors } = await w.call("query.resolve", { target: "R1" });
    const r1 = (anchors[0] as { id: string }).id;
    // A first write makes the cell's folder in the knowledge base (the wiki reads the folder).
    await w.call("dispatch", { commands: { type: "knowledge.add", args: { target: { type: "symbol", id: r1 }, kind: "role", text: "Series resistor." } } });
    const page = await w.call("knowledge.wiki", { page: `part:${r1}` });
    const rows = page.page.infobox!.rows.map((r) => ("section" in r ? `## ${r.section}` : r.label));
    expect(rows).toEqual(expect.arrayContaining(["## History", "Made by", "Verification"]));
    w.close();
  });

  it("show_details takes only Fields and Pins, and wiki opens the page", async () => {
    const t = TOOLS.find((x) => x.name === "show_details")!;
    expect(t.input.safeParse({ target: "R1", sections: ["knowledge"] }).success).toBe(false);
    expect(t.input.safeParse({ target: "R1", sections: ["fields", "pins"], wiki: true }).success).toBe(true);
    const w = await connectSession(url, ben, WebSocket as never);
    await w.call("cell.open", { id: "fixture/rc_filter" });
    const bot = await connectSession(url, agent, WebSocket as never, 5000, undefined, { follow: w.hello.connection });
    const seen = record(w, "view");
    const ctx: ToolContext = { call: (m, p) => bot.call(m, p), project: async () => (await bot.call("state.get", {}))?.project };
    const said = await t.run(t.input.parse({ target: "R1", wiki: true }) as never, ctx);
    expect(String(said)).toContain("Knowledge wiki page");
    await settle();
    expect(seen.at(-1)).toMatchObject({ sections: [], wiki: true, anchor: { type: "symbol" } });
    bot.close();
    w.close();
  });
});
