/** On a Qixi where people sign in, new things start as a person's own (Q0074); on one's own computer nothing differs. */
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

it("an example that is there is the one everybody opens; a new window opens nobody's cell, and a project is known to be another's", { timeout: 120_000 }, async () => {
  const mh = headers("Mei"), ah = headers("Ann");
  const mei = await connect(mh, human("Mei"));
  const row = async (c: SessionClient, id = "blink") => (await c.call("examples.list", { app: "niulang" })).examples.find((x) => x.id === id)!;
  expect(await mei.call("examples.add", { id: "blink" })).toEqual({ designId: "blink", made: true });
  await mei.call("cell.open", { id: "my/blink" });

  // Ann arrives: on no cell of Mei's, and nothing of it read.
  const ann = await connect(ah, human("Ann"));
  expect(ann.hello.designId ?? ann.hello.recentDesignId).toBeUndefined();
  expect(await ann.call("state.get", {})).toBeNull();
  const opened: string[] = [];
  ann.on("opened", (e) => opened.push(e.designId));
  // Her agent is on no cell either.
  const hers = await connect(ah, agent("ann-agent"), ann.hello.connection);
  expect(hers.hello.designId).toBeUndefined();
  expect((await ann.call("cells.list", {})).find((c) => c.id === "blink")).toMatchObject({ by: "Mei" });

  // A new cell's project isn't Mei's by default.
  const projects = await ann.call("projects.list", {});
  expect(projects.find((p) => p.folder === "blink.cell")).toMatchObject({ by: "Mei", others: true });
  expect(projectForNew("my/blink", projects)).toBeUndefined();
  // It stands by itself under projects/, so it holds no other cell, for Mei neither (Qixi Q0577).
  expect(projectForNew("my/blink", await mei.call("projects.list", {}))).toBeUndefined();

  // The example is that one for her too, by hand and by her agent: no second copy, and Mei's keeps every byte.
  const readme = join(KB, "projects/blink.cell/README.md"), before = readFileSync(readme, "utf8");
  expect(before).toMatch(/^exampleBy: "?Mei"?$/m);
  expect([(await row(mei)).cell, (await row(ann)).cell]).toEqual(["blink", "blink"]);
  for (const c of [mei, ann, hers]) expect(await c.call("examples.add", { id: "blink" })).toEqual({ designId: "blink", made: false });
  expect(existsSync(join(KB, "projects/blink-2"))).toBe(false);
  expect(readFileSync(readme, "utf8")).toBe(before);

  // What one changes, the other has.
  await ann.call("cell.open", { id: "blink" });
  expect((await ann.call("state.get", {}))!.designId).toBe("blink");
  const sheet = (await ann.call("state.get", {}))!.project.rootFile;
  const heard = new Promise<string>((r) => mei.on("txn", (t) => r(t.actor.id)));
  await ann.call("dispatch", { commands: { type: "label.add", args: { sheet, kind: "local", text: "FROM_ANN", at: { x: 50.8, y: 50.8 } } } as never, why: "test" });
  expect(await heard).toBe("Ann");
  expect(JSON.stringify((await mei.call("state.get", {}))!.project)).toContain("FROM_ANN");
  expect((await connect(ah, human("Ann"))).hello.recentDesignId).toBe("blink");
  expect(opened).toEqual(["blink"]);

  // An assembly is one for everybody too.
  expect(await mei.call("examples.add", { id: "pendulum" })).toMatchObject({ item: "pendulum", made: true });
  expect((await row(ann, "pendulum")).cell).toBe("pendulum");
  expect(await ann.call("examples.add", { id: "pendulum" })).toMatchObject({ item: "pendulum", made: false });
});

it("two people adding one example at the same moment have one", { timeout: 60_000 }, async () => {
  const [a, b] = await Promise.all(["Mei", "Ann"].map((n) => connect(headers(n), human(n))));
  const both = await Promise.all([a!.call("examples.add", { id: "oled" }), b!.call("examples.add", { id: "oled" })]);
  expect(both.map((x) => x.designId)).toEqual(["oled", "oled"]);
  expect(both.filter((x) => x.made)).toHaveLength(1);
});

it("copies from before stay; everybody opens the same one, whoever made which and wherever its folder is", { timeout: 60_000 }, async () => {
  const mei = await connect(headers("Mei"), human("Mei")), ann = await connect(headers("Ann"), human("Ann"));
  expect((await mei.call("examples.add", { id: "display" })).designId).toBe("display");
  const copy = (n: number, by: string, folder: string) => {
    const to = join(KB, "projects", folder, `${folder}.cell`);
    cpSync(join(KB, "projects/display.cell"), to, { recursive: true });
    writeFileSync(join(to, "README.md"), readFileSync(join(to, "README.md"), "utf8").replace(/^id: .*$/m, `id: display-${n}`).replace(/^exampleBy: .*$/m, `exampleBy: ${by}`));
  };
  copy(10, "Ann", "a-first-in-the-folder"); // as Q0074 made them, one a person
  copy(2, "Ann", "b-second");
  const cell = async (c: SessionClient) => (await c.call("examples.add", { id: "display" })).designId;
  expect([await cell(mei), await cell(ann)]).toEqual(["display", "display"]);
  rmSync(join(KB, "projects/display.cell"), { recursive: true });
  expect([await cell(mei), await cell(ann)]).toEqual(["display-2", "display-2"]);
  expect(existsSync(join(KB, "projects/a-first-in-the-folder/a-first-in-the-folder.cell/README.md"))).toBe(true);
  // The newer version of the example goes before the name (Q0077).
  const old = join(KB, "projects/b-second/b-second.cell/README.md");
  writeFileSync(old, readFileSync(old, "utf8").replace(/^exampleVersion: .*\n/m, ""));
  expect([await cell(mei), await cell(ann)]).toEqual(["display-10", "display-10"]);
});

it("a cell a person's agent made is that person's", { timeout: 60_000 }, async () => {
  const h = headers("Olga"), olga = await connect(h, human("Olga")), hers = await connect(h, agent("olga-agent"), olga.hello.connection);
  const { designId } = await hers.call("cell.create", { name: "Olga's filter" });
  const mine = await olga.call("projects.list", {});
  const its = mine.find((p) => p.cells?.includes(designId));
  expect(its).toMatchObject({ by: "Olga", lone: true });
  expect(its?.others).toBeUndefined();
});
