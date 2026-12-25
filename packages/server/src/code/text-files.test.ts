/**
 * Changing text files and programs by hand (batch 46 item 15, D0534) through the session's API: whose save counts, what
 * may be changed and by whom, the cell's history, breakpoints that keep their lines, and a run that goes on with what
 * was built. On the example that ships built, so no compiler is needed.
 */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AccessLevel, type Actor, connectSession, type LiveState, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { WebSocket as WS } from "ws";
import { DEFAULT_LIMITS } from "../access/server-mode.ts";
import { AccessStore } from "../access/store.ts";
import { serve } from "../index.ts";
import { ruleOf } from "./text-files.ts";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const tmp = [mkdtempSync(join(tmpdir(), "zhinu-ws-")), mkdtempSync(join(tmpdir(), "zhinu-cfg-"))];
const kb = (process.env.ZHINU_KB = tmp[0]!);
process.env.ZHINU_CONFIG_DIR = tmp[1];
process.env.ZHINU_FEATURES = "all";
process.env.ZHINU_LIVE_RUNS = "3";
const FIX = join(import.meta.dirname, "../../../../fixtures");
const ben: Actor = { kind: "human", id: "Ben" };
const bot: Actor = { kind: "agent", id: "bot", model: "test-model", provider: "none", onBehalfOf: "Ben" };
const REL = "projects/knob-dimmer/knob-dimmer", cell = join(kb, REL), P = "knob-dimmer", INO = "knob-dimmer.ino";

let c: SessionClient, agent: SessionClient, close: () => void, port = 0;
const join2 = async (who: Actor) => {
  const x = await connectSession(`ws://127.0.0.1:${port}/rpc`, who, WebSocket as never);
  await x.call("cell.open", { id: "my/knob-dimmer" });
  return x;
};
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(FIX, "kicad") });
  close = () => http.close();
  port = (http.address() as AddressInfo).port;
  const first = await connectSession(`ws://127.0.0.1:${port}/rpc`, ben, WebSocket as never);
  await first.call("examples.add", { id: "knob-dimmer" });
  first.close();
  c = await join2(ben);
  agent = await join2(bot);
});
afterAll(() => {
  c?.close();
  agent?.close();
  close();
  for (const d of tmp) rmSync(d, { recursive: true, force: true });
});
const read = (file = INO) => c.call("code.read", { program: P, file });
const note = (path: string, x = c) => x.call("files.text", { root: "kb", path: `${REL}/${path}` });
const put = (path: string, text: string, baseHash: string, x = c, why?: string) => x.call("files.write", { root: "kb", path: `${REL}/${path}`, text, baseHash, ...(why ? { why } : {}) });
const why = (p: Promise<unknown>) => p.then(() => "", (e: Error) => e.message);

