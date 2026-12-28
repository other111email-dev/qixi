/** `zhinu people remove-person`: the last owner takes a second word. */
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough, Readable } from "node:stream";
import { AccessStore } from "@zhinu/server/access";
import { expect, it, vi } from "vitest";
import { runPeople } from "./people.ts";

it("removes somebody, but the only owner only when told so twice", async () => {
  const dir = (process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cli-people-")));
  const recent = { zhinu: [{ id: "my/blink", at: "2026-12-26T00:00:00.000Z" }] }, roots = { schemaVersion: 4, roots: [{ kind: "kb" }] };
  writeFileSync(join(dir, "prefs.json"), JSON.stringify({ "Mei Lin": { recent, talkSend: "auto" }, Ben: { recent } }));
  writeFileSync(join(dir, "explorer.json"), JSON.stringify({ "/kb": { "Mei Lin": roots, Ben: roots } }));
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  const store = new AccessStore(), names = () => store.list().people.map((p) => p.name);
  for (const [person, level] of [["Ben", "owner"], ["Olaf", "owner"], ["Mei Lin", "editor"]] as const) store.invite({ person, level, by: "test" });
  const run = (args: string[], yes?: boolean) => runPeople(["remove-person", ...args], yes ? { yes } : {}, () => "me");
  expect(await run(["mei", "lin"])).toBe(0);
  // As when an owner removes them on the page: their last cells and folders go, nobody else's.
  expect(JSON.parse(readFileSync(join(dir, "prefs.json"), "utf8"))).toEqual({ "Mei Lin": { talkSend: "auto", schemaVersion: 2 }, Ben: { recent, schemaVersion: 2 } });
  expect(JSON.parse(readFileSync(join(dir, "explorer.json"), "utf8"))).toEqual({ "/kb": { Ben: roots } });
  expect(await run(["Olaf"])).toBe(0);
  await expect(run(["ben"])).rejects.toThrow(/only owner here.*Nothing was changed.*--yes/);
  expect(names()).toEqual(["Ben"]);
  expect(await runPeople(["take-over", "ben"], {}, () => "me")).toBe(0);
  expect(store.named("Ben").all).toBe(true);
  await expect(runPeople(["take-over", "Mei"], {}, () => "me")).rejects.toThrow(/Nobody called Mei/);
  expect(await run(["ben"], true)).toBe(0);
  expect(names()).toEqual([]);
  await expect(run(["Ben"])).rejects.toThrow(/Nobody called Ben/);
});

it("Google or GitHub: the id and the secret are read, kept for Qixi alone, and gone with off; an account is listed and ended (Q0106)", async () => {
  const dir = (process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cli-people-"))), file = join(dir, "sign-in-with.json");
  const said: string[] = [], log = vi.spyOn(console, "log").mockImplementation((s) => void said.push(String(s)));
  const typed = async (args: string[], text: string) => {
    const was = Object.getOwnPropertyDescriptor(process, "stdin")!;
    Object.defineProperty(process, "stdin", { value: Readable.from([text]), configurable: true });
    try {
      return await runPeople(["sign-in-with", ...args], { url: "https://qixi.example.com" }, () => "me");
    } finally {
      Object.defineProperty(process, "stdin", was);
    }
  };
  expect(await typed(["github"], "Iv1.madeup0000\nmade-up-secret-0001\n")).toBe(0);
  expect(said.join("\n")).toContain("https://qixi.example.com/sign-in/github");
  expect(said.join("\n")).not.toContain("made-up-secret");
  if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
  await expect(typed(["google"], "\n\n")).rejects.toThrow(/client id/);
  await expect(typed(["google"], "x.apps.googleusercontent.com\n")).rejects.toThrow(/client secret/);
  expect(JSON.parse(readFileSync(file, "utf8")).services).toEqual({ github: { id: "Iv1.madeup0000", secret: "made-up-secret-0001" } });
  expect(await typed(["github", "off"], "")).toBe(0);
  expect(readFileSync(file, "utf8")).not.toContain("made-up");
  expect(await typed(["apple"], "")).toBe(1);

  // At a real terminal, both lines in one paste: the id shows, the secret doesn't.
  const shown: string[] = [], write = vi.spyOn(process.stdout, "write").mockImplementation((s) => (shown.push(String(s)), true));
  const tty = Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => tty }), was = Object.getOwnPropertyDescriptor(process, "stdin")!;
  Object.defineProperty(process, "stdin", { value: tty, configurable: true });
  try {
    const done = runPeople(["sign-in-with", "github"], { url: "https://qixi.example.com" }, () => "me");
    tty.write("Iv1.madeup0000\rmade-up-secret-0002\r");
    expect(await done).toBe(0);
  } finally {
    Object.defineProperty(process, "stdin", was);
    write.mockRestore();
  }
  expect(shown.join("")).toContain("Iv1.madeup0000");
  expect(shown.join("")).not.toMatch(/made-up|secret-0002/);
  expect(readFileSync(file, "utf8")).toContain("made-up-secret-0002");

  const store = new AccessStore();
  store.redeem(store.invite({ person: "Mei", level: "editor", by: "t" }).code, "", { service: "github", sub: "7", name: "mei-hub" });
  said.length = 0;
  await runPeople([], {}, () => "me");
  const id = /account ([\w-]+) {2}GitHub \(mei-hub\)/.exec(said.join("\n"))![1]!;
  expect(await runPeople(["unlink", id], {}, () => "me")).toBe(0);
  expect([store.accounts(), store.list().devices]).toEqual([[], []]);
  await expect(runPeople(["unlink", id], {}, () => "me")).rejects.toThrow(/No account/);
  store.redeem(store.invite({ person: "Mei", level: "editor", by: "t" }).code, "", { service: "github", sub: "7" });
  store.addProgram("Mei", "Claude Code");
  expect(await runPeople(["sign-out", "mei"], {}, () => "me")).toBe(0);
  expect([store.accounts(), store.list().devices, store.list().people.length]).toEqual([[], [], 1]);
  await expect(runPeople(["sign-out", "Olaf"], {}, () => "me")).rejects.toThrow(/Nobody called Olaf/);
  log.mockRestore();
});

