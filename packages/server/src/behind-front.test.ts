/** What one knowledge base's process sees of the server's sign-in files (Qixi Q0112); the way in is held by apps/qixi/src/front/front.test.ts. */
import { mkdirSync, mkdtempSync, realpathSync, statfsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { accessHandlers } from "./access/handlers.ts";
import { ServiceSettings } from "./access/services.ts";
import { GITHUB_APP } from "./access/stand-in-services.ts";
import { DEFAULT_LIMITS } from "./access/server-mode.ts";
import { AccessStore } from "./access/store.ts";
import { GateBehindFront } from "./behind-front.ts";
import { secrets } from "./fence.ts";
import { ServerPage } from "./server-page.ts";

afterEach(() => void vi.unstubAllEnvs());

it("who asks to join is compared with everybody on the server, not only with those of this knowledge base", () => {
  const dir = mkdtempSync(join(tmpdir(), "qixi-behind-")), store = new AccessStore(dir);
  store.several = true;
  for (const [person, level] of [["Ben", "owner"], ["Mei", "editor"]] as const) store.redeem(store.invite({ person, level, by: "t" }).code, "t");
  new ServiceSettings(dir).set("github", GITHUB_APP);
  store.setAsking(true);
  store.ask({ service: "github", sub: "1", name: "mei" });
  const gate = new GateBehindFront({ server: { origin: "https://q.example.com", host: "q.example.com", limits: DEFAULT_LIMITS }, signInDir: dir, key: "k", prefix: "" });
  try {
    gate.setMembers([{ id: store.personId("Ben")!, level: "owner" }]);
    expect(gate.store.people().map((p) => p.name)).toEqual(["Ben"]);
    expect(gate.asking()?.waiting).toEqual([expect.objectContaining({ name: "mei", like: "Mei" })]);
  } finally {
    gate.close();
  }
});

it("a link made in somebody's private knowledge base doesn't say where it was made", () => {
  const dir = mkdtempSync(join(tmpdir(), "qixi-behind-")), store = new AccessStore(dir), origin = "https://q.example.com";
  store.redeem(store.invite({ person: "Ben", level: "owner", by: "t" }).code, "t");
  const gate = new GateBehindFront({ server: { origin, host: "q.example.com", limits: DEFAULT_LIMITS }, signInDir: dir, key: "k", prefix: "/k/private123" });
  try {
    gate.setMembers([{ id: store.personId("Ben")!, level: "owner" }]);
    const h = accessHandlers({ gate: () => gate, standing: () => ({ level: "owner", person: "Ben" }), connected: () => new Set() }), ben = { actor: { kind: "human" as const, id: "Ben" } };
    const made = JSON.stringify([h["access.invite"]({ person: "Tom", level: "editor" }, ben), h["access.phone"]({}, ben)]);
    expect(made).toContain(`${origin}/sign-in#`);
    expect(made).not.toContain("private123");
    expect(gate.addresses()).toEqual([`${origin}/k/private123`]); // where a program connects, for its person alone
  } finally {
    gate.close();
  }
});

it("the Server page doesn't say how much room the others take", async () => {
  const kb = mkdtempSync(join(tmpdir(), "qixi-behind-")), s = statfsSync(kb), free = s.bavail * s.bsize;
  const none = () => undefined, page = new ServerPage({ keysLeft: () => false, kb, people: () => [], here: () => false, ai: () => ({ models: [], keys: [], people: [], off: false }) as never, jobs: () => [], stopJob: none, live: () => [], stopLive: async () => undefined, backups: none, floor: () => free * 0.75, niulangOff: () => false });
  const said = async () => (await page.state()).look.find((l) => l.kind === "disk")!.text;
  expect(await said()).toMatch(/Below [\d.]+ [GM]B, one more backup's worth/);
  vi.stubEnv("QIXI_SEVERAL_KBS", "1");
  expect(await said()).toMatch(/free\. When only the next backup still fits/);
});

it("a program in the sandbox is kept from the server's own settings too, not only from this process's", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "qixi-secret-"))), own = join(dir, "config", "kbs", "abc");
  mkdirSync(own, { recursive: true });
  vi.stubEnv("ZHINU_CONFIG_DIR", own);
  expect(secrets()).toContain(own);
  vi.stubEnv("QIXI_SIGN_IN_DIR", join(dir, "config"));
  expect(secrets()).toContain(join(dir, "config"));
});
