/** What keeps a knowledge base's process from being stopped (Qixi Q0112): work that would be lost, and programs that are connected. */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectSession, type ModuleManifest } from "@zhinu/core";
import { afterAll, expect, it } from "vitest";
import { memorySocket } from "./memory.ts";
import { Session } from "./session.ts";

const HOUR = 3600_000;
const made: Session[] = [], had = process.env.ZHINU_FEATURES;
afterAll(() => {
  for (const s of made) s.close();
  if (had === undefined) delete process.env.ZHINU_FEATURES;
  else process.env.ZHINU_FEATURES = had;
});

it("an add-on's calculation, a call without its answer, and a program that only waits", async () => {
  process.env.ZHINU_FEATURES = "slowly";
  let runs = false, go!: () => void;
  const manifest = { id: "slowly", name: "Slowly", description: "For this test.", depends: [], decisions: [], why: "tests", methods: ["slowly.go"], events: [], cli: [], panels: [], knowledge: { kinds: [], paths: [] } } satisfies ModuleManifest;
  const s = new Session({}, { workspace: mkdtempSync(join(tmpdir(), "qixi-work-")), configDir: mkdtempSync(join(tmpdir(), "qixi-work-cfg-")), addons: [{ manifest, handlers: () => ({ "slowly.go": () => new Promise<void>((ok) => (go = ok)) }), working: () => runs }] });
  made.push(s);
  expect(s.working()).toEqual({ work: false, waits: false }); // its own chat's connection isn't one
  runs = true;
  expect(s.working()).toMatchObject({ work: true, whose: [], unsaid: true }); // an add-on doesn't say whose
  runs = false;
  const c = await connectSession("mem://", { kind: "agent", id: "chat-1", model: "a-model", provider: "test", onBehalfOf: "Mei" }, memorySocket((ws) => s.connect(ws)));
  expect(s.working()).toEqual({ work: false, waits: true });
  expect(s.working(Date.now() + 5 * HOUR).waits).toBe(false);
  const asked = c.call("slowly.go" as never, {} as never);
  await expect.poll(() => s.working().work).toBe(true);
  expect(s.working(Date.now() + 2 * HOUR).work).toBe(false); // it may wait for a yes that never comes
  go();
  await asked;
  expect(s.working().work).toBe(false);
  c.close();
  await expect.poll(() => s.working().waits).toBe(false);
});