it("who asks to join: on and off, listed, let in under a name, refused (Q0110)", async () => {
  process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cli-people-"));
  const said: string[] = [], log = vi.spyOn(console, "log").mockImplementation((s) => void said.push(String(s)));
  const run = async (...args: string[]) => {
    said.length = 0;
    const as = args.indexOf("--as");
    expect(await runPeople(as < 0 ? args : args.slice(0, as), as < 0 ? {} : { as: args[as + 1]! }, () => "Ben")).toBe(0);
    return said.join("\n");
  };
  expect(await run("asking")).toBe("Asking to join is off. Nobody waits.");
  expect(await run("asking", "on")).toContain("set up Google or GitHub first");
  const store = new AccessStore();
  store.invite({ person: "Ben", level: "owner", by: "t" });
  for (const [sub, name] of [["1", "mei-hub"], ["2", "ben"]] as const) store.ask({ service: "github", sub, name });
  expect(await run()).toContain("2 ask to join: zhinu people asking");
  const list = await run("asking"), id = (name: string) => new RegExp(`([\\w-]{36})  GitHub account ${name},`).exec(list)![1]!;
  expect(list).toContain("It is called like Ben, who is here already.");
  await expect(run("let-in", id("ben"), "Ben")).rejects.toThrow(/is here already/);
  await expect(run("let-in", id("mei-hub"), "Mei", "--as", "owner")).rejects.toThrow(/viewer or editor/);
  expect(await run("let-in", id("mei-hub"), "Mei", "Lin")).toContain("Mei Lin is here now (viewer)");
  expect(await run("refuse", id("ben"))).toContain("can't ask again");
  expect(await run("asking")).toMatch(/Nobody waits\.\n {2}refused: GitHub account ben, .* by Ben/);
  await expect(run("refuse", id("ben"))).rejects.toThrow(/Ben said no/);
  expect(await run("asking", "off")).toContain("have ended");
  log.mockRestore();
});

