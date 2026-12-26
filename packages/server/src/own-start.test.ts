/** On a Qixi where people sign in, new things start as a person's own (Q0074); on one's own computer nothing differs. */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, projectForNew, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { WebSocket as WS } from "ws";
import { Gate } from "./access/gate.ts";
import { AccessStore } from "./access/store.ts";
import { serve } from "./index.ts";

const KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_KB = KB;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "all";
const REPO = join(import.meta.dirname, "../../..");
const store = new AccessStore(), gate = new Gate({ signIn: true, store });
let http: Server, port = 0;
const open: SessionClient[] = [];
const human = (id: string): Actor => ({ kind: "human", id });
const agent = (id: string): Actor => ({ kind: "agent", id, model: "m", provider: "p" });
const headers = (person: string) => {
  const { token } = store.redeem(store.invite({ person, level: "editor", by: "test" }).code, "")!;
  return { cookie: `qixi_device_${port}=${token}`, origin: `http://127.0.0.1:${port}` };
};
async function connect(h: Record<string, string>, actor: Actor, follow?: string): Promise<SessionClient> {
  const Socket = class extends WS { constructor(url: string) { super(url, { headers: h }); } };
  const c = await connectSession(`ws://127.0.0.1:${port}/rpc`, actor, Socket as never, 5000, undefined, follow ? { follow } : undefined);
  open.push(c);
  return c;
}
beforeAll(async () => {
  http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") }, { gate });
  port = (http.address() as AddressInfo).port;
});
afterAll(() => {
  for (const c of open) c.close();
  http.close();
});

it("each adds their own copy of an example, a new window opens nobody's cell, and a project is known to be another's", { timeout: 120_000 }, async () => {
  const mh = headers("Mei"), ah = headers("Ann");
  const mei = await connect(mh, human("Mei"));
  const row = async (c: SessionClient, id = "blink") => (await c.call("examples.list", { app: "niulang" })).examples.find((x) => x.id === id)!;
  expect(await mei.call("examples.add", { id: "blink" })).toEqual({ designId: "my/blink", made: true });
  await mei.call("cell.open", { id: "my/blink" });

  // Ann arrives: no cell of Mei's, nothing of it read, and the example is still offered.
  const ann = await connect(ah, human("Ann"));
  expect(ann.hello.designId ?? ann.hello.recentDesignId).toBeUndefined();
  expect(await ann.call("state.get", {})).toBeNull();
  const opened: string[] = [];
  ann.on("opened", (e) => opened.push(e.designId));
  // Her agent is on no cell either.
  const hers = await connect(ah, agent("ann-agent"), ann.hello.connection);
  expect(hers.hello.designId).toBeUndefined();
  expect((await row(mei)).cell).toBe("my/blink");
  expect((await row(ann)).cell).toBeUndefined();
  expect((await ann.call("cells.list", {})).find((c) => c.id === "my/blink")).toMatchObject({ by: "Mei" });

  // A new cell's project isn't Mei's by default.
  const projects = await ann.call("projects.list", {});
  expect(projects.find((p) => p.folder === "blink")).toMatchObject({ by: "Mei", others: true });
  expect(projectForNew("my/blink", projects)).toBeUndefined();
  expect(projectForNew("my/blink", await mei.call("projects.list", {}))).toBe("blink");

  // A copy of her own, whatever is clicked twice; Mei's keeps every byte.
  const readme = join(KB, "projects/blink/blink/README.md"), before = readFileSync(readme, "utf8");
  expect(before).toMatch(/^exampleBy: "?Mei"?$/m);
  const two = await Promise.all([ann.call("examples.add", { id: "blink" }), ann.call("examples.add", { id: "blink" })]);
  expect(two.map((x) => x.designId)).toEqual(["my/blink-2", "my/blink-2"]);
  expect(two.filter((x) => x.made)).toHaveLength(1);
  expect(readFileSync(readme, "utf8")).toBe(before);
  expect(await mei.call("examples.add", { id: "blink" })).toEqual({ designId: "my/blink", made: false });
  expect(await ann.call("examples.add", { id: "blink" })).toEqual({ designId: "my/blink-2", made: false });
  expect((await row(ann)).cell).toBe("my/blink-2");

  // Nothing is locked: Ann opens Mei's when she wants to, and a new window of hers is offered what she has open.
  await ann.call("cell.open", { id: "my/blink" });
  expect((await ann.call("state.get", {}))!.designId).toBe("my/blink");
  expect((await connect(ah, human("Ann"))).hello.recentDesignId).toBe("my/blink");
  expect(opened).toEqual(["my/blink"]);

  // An assembly, and a copy from before copies said whose they are: by who made its project.
  expect(await mei.call("examples.add", { id: "pendulum" })).toMatchObject({ item: "pendulum", made: true });
  expect((await row(ann, "pendulum")).cell).toBeUndefined();
  expect(await ann.call("examples.add", { id: "pendulum" })).toMatchObject({ item: "pendulum-2", made: true });
  writeFileSync(readme, before.replace(/^exampleBy: .*\n/m, ""));
  expect((await row(mei)).cell).toBe("my/blink");
  expect((await ann.call("cells.list", {})).find((c) => c.id === "my/blink")!.by).toBe("Mei");
});

it("two people adding one example at the same moment each get theirs", { timeout: 60_000 }, async () => {
  const [a, b] = await Promise.all(["Mei", "Ann"].map((n) => connect(headers(n), human(n))));
  const both = await Promise.all([a!.call("examples.add", { id: "oled" }), b!.call("examples.add", { id: "oled" })]);
  expect(both.map((x) => x.designId).sort()).toEqual(["my/oled", "my/oled-2"]);
  expect(both.every((x) => x.made)).toBe(true);
});

it("a cell a person's agent made is that person's", { timeout: 60_000 }, async () => {
  const h = headers("Olga"), olga = await connect(h, human("Olga")), hers = await connect(h, agent("olga-agent"), olga.hello.connection);
  const { designId } = await hers.call("cell.create", { name: "Olga's filter" });
  const mine = await olga.call("projects.list", {});
  expect(projectForNew(designId, mine)).toBeDefined();
  expect(mine.find((p) => p.folder === projectForNew(designId, mine))).toMatchObject({ by: "Olga" });
});
