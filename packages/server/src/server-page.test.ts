/** What the Server page says needs a look (Q0082). */
import type { AiState, BackupsState, ServerState } from "@zhinu/core";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ServerPage, type ServerPageHost } from "./server-page.ts";

const ai = (o: Partial<AiState> = {}): AiState => ({ models: [], keys: [], people: [], off: false, ...o }) as AiState;
const none: ServerPageHost = {
  kb: mkdtempSync(join(tmpdir(), "zhinu-page-")), people: () => [{ name: "Mei", level: "editor" }], here: () => true, ai: () => ai(), jobs: () => [], stopJob: () => undefined,
  live: () => [], stopLive: async () => undefined, backups: () => undefined, floor: () => 0, niulangOff: () => false, keysLeft: () => false,
};
const look = async (o: Partial<ServerPageHost>): Promise<ServerState["look"]> => (await new ServerPage({ ...none, ...o }).state()).look;
const model = { id: "m1", name: "Sonnet 5.6", where: "anthropic", model: "x", unit: "$", limits: { day: 2 }, used: 5, price: { in: 1, out: 1 } } as AiState["models"][number];

describe("the Server page", () => {
  it("a removed person's key that is still there is said, without whose or where", async () => {
    expect(await look({ keysLeft: () => true })).toMatchObject([{ kind: "key", text: expect.stringMatching(/somebody who was removed is still/) }]);
  });
  it("nothing needs a look on a server in order", async () => {
    expect(await look({})).toEqual([]);
    expect((await new ServerPage(none).state()).people).toEqual([{ name: "Mei", level: "editor", here: true }]);
  });

  it("a reached limit, with who asked; not while AI is off", async () => {
    const people = [{ name: "Mei", may: ["m1"], own: {}, asks: ["m1"], use: { m1: { unit: "$", amount: { h5: 0, day: 2, week: 2, month: 2 }, full: { span: "day", until: "2026-12-26T00:00:00.000Z" } } } }] as unknown as AiState["people"];
    const [l] = await look({ ai: () => ai({ models: [model], people }) });
    expect(l).toMatchObject({ kind: "limit", person: "Mei", model: "m1", raise: true, ask: true });
    expect(l!.text).toBe("Mei has used up today's AI credits for Sonnet 5.6, and asks for more.");
    expect((await look({ ai: () => ai({ models: [model], people, off: true }) })).map((x) => x.kind)).toEqual(["off"]);
  });

  it("everyone's month can't be raised from here", async () => {
    expect((await look({ ai: () => ai({ models: [{ ...model, everyone: 5 }] }) }))[0]).toEqual({ kind: "limit", model: "m1", text: "Sonnet 5.6 is used up for this month, by everyone together." });
  });

  it("a backup that failed or is old, a full disk, Niulang off", async () => {
    const b = { files: [], old: true, lastGood: "2026-12-20T03:30:00.000Z", last: { ok: false, why: "no space" } } as unknown as BackupsState;
    expect((await look({ backups: () => b })).map((l) => l.text)).toEqual(["The last backup failed: no space.", "The last good backup is more than two days old."]);
    expect((await look({ floor: () => Number.MAX_SAFE_INTEGER, niulangOff: () => true })).map((l) => l.kind)).toEqual(["disk", "niulang"]);
  });

  it("stops a job or a live run by its id, and says when it has ended", async () => {
    const stopped: string[] = [];
    const page = new ServerPage({ ...none, live: () => [{ id: "r1", by: "Mei", what: "Blink" }], stopLive: async (id) => void stopped.push(id), jobs: () => [{ id: "j1", label: "Autoroute", state: "running", startedAt: "2026-12-25T00:00:00.000Z" }] as never, stopJob: (id, by) => void stopped.push(`${id} by ${by}`) });
    const h = page.handlers(() => "Ben");
    await h["server.stop"]({ id: "r1" }, {});
    await h["server.stop"]({ id: "j1" }, {});
    expect(stopped).toEqual(["r1", "j1 by Ben"]);
    await expect(h["server.stop"]({ id: "gone" }, {})).rejects.toThrow("ended already");
  });
});