it("let-anyone-in: refused without a level or a number, as owner, and without a service; only after a typed yes (Q0110)", async () => {
  const dir = (process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cli-people-")));
  const said: string[] = [], log = vi.spyOn(console, "log").mockImplementation((s) => void said.push(String(s)));
  const run = (args: string[], values: { yes?: boolean; "at-most"?: string } = {}) => runPeople(["let-anyone-in", ...args], values, () => "Ben");
  const typed = async (text: string) => {
    const was = Object.getOwnPropertyDescriptor(process, "stdin")!;
    Object.defineProperty(process, "stdin", { value: Readable.from([text]), configurable: true });
    try {
      return await run(["editor"], { "at-most": "5" });
    } finally {
      Object.defineProperty(process, "stdin", was);
    }
  };
  const store = new AccessStore();
  await expect(run([], { "at-most": "5", yes: true })).rejects.toThrow(/viewer or editor/);
  await expect(run(["owner"], { "at-most": "5", yes: true })).rejects.toThrow(/never come in as owner/);
  await expect(run(["boss"], { "at-most": "5", yes: true })).rejects.toThrow(/not "boss"/);
  await expect(run(["editor"], { yes: true })).rejects.toThrow(/how many/);
  for (const n of ["0", "101", "many", "-1"]) await expect(run(["editor"], { "at-most": n, yes: true })).rejects.toThrow(/number from 1 to 100/);
  await expect(run(["editor"], { "at-most": "5", yes: true })).rejects.toThrow(/Set up GitHub or Google first/);
  writeFileSync(join(dir, "sign-in-with.json"), JSON.stringify({ schemaVersion: 1, services: { github: { id: "Iv1.madeup0000", secret: "made-up-secret-0001" } } }), { mode: 0o600 });
  // An owner who was only invited isn't enough: a stranger could take their name, or they mistype it.
  await expect(run(["editor"], { "at-most": "5", yes: true })).rejects.toThrow(/No owner is signed in/);
  const link = store.invite({ person: "Ben", level: "owner", by: "t" });
  await expect(run(["editor"], { "at-most": "5", yes: true })).rejects.toThrow(/No owner is signed in/);
  expect(store.anyone()).toBeUndefined();
  store.redeem(link.code, "");
  for (const text of ["no\n", "\n", "y\n"]) expect(await typed(text)).toBe(1);
  expect(store.anyone()).toBeUndefined();
  expect(said.join("\n")).toMatch(/Anybody on the internet with a GitHub account.*see EVERYTHING.*change it and run simulations.*\nOnly for a server with nothing private/);
  expect(await typed("yes\n")).toBe(0);
  expect(store.anyone()).toMatchObject({ level: "editor", most: 5, came: 0 });
  expect(await run(["off"])).toBe(0);
  expect(store.anyone()).toBeUndefined();
  expect(await run(["viewer"], { "at-most": "2", yes: true })).toBe(0);
  said.length = 0;
  await runPeople(["asking"], {}, () => "Ben");
  expect(said.join("\n")).toMatch(/ANYONE can come in without a yes, as viewer, until .*: 0 of at most 2 came in/);
  said.length = 0;
  await runPeople(["asking", "off"], {}, () => "Ben");
  expect(said.join("\n")).toMatch(/have ended\.\nBut ANYONE can still come in .* let-anyone-in off/);
  store.stopAnyone();
  // On a server with several knowledge bases it would put strangers in the shared one (Q0117).
  process.env["QIXI_SEVERAL_KBS"] = "1";
  try {
    await expect(run(["viewer"], { "at-most": "2", yes: true })).rejects.toThrow(/several knowledge bases.*Nothing was changed/);
    expect(await run(["off"])).toBe(0);
  } finally {
    delete process.env["QIXI_SEVERAL_KBS"];
  }
  said.length = 0;
  await runPeople(["asking", "off"], {}, () => "Ben");
  expect(said.join("\n")).not.toContain("ANYONE");
  log.mockRestore();
});