describe("a program's source", () => {
  it("a later save doesn't win over a change it didn't see, a person's or an agent's; two files of one program don't get in each other's way", async () => {
    const mine = await read();
    expect(mine.readOnly).toBeUndefined();
    const theirs = await agent.call("code.write", { program: P, files: { [INO]: `// theirs\n${mine.text}` }, fileHashes: { [INO]: mine.hash }, why: "a heading" });
    expect(theirs.files).toEqual([INO]);
    expect(await why(c.call("code.write", { program: P, files: { [INO]: `// mine\n${mine.text}` }, fileHashes: { [INO]: mine.hash } }))).toMatch(/was changed since you read it/);
    const now = await read();
    expect(now).toMatchObject({ text: `// theirs\n${mine.text}`, written: { by: { model: "test-model" }, why: "a heading" } });
    expect(now.written!.since).toBeUndefined();

    // Another file meanwhile is no reason to refuse this one.
    await agent.call("code.write", { program: P, files: { "help.h": "int help;\n" } });
    await c.call("code.write", { program: P, files: { [INO]: mine.text }, fileHashes: { [INO]: now.hash } });
    expect((await read()).text).toBe(mine.text);
    // Changed by something else than Qixi since: it doesn't name who wrote it before as the one who did.
    writeFileSync(join(cell, "views/code", P, "help.h"), "int other;\n");
    expect((await read("help.h")).written).toMatchObject({ by: { model: "test-model" }, since: true });
    rmSync(join(cell, "views/code", P, "help.h"));
    expect(await why(c.call("code.write", { program: P, files: { "help.h": "" }, fileHashes: { "help.h": now.hash } }))).toMatch(/isn't in knob-dimmer any more/);
  });

  it("the notes beside it aren't in its hash, so they need their own", async () => {
    await c.call("code.write", { program: P, files: { "notes.txt": "one\n" } });
    const { sourceHash } = (await c.call("code.list", {})).programs[0]!, had = await read("notes.txt");
    await agent.call("code.write", { program: P, files: { "notes.txt": "two\n" }, fileHashes: { "notes.txt": had.hash } });
    expect(await why(c.call("code.write", { program: P, files: { "notes.txt": "three\n" }, baseHash: sourceHash }))).toMatch(/notes\.txt is in knob-dimmer already/);
    expect((await read("notes.txt")).text).toBe("two\n");
  });

  it("text stays text: size in bytes, no zero byte, and a file that isn't UTF-8 is left alone", async () => {
    expect(await why(c.call("code.write", { program: P, files: { "a.h": "€".repeat(200_000) } }))).toMatch(/over 512 KB/);
    expect(await why(c.call("code.write", { program: P, files: { "a.h": "a\0b" } }))).toMatch(/isn't text/);
    writeFileSync(join(cell, "views/code", P, "old.h"), Buffer.from([0x2f, 0x2f, 0xe9, 0x0a]));
    const old = await read("old.h");
    expect(old.readOnly).toMatch(/isn't in UTF-8/);
    expect(await why(c.call("code.write", { program: P, files: { "old.h": "x" }, fileHashes: { "old.h": old.hash } }))).toMatch(/isn't in UTF-8/);
    rmSync(join(cell, "views/code", P, "old.h"));
  });

  it("breakpoints: one line at a time, and each stays at its line when the text above it changes (review 16)", async () => {
    await c.call("code.breaks", { program: P, file: INO, lines: [] });
    // Two quick clicks, sent before either was answered.
    await Promise.all([18, 20].map((line) => c.call("code.breaks", { program: P, file: INO, line, on: true })));
    expect((await c.call("code.breaks", { program: P })).breaks).toEqual({ [INO]: [18, 20] });
    const now = await read(), lines = now.text.split("\n");
    await c.call("code.write", { program: P, files: { [INO]: ["// one", "// two", ...lines.filter((_, i) => i !== 17)].join("\n") }, fileHashes: { [INO]: now.hash } });
    expect((await c.call("code.breaks", { program: P })).breaks).toEqual({ [INO]: [21] });
    await c.call("code.breaks", { program: P, file: INO, line: 21, on: false });
    expect((await c.call("code.breaks", { program: P })).breaks).toEqual({});
    await c.call("code.write", { program: P, files: { [INO]: now.text }, fileHashes: { [INO]: (await read()).hash } });
  });

  it("a run goes on with what was built, and says of which text it is (review 8)", async () => {
    const built = (await c.call("code.list", {})).programs[0]!;
    const run = await c.call("live.start", { program: P, paused: true });
    expect(run).toMatchObject({ sourceHash: built.sourceHash });
    const now = await read();
    const after = await c.call("code.write", { program: P, files: { [INO]: `// newer\n${now.text}` }, fileHashes: { [INO]: now.hash } });
    expect(after).toMatchObject({ buildState: "old" });
    const s = (await c.call("live.state", {})).state!;
    expect(s).toMatchObject({ id: run.id, sourceHash: built.sourceHash } satisfies Partial<LiveState>);
    expect(after.sourceHash).not.toBe(s.sourceHash);
    // Lines of the newer text aren't the run's.
    expect(await c.call("code.breaks", { program: P, file: INO, lines: [21] })).toEqual({ breaks: { [INO]: [21] }, later: true });
    await c.call("live.do", { do: "stop" });
    await c.call("code.write", { program: P, files: { [INO]: now.text }, fileHashes: { [INO]: (await read()).hash } });
  });
});

describe("notes and Verilog", () => {
  it("a person and an agent change the README under the same rule, and the cell's history has both", async () => {
    const was = await note("README.md");
    expect(was.readOnly).toBeUndefined();
    const one = await put("README.md", `${was.text}\nMeasured on the bench.\n`, was.hash, c, "after the bench");
    expect(one.written).toMatchObject({ by: { id: "Ben" }, why: "after the bench" });
    expect(await why(put("README.md", `${was.text}\nOld.\n`, was.hash, agent))).toMatch(/was changed since you read it/);
    await put("README.md", one.text.replace("Measured", "Tried"), one.hash, agent, "a word");
    expect(readFileSync(join(cell, "README.md"), "utf8")).toContain("Tried on the bench.");
    const files = (await c.call("query.history", {})).filter((b) => b.area === "files");
    expect(files.slice(-2).map((b) => [b.actor.id, b.changes])).toEqual([["Ben", [{ text: "Changed README.md", why: "after the bench" }]], ["bot", [{ text: "Changed README.md", why: "a word" }]]]);
    expect(files.some((b) => b.changes[0]!.text === "Program knob-dimmer: wrote knob-dimmer.ino" && b.changes[0]!.why === "a heading")).toBe(true);
    // The cell's id and title aren't text to edit.
    const now = await note("README.md");
    expect(await why(put("README.md", now.text.replace(/id: .*/, "id: other"), now.hash))).toMatch(/lines between the two ---/);
  });

  it("a file's own rights stay as they were", async () => {
    writeFileSync(join(cell, "private.txt"), "a\n");
    chmodSync(join(cell, "private.txt"), 0o600);
    await put("private.txt", "b\n", (await note("private.txt")).hash);
    if (process.platform !== "win32") expect(statSync(join(cell, "private.txt")).mode & 0o777).toBe(0o600);
  });

  it("nothing outside the cell, through a link or by a hidden name", async () => {
    writeFileSync(join(kb, "..", "outside-15.txt"), "out\n");
    symlinkSync(join(kb, "..", "outside-15.txt"), join(cell, "link.txt"));
    mkdirSync(join(cell, ".git"));
    writeFileSync(join(cell, ".git", "x.txt"), "x");
    writeFileSync(join(cell, ".hidden.txt"), "x");
    try {
      expect(await why(note("link.txt"))).toMatch(/symbolic link/);
      expect(await why(put("link.txt", "x", "0"))).toMatch(/symbolic link/);
      for (const p of ["../../../../outside-15.txt", "/etc/hostname", "a/../../../../../outside-15.txt"]) expect(await why(put(p, "x", "0")), p).not.toBe("");
      for (const p of [".git/x.txt", ".hidden.txt"]) expect(await why(put(p, "y", (await note(p)).hash)), p).toMatch(/Hidden files/);
      expect(await why(c.call("files.write", { root: "kb", path: "_kb/ownership.md", text: "x", baseHash: "0" }))).toMatch(/No file|open that cell first/);
      expect(readFileSync(join(kb, "..", "outside-15.txt"), "utf8")).toBe("out\n");
    } finally {
      for (const f of [join(cell, "link.txt"), join(cell, ".hidden.txt"), join(kb, "..", "outside-15.txt")]) rmSync(f);
      rmSync(join(cell, ".git"), { recursive: true });
    }
  });

  it("what Qixi keeps or makes says so before a change, and refuses it", async () => {
    const V = "views/simulation/verilog", rule = (p: string) => ruleOf(p, V).readOnly;
    for (const [p, words] of [
      [`views/code/${P}/${INO}`, /in the Code window/], [`views/code/${P}/build/${P}.hex`, /last build made this/], [`views/code/${P}/code.json`, /Qixi keeps this/], [`views/code/${P}/log.jsonl`, /Qixi keeps this/],
      ["views/simulation/circuit.cir", /makes this netlist from the schematic/], ["views/schematic/schematic.jsonl", /Qixi keeps this/], ["knowledge/notes.jsonl", /change it in Knowledge/], ["knowledge/kept/a.md", /change it in Knowledge/],
      ["views/layout/fab/readme.txt", /made this file/], ["history/2026-12.jsonl", /made this file/], ["Views/Code/x/build/a.txt", /last build made this/], ["README.md:stream", /Hidden/], ["README.md.", /Hidden/],
      ["views/models/a.lib", /Qixi keeps this/], ["a.py", /Qixi keeps this/], [`views/elsewhere/a.v`, /Qixi keeps this/],
    ] as const) expect(rule(p), p).toMatch(words);
    for (const p of ["README.md", "notes.txt", "views/3d/README.md", `${V}/pwm.v`, "docs/Prüfung 1.md"]) expect(rule(p), p).toBeUndefined();
    const code = await note(`views/code/${P}/code.json`);
    expect(code.readOnly).toMatch(/Qixi keeps this/);
    expect(await why(put(`views/code/${P}/code.json`, "{}", code.hash))).toMatch(/wasn't changed/);
  });

  it("Verilog a person allowed asks again after any change; an agent's own is no yes", async () => {
    const x = await connectSession(`ws://127.0.0.1:${port}/rpc`, ben, WebSocket as never);
    await x.call("cell.open", { id: "fixture/sim_verilog" });
    const u1 = Object.values((await x.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols).find((s) => s.annotations[0]!.reference === "U1")!.uuid;
    await x.call("sim.verilog.set", { symbol: u1, file: "pwm.v", text: readFileSync(join(FIX, "verilog/pwm.v"), "utf8") });
    const card = async () => (await x.call("sim.part", { symbol: u1 })).verilog!;
    await x.call("sim.verilog.approve", { symbol: u1, hash: (await card()).hash! });
    expect((await card()).approved).toBeDefined();
    const listed = (await x.call("files.list", {})).design!.dir;
    const at = { root: "design" as const, path: "sims/verilog/pwm.v" };
    expect(existsSync(listed)).toBe(true);
    const f = await x.call("files.text", at);
    expect(f.note).toMatch(/asks again/);
    const y = await connectSession(`ws://127.0.0.1:${port}/rpc`, bot, WebSocket as never);
    await y.call("cell.open", { id: "fixture/sim_verilog" });
    const w = await y.call("files.write", { ...at, text: `// tidier\n${f.text}`, baseHash: f.hash });
    expect((await card()).approved).toBeUndefined();
    expect(await why(y.call("sim.verilog.approve", { symbol: u1, hash: (await card()).hash! }))).toMatch(/Only a person/);
    // A person's change isn't their yes either.
    await x.call("files.write", { ...at, text: `// mine\n${f.text}`, baseHash: w.hash });
    expect((await card()).approved).toBeUndefined();
    x.close();
    y.close();
  });
});

describe("on a server where people sign in", () => {
  const store = new AccessStore(), open: SessionClient[] = [];
  let at = 0, end: () => void;
  beforeAll(async () => {
    const http = await serve(0, { fixtures: join(FIX, "kicad") }, { server: { origin: "https://q.example", host: "q.example", limits: { ...DEFAULT_LIMITS, freeBytes: 1 } } });
    at = (http.address() as AddressInfo).port;
    end = () => http.close();
  });
  afterAll(() => {
    for (const x of open) x.close();
    end();
  });
  const page = async (person: string, level: AccessLevel, design = "my/knob-dimmer") => {
    const { token } = store.redeem(store.invite({ person, level, by: "test" }).code, "")!;
    const headers = { host: "q.example", origin: "https://q.example", cookie: `__Host-qixi_device=${token}`, "x-forwarded-for": "203.0.113.9" };
    const x = await connectSession(`ws://127.0.0.1:${at}/rpc`, { kind: "human", id: person }, class extends WS {
      constructor(url: string) {
        super(url, { headers });
      }
    } as never);
    open.push(x);
    await x.call("cell.open", { id: design });
    return x;
  };

  it("an editor changes notes and programs of a project; a viewer looks; Verilog and what lies outside are not theirs", async () => {
    const mei = await page("Mei", "editor"), vi2 = await page("Vi", "viewer");
    const f = await note("README.md", mei);
    expect(f.readOnly).toBeUndefined();
    await put("README.md", `${f.text}\nMei was here.\n`, f.hash, mei);
    expect((await note("README.md", vi2)).written).toMatchObject({ by: { id: "Mei" } });
    expect((await note("README.md", vi2)).readOnly).toMatch(/not change them/);
    expect(await why(put("README.md", "x", "0", vi2))).not.toBe("");
    const ino = await mei.call("code.read", { program: P, file: INO });
    await mei.call("code.write", { program: P, files: { [INO]: `${ino.text}\n` }, fileHashes: { [INO]: ino.hash } });
    expect((await vi2.call("code.read", { program: P, file: INO })).readOnly).toMatch(/not change them/);
    for (const path of ["_kb/ownership.md", "_kb/kb.json", "../x.txt", `${REL}/../../../_kb/ownership.md`]) {
      expect(await why(mei.call("files.text", { root: "kb", path })), path).not.toBe("");
      expect(await why(mei.call("files.write", { root: "kb", path, text: "x", baseHash: "0" })), path).not.toBe("");
    }
    const li = await page("Li", "editor", "fixture/sim_verilog"), v = await li.call("files.text", { root: "design", path: "sims/verilog/pwm.v" });
    expect(v.readOnly).toMatch(/only the owner/);
    expect(await why(li.call("files.write", { root: "design", path: "sims/verilog/pwm.v", text: "x", baseHash: v.hash }))).toMatch(/only the owner/);
  });
});
