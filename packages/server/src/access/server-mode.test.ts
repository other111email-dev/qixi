/** Server mode's settings (Q0059): what it refuses to start with, and what one person may use. */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { asked, folderBytes, Limits } from "./limits.ts";
import { DEFAULT_LIMITS, hostName, serverMode } from "./server-mode.ts";

const dir = () => mkdtempSync(join(tmpdir(), "zhinu-srv-"));
const kb = dir(), config = dir();
const good = { QIXI_SERVER: "1", QIXI_PUBLIC_URL: "https://qixi.example.com", ZHINU_KB: kb, ZHINU_CONFIG_DIR: config };
const why = (env: Record<string, string>, o: Parameters<typeof serverMode>[1] = {}) => {
  try {
    serverMode({ ...good, ...env }, { uid: 1000, ...o });
    return "";
  } catch (e) {
    return (e as Error).message;
  }
};

describe("the settings", () => {
  it("off unless asked for; on, the public address and the default limits", () => {
    expect(serverMode({})).toBeUndefined();
    expect(serverMode({ QIXI_SERVER: "0" })).toBeUndefined();
    expect(serverMode(good, { uid: 1000 })).toEqual({ origin: "https://qixi.example.com", host: "qixi.example.com", limits: DEFAULT_LIMITS });
    expect(serverMode({ ...good, QIXI_PUBLIC_URL: "https://Qixi.Example.com:8443/" }, { uid: 1000 })).toMatchObject({ origin: "https://qixi.example.com:8443", host: "qixi.example.com:8443" });
  });

  it("refuses to start without sign-in, with another door open, as root, or in dev mode", () => {
    expect(why({ QIXI_SIGN_IN: "0" })).toMatch(/never runs without sign-in/);
    expect(why({ QIXI_SIGN_IN: "" })).toMatch(/never runs without sign-in/);
    expect(why({ QIXI_SIGN_IN: "1" })).toBe("");
    expect(why({ ZHINU_LAN: "1" })).toMatch(/second door/);
    expect(why({ QIXI_PAGES: "dev" })).toMatch(/built pages only/);
    expect(why({ QIXI_DEV: "1" })).toMatch(/built pages only/);
    expect(why({}, { uid: 0 })).toMatch(/root/);
    expect(why({ QIXI_SERVER: "yes" })).toMatch(/QIXI_SERVER is 1/);
  });

  it("needs one public https name", () => {
    for (const url of ["", "qixi.example.com", "http://qixi.example.com", "https://localhost", "https://x.localhost", "https://127.0.0.1", "https://[::1]", "https://192.168.1.5", "https://qixi.example.com/app", "https://a:b@qixi.example.com", "https://qixi.example.com/?x"]) expect(why({ QIXI_PUBLIC_URL: url }), url).toMatch(/QIXI_PUBLIC_URL/);
  });

  it("needs a knowledge base that is there, apart from the settings and the program", () => {
    expect(why({ ZHINU_KB: "" })).toMatch(/ZHINU_KB is missing/);
    expect(why({ ZHINU_KB: "here" })).toMatch(/ZHINU_KB is missing/);
    expect(why({ ZHINU_KB: join(kb, "typo") })).toMatch(/isn't a folder/);
    mkdirSync(join(kb, "cfg"), { recursive: true });
    expect(why({ ZHINU_CONFIG_DIR: join(kb, "cfg") })).toMatch(/have to be apart/);
    expect(why({ ZHINU_KB: join(config), ZHINU_CONFIG_DIR: config })).toMatch(/have to be apart/);
    expect(why({}, { program: kb })).toMatch(/have to be apart/);
  });

  it("limits are whole numbers from 1 up, and a misspelt one is said", () => {
    expect(serverMode({ ...good, QIXI_LIMIT_SIMULATIONS: "3", QIXI_LIMIT_UPLOAD_MB: "2", QIXI_LIMIT_CONNECTIONS: "", QIXI_LIMIT_DAY_MB: "5", QIXI_LIMIT_FREE_MB: "7" }, { uid: 1000 })!.limits)
      .toEqual({ simulations: 3, liveRuns: DEFAULT_LIMITS.liveRuns, uploadBytes: 2 << 20, connections: DEFAULT_LIMITS.connections, dayBytes: 5 << 20, freeBytes: 7 << 20 });
    for (const v of ["0", "-1", "1.5", "many", "1e9"]) expect(why({ QIXI_LIMIT_SIMULATIONS: v }), v).toMatch(/QIXI_LIMIT_SIMULATIONS/);
    expect(why({ QIXI_LIMIT_DISK: "5" })).toMatch(/isn't a limit Qixi has/);
    // Everything that is wrong at once.
    expect(why({ QIXI_PUBLIC_URL: "", ZHINU_KB: "" }).match(/\n {2}- /g)).toHaveLength(2);
  });

  it("a Host is compared as browsers spell it", () => {
    expect(hostName("QIXI.example.com:443")).toBe("qixi.example.com");
    expect(hostName("qixi.example.com:80")).toBe("qixi.example.com:80");
    for (const h of [undefined, "", "a b", "x/../y", "u@qixi.example.com", "qixi.example.com?", "qixi.example.com#"]) expect(hostName(h), String(h)).toBeUndefined();
  });
});

describe("what one person may use", () => {
  const settings = { ...DEFAULT_LIMITS, freeBytes: 100 };
  const roomy = () => 1e9;

  it("simulations: one at a time each, refused in words, apart from the others'", () => {
    const l = new Limits(settings, kb, { free: roomy });
    const start = (p: string) => l.during(p, () => asked()!.startSimulation());
    const end = start("Mei");
    expect(() => start("Mei")).toThrow(/a simulation running already/);
    start("Li")();
    end();
    end(); // twice does nothing
    const again = start("Mei");
    expect(() => start("Mei")).toThrow();
    again();
    expect(asked()).toBeUndefined();
  });

  it("their programs take turns, in order, and a failed one gives its turn on", async () => {
    const l = new Limits({ ...settings, simulations: 2 }, kb, { free: roomy });
    let now = 0, most = 0;
    const order: number[] = [];
    const job = (n: number) => l.turn("Mei", async () => {
      most = Math.max(most, ++now);
      order.push(n);
      await new Promise((r) => setTimeout(r, 5));
      now--;
      if (n === 1) throw new Error("no");
    }).catch(() => undefined);
    await Promise.all([0, 1, 2, 3, 4, 5].map(job));
    expect(most).toBe(2);
    expect(order).toEqual([0, 1, 2, 3, 4, 5]);
    await job(6);
    expect(now).toBe(0);
  });

  it("a knowledge base has a largest size only on a server with several, and room made counts (Q0119)", async () => {
    const e = { QIXI_SERVER: "1", QIXI_PUBLIC_URL: "https://qixi.example.com", ZHINU_KB: kb, ZHINU_CONFIG_DIR: join(tmpdir(), "not-in-it"), QIXI_LIMIT_KB_MB: "2" };
    expect(serverMode(e, { uid: 1000 })!.limits.kbBytes).toBeUndefined();
    expect(serverMode({ ...e, QIXI_SEVERAL_KBS: "1" }, { uid: 1000 })!.limits.kbBytes).toBe(2 * 1024 * 1024);
    const dir = mkdtempSync(join(tmpdir(), "qixi-size-"));
    writeFileSync(join(dir, "a"), "x".repeat(600));
    let now = 0;
    const l = new Limits({ ...settings, kbBytes: 1000 }, dir, { free: roomy, now: () => now });
    await l.measured;
    expect(l.full("Mei")).toBeUndefined();
    l.wrote("Li", 400); // whoever wrote it
    expect(l.full("Mei")).toMatch(/as large as this server lets one be/);
    now = 61_000; // it wasn't all kept: seen a little later
    expect(l.full("Mei")).toMatch(/as large/);
    await new Promise((r) => setTimeout(r, 50));
    expect(l.full("Mei")).toBeUndefined();
  });

  it("long work: one at a time each, in order, with a bounded queue; a failed one gives its place on (batch 43 rs)", async () => {
    const l = new Limits({ ...DEFAULT_LIMITS, freeBytes: 1 }, tmpdir());
    const order: string[] = [], ends: (() => void)[] = [];
    const work = (who: string, name: string) => l.longWork(who, () => new Promise<void>((ok) => (order.push(name), ends.push(ok))));
    const a = work("Mei", "a"), b = l.longWork("Mei", () => (order.push("b"), Promise.reject(new Error("no")))), c = work("Mei", "c"), d = work("Li", "d");
    b.catch(() => undefined);
    await new Promise((r) => setImmediate(r));
    expect(order).toEqual(["a", "d"]);
    const more = Array.from({ length: 30 }, () => l.longWork("Mei", () => undefined).then(() => "", (e: Error) => e.message));
    expect((await Promise.race(more.slice(-1)))).toMatch(/still running/);
    ends[0]!();
    await a;
    await expect(b).rejects.toThrow("no");
    await expect.poll(() => order).toEqual(["a", "d", "b", "c"]);
    for (const e of ends) e();
    await Promise.all([c, d, ...more]);
  });

  it("the disk: nothing more under the free space; the default leaves room for the next backup and an upload", async () => {
    let free = 1000;
    const l = new Limits(settings, kb, { free: () => free });
    expect(l.full("Mei")).toBeUndefined();
    free = 99;
    expect(l.full("Mei")).toMatch(/nearly full/);
    const ws = dir();
    mkdirSync(join(ws, "a/b"), { recursive: true });
    writeFileSync(join(ws, "a/b/x"), "x".repeat(5000));
    writeFileSync(join(ws, "y"), "y".repeat(300));
    expect(await folderBytes(ws)).toBe(5300);
    const d = new Limits(DEFAULT_LIMITS, ws, { free: roomy });
    await d.measured;
    expect(d.floor).toBe(5300 + DEFAULT_LIMITS.uploadBytes);
  });

  it("a day's writing ends with the day, and what is kept about people goes with it", () => {
    let now = Date.parse("2026-12-22T23:00:00Z");
    const l = new Limits({ ...settings, dayBytes: 1000 }, kb, { free: roomy, now: () => now });
    l.wrote("Mei", 999);
    expect(l.full("Mei")).toBeUndefined();
    expect(l.full("Mei", 1)).toMatch(/today/);
    l.wrote("Mei", 1);
    expect(l.full("Mei")).toMatch(/today/);
    expect(l.full("Li")).toBeUndefined();
    now += 2 * 3600_000;
    expect(l.full("Mei")).toBeUndefined();
    expect((l as unknown as { people: Map<string, unknown> }).people.size).toBe(1);
  });

  it("a running simulation is stopped when its results fill the day", async () => {
    const l = new Limits({ ...settings, dayBytes: 1000 }, kb, { free: roomy }), run = dir();
    const told: string[] = [];
    const end = l.during("Mei", () => asked()!.watchFolder(run, (w) => told.push(w)));
    writeFileSync(join(run, "out.raw"), "x".repeat(2000));
    await new Promise((r) => setTimeout(r, 2300));
    expect(told).toHaveLength(1);
    end();
    expect(l.full("Mei")).toMatch(/today/);
  });
});
