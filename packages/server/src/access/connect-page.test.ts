/** A person's agent connects itself (Q0127): the page it reads, the one-time code, and the page's own commands in a real shell. */
import { execFile, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AccessLevel, Actor } from "@zhinu/core";

const cfg = mkdtempSync(join(tmpdir(), "zhinu-cfg-")), kb = mkdtempSync(join(tmpdir(), "zhinu-ws-")), dist = mkdtempSync(join(tmpdir(), "zhinu-dist-"));
process.env.ZHINU_CONFIG_DIR = cfg;
process.env.ZHINU_KB = kb;
writeFileSync(join(dist, "index.html"), "<title>the app</title>");
const { serveApp } = await import("../http.ts");
const { Gate } = await import("./gate.ts");
const { AccessStore, MAX_PROGRAMS } = await import("./store.ts");
const { programHandlers } = await import("../ai/programs.ts");
const { BEFORE_SIGN_IN } = await import("./before-sign-in.ts");

let now = Date.now(), http: Server, base = "";
const store = new AccessStore(cfg, () => now), gate = new Gate({ signIn: true, store });
const programs = programHandlers({ gate: () => gate, standing: (c) => (c.access ? gate.standing(c.access) : undefined) });
const signIn = (person: string, level: AccessLevel) => {
  const { token } = store.redeem(store.invite({ person, level, by: "test" }).code, "")!, device = store.byToken(token)!.device;
  return { actor: { kind: "human", id: person } as Actor, access: { via: "device" as const, device } };
};
const code = (c: ReturnType<typeof signIn>) => programs["ai.program.code"]({}, c) as { id: string; code: string; expires: string };
const use = (c: string, more: Record<string, string> = {}, headers: Record<string, string> = {}) =>
  fetch(`${base}/connect`, { method: "POST", headers, body: new URLSearchParams({ code: c, ...more }) }).then(async (r) => ({ status: r.status, text: (await r.text()).trim() }));

const keyIn = (text: string) => text.split("\n")[0]!;

beforeAll(async () => {
  http = await serveApp(0, dist, { fixtures: kb }, { signIn: true, gate });
  base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
});
afterAll(() => void http.close());

it("the page needs no sign-in, names this Qixi, and holds no code, key or name", async () => {
  const mei = signIn("Mei Page", "editor"), { code: c } = code(mei);
  const r = await fetch(`${base}/connect.md`), text = await r.text();
  expect(r.status).toBe(200);
  expect(r.headers.get("content-type")).toMatch(/^text\/markdown/);
  expect(text).toContain(`${base}/mcp`);
  expect(text).toContain("qixi_tour");
  for (const w of ["Claude Code", "Antigravity", "Codex", "GitHub Copilot", "Another program", "Not tried yet"]) expect(text).toContain(w);
  for (const w of ["Mei", c, ...c.split("-"), kb, cfg]) expect(text).not.toContain(w);
  expect(text).not.toMatch(/[\w-]{43}/);
  // The same for whoever asks, and nothing else is open.
  expect(await (await fetch(`${base}/connect.md`, { headers: { cookie: "x=y" } })).text()).toBe(text);
  expect((await fetch(`${base}/connect.md`, { method: "POST" })).status).toBe(405);
  expect((await fetch(`${base}/index.html`)).status).toBe(401);
});

it("a code gives its person's key once, and is kept nowhere", async () => {
  const mei = signIn("Mei", "editor"), c = code(mei);
  expect(c.code).toMatch(/^([a-z0-9]{5}-){4}[a-z0-9]{5}$/);
  expect(Date.parse(c.expires) - now).toBe(15 * 60_000);
  expect(readFileSync(join(cfg, "access.json"), "utf8")).not.toContain(c.code);
  const r = await use(c.code, { name: "Antigravity" }), got = { ...r, text: keyIn(r.text) };
  // The key, and whose it is on a line of its own: said only after a good code.
  expect(r).toMatchObject({ status: 200, text: expect.stringMatching(new RegExp(`^[\\w-]{43}\nConnected as Mei, who may edit, at ${base}$`)) });
  expect(store.byToken(got.text)).toMatchObject({ person: "Mei", level: "editor", program: true, device: c.id });
  expect(programs["ai.programs"]({}, mei)).toMatchObject({ programs: [{ id: c.id, name: "Antigravity" }] });
  const again = await use(c.code);
  expect(again).toMatchObject({ status: 404, text: expect.stringContaining("end the one they don't know") });
  expect(again.text).not.toContain("Mei");
  // Not as a browser: neither way.
  expect((await fetch(`${base}/`, { headers: { authorization: `Bearer ${got.text}` } })).status).toBe(403);
  expect((await use(code(mei).code, {}, { origin: "https://elsewhere.example" })).status).toBe(403);
  expect((await fetch(`${base}/connect?code=${c.code}`)).status).toBe(405);
});

it("a viewer's key is a viewer's, an owner's an editor's, and changes with its person", async () => {
  const levels = async (who: ReturnType<typeof signIn>) => {
    const { text } = await use(code(who).code), level = gate.standing({ via: "key", device: store.byToken(keyIn(text))!.device })!.level;
    expect(text).toContain(`who may ${level === "viewer" ? "look" : "edit"},`);
    return level;
  };
  expect(await levels(signIn("Vic", "viewer"))).toBe("viewer");
  expect(await levels(signIn("Olga", "owner"))).toBe("editor");
  const id = (programs["ai.programs"]({}, { actor: { kind: "human", id: "Vic" }, access: { via: "device", device: store.list().devices.find((d) => d.person === "Vic" && !d.program)!.id } }) as { programs: { id: string }[] }).programs[0]!.id;
  store.setLevel("Vic", "editor");
  expect(gate.standing({ via: "key", device: id })!.level).toBe("editor");
});

it("is over when it is late, replaced, or its browser or person is gone; a name nobody can have is no reason to fail", async () => {
  const kim = signIn("Kim", "editor"), first = code(kim), second = code(kim);
  expect((await use(first.code)).status).toBe(404); // replaced
  now += 15 * 60_000 - 1000;
  expect((await use(second.code, { name: "\u0007" })).status).toBe(200);
  expect(store.programs("Kim").map((p) => p.name)).toEqual(["My coding agent"]);
  const late = code(kim);
  now += 15 * 60_000;
  expect((await use(late.code)).status).toBe(404);
  const out = code(kim);
  store.removeDevice(kim.access.device);
  expect((await use(out.code)).status).toBe(404);
  const gone = code(signIn("Kim", "editor"));
  store.signOutPerson("Kim");
  expect((await use(gone.code)).status).toBe(404);
  const removed = code(signIn("Kim", "editor"));
  store.removePerson("Kim");
  expect((await use(removed.code)).status).toBe(404);
});

it("only a person signed in in a browser makes one, for themselves; somebody else's stays", async () => {
  const ann = signIn("Ann", "editor"), bo = signIn("Bo", "editor"), a = code(ann), b = code(bo);
  expect(() => programs["ai.program.code"]({}, { ...ann, actor: { kind: "agent", id: "x", model: "m", provider: "p" } as Actor })).toThrow(/for a person/);
  const { text } = await use(a.code);
  expect(store.byToken(keyIn(text))!.person).toBe("Ann");
  expect(() => programs["ai.program.code"]({}, { actor: ann.actor, access: { via: "key", device: a.id } as never })).toThrow();
  expect(store.byToken(keyIn((await use(b.code)).text))!.person).toBe("Bo");
  // No room: said before there is a code, and a code from before stays unused.
  const kept = code(bo);
  for (let i = store.programs("Bo").length; i < MAX_PROGRAMS; i++) store.addProgram("Bo", `x${i}`);
  expect(await use(kept.code)).toMatchObject({ status: 409, text: expect.stringContaining("end one first") });
  expect(() => code(bo)).toThrow(/end one first/);
  store.removeDevice(store.programs("Bo")[0]!.id);
  expect((await use(kept.code)).status).toBe(200);
});

it("too many tries that aren't a good code: they wait, whatever they are; a good one always goes through", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const eve = signIn("Eve", "editor"), from = (a: string) => ({ "x-forwarded-for": a, "x-forwarded-proto": "https" });
  const { burst } = BEFORE_SIGN_IN.connect;
  const tries: [string, number, (h: Record<string, string>) => Promise<number>][] = [
    ["wrong", 404, (h) => use("wrong", {}, h).then((r) => r.status)],
    ["GET", 405, (h) => fetch(`${base}/connect`, { headers: h }).then((r) => r.status)],
    ["another site", 403, (h) => use("wrong", {}, { ...h, origin: "https://elsewhere.example" }).then((r) => r.status)],
    ["plain http", 403, (h) => use("wrong", {}, { ...h, "x-forwarded-proto": "http" }).then((r) => r.status)],
  ];
  for (const [i, [what, status, one]] of tries.entries()) {
    const h = from(`203.0.113.${10 + i}`);
    for (let n = 0; n < burst; n++) expect(await one(h), what).toBe(status);
    expect(await one(h), what).toBe(429);
    // Somebody on the same network can't keep the real person out.
    expect((await use(code(eve).code, {}, h)).status, what).toBe(200);
  }
  expect((await use("wrong", {}, from("203.0.113.99"))).status).toBe(404);
  vi.restoreAllMocks();
});

/** The commands for macOS and Linux under a heading, with the code in them. */
const commands = (page: string, heading: string, c: string) => {
  const part = page.slice(page.indexOf(`## ${heading}`)), own = part.slice(0, part.indexOf("\n## ", 5));
  return [...own.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]!.replace("ONE_TIME_CODE", c));
};
const connected = (person: string, may: string) => `Connected as ${person}, who may ${may}, at ${base}\n`;
const SHELLS = ["sh", "dash", "bash", "zsh"].filter((s) => spawnSync(s, ["-c", ":"]).status === 0);

describe.skipIf(process.platform === "win32").each(SHELLS)("the page's commands in %s", (shell) => {
  const run = (cmd: string, env: Record<string, string>) => new Promise<string>((ok) => execFile(shell, ["-c", cmd], { env: { PATH: process.env.PATH!, ...env } }, (_e, out, err) => ok(out + err)));

  it("put the key in place from a draft, keep the rest, and show it nowhere", async () => {
    const page = await (await fetch(`${base}/connect.md`)).text(), zoe = signIn("Zoe", "editor");
    for (const [heading, file] of [["Antigravity", ".gemini/config/mcp_config.json"], ["Codex", ".codex/config.toml"], ["GitHub Copilot", ".copilot/mcp-config.json"]] as const) {
      const home = mkdtempSync(join(tmpdir(), "zhinu-home-")), at = join(home, file), draft = `${at}.qixi-draft`, c = code(zoe);
      const make = () => run(commands(page, heading, "")[0]!, { HOME: home }), put = (code: string) => run(commands(page, heading, code)[1]!, { HOME: home });
      const entry = /```(?:json|toml)\n([\s\S]*?)```/.exec(page.slice(page.indexOf(`## ${heading}`)))![1]!, mine = heading === "Codex" ? 'model = "é & \\\\ /"\n' : "";
      const before = mine || '{ "mine": 1 }\n';
      // No settings yet: the folder is made too.
      expect(await make()).toBe(`The draft is ${draft}\n`);
      expect(readFileSync(draft, "utf8")).toBe("");
      expect(statSync(draft).mode & 0o077).toBe(0);
      writeFileSync(at, before);
      // Without the entry; from a draft that the settings have left behind; with a code that doesn't work: nothing changes.
      expect(await put(c.code)).toContain("Nothing was changed");
      writeFileSync(draft, entry);
      expect(await put(c.code)).toContain("has changed since the draft was made");
      await make();
      expect(readFileSync(draft, "utf8")).toBe(before);
      writeFileSync(draft, mine + entry);
      const bad = await put("wrong");
      expect(bad).toContain("Your settings are as they were");
      expect(bad).toContain("404");
      expect(readFileSync(at, "utf8")).toBe(before);
      // The code wasn't used by any of these.
      expect(await put(c.code)).toBe(connected("Zoe", "edit"));
      const text = readFileSync(at, "utf8"), key = /Bearer ([\w-]{43})/.exec(text)![1]!;
      expect(store.byToken(key), heading).toMatchObject({ person: "Zoe", device: c.id });
      expect(text).toBe((mine + entry).replace("QIXI_KEY", key));
      if (!mine) expect(JSON.parse(text)).toHaveProperty("mcpServers.qixi");
      expect(readdirSync(dirname(at))).toEqual([basename(at)]);
      expect(statSync(at).mode & 0o077).toBe(0); // nobody else of this computer reads the key
      store.removeDevice(c.id);
    }
  });

  it("an answer that isn't a key, or settings that can't be written, lose nothing and show nothing", async () => {
    const page = await (await fetch(`${base}/connect.md`)).text(), zoe = signIn("Zoe", "editor");
    const home = mkdtempSync(join(tmpdir(), "zhinu-home-")), at = join(home, ".codex/config.toml"), bin = mkdtempSync(join(tmpdir(), "zhinu-bin-"));
    const [make, put] = commands(page, "Codex", code(zoe).code) as [string, string];
    mkdirSync(dirname(at));
    writeFileSync(at, "a = 1\n");
    await run(make, { HOME: home });
    writeFileSync(`${at}.qixi-draft`, 'a = 1\nx = "Bearer QIXI_KEY"\n');
    // Something on the way answers in Qixi's place.
    writeFileSync(join(bin, "curl"), "#!/bin/sh\necho '<html>Sign in to this network</html>'\n");
    chmodSync(join(bin, "curl"), 0o755);
    expect(await run(put, { HOME: home, PATH: `${bin}:${process.env.PATH}` })).toContain("The key couldn't be put in. Your settings are as they were.");
    expect(readFileSync(at, "utf8")).toBe("a = 1\n");
    expect(existsSync(`${at}.qixi-new`)).toBe(false);
    // Not to be written, or a sed that doesn't take it: said before the code is used. A folder stands in for the sandbox's refusal.
    const dir = `${at}.qixi-new`;
    mkdirSync(dir);
    expect(await run(put, { HOME: home })).toBe(`${at} can't be written. The code wasn't used: ask your person to allow writing to ${at}, then run this again.\n`);
    rmSync(dir, { recursive: true });
    const odd = mkdtempSync(join(tmpdir(), "zhinu-bin-"));
    writeFileSync(join(odd, "sed"), "#!/bin/sh\nexit 1\n");
    chmodSync(join(odd, "sed"), 0o755);
    expect(await run(put, { HOME: home, PATH: `${odd}:${process.env.PATH}` })).toContain("The code wasn't used and your settings are as they were");
    expect([readFileSync(at, "utf8"), existsSync(`${at}.qixi-new`)]).toEqual(["a = 1\n", false]);
    // Only after the exchange a folder is in the file's place: the key isn't lost.
    rmSync(at);
    await run(make, { HOME: home });
    writeFileSync(`${at}.qixi-draft`, 'x = "Bearer QIXI_KEY"\n');
    const curl = spawnSync("sh", ["-c", "command -v curl"], { encoding: "utf8" }).stdout.trim();
    writeFileSync(join(bin, "curl"), `#!/bin/sh\n"${curl}" "$@"\nmkdir "${at}"\n`);
    const said = await run(put, { HOME: home, PATH: `${bin}:${process.env.PATH}` }), kept = /^x = "Bearer ([\w-]{43})"\n$/.exec(readFileSync(`${at}.qixi-new`, "utf8"))![1]!;
    expect(store.byToken(kept)!.person).toBe("Zoe");
    expect(said).toContain(`are in ${at}.qixi-new`);
    expect(said).not.toContain(kept);
    store.removeDevice(store.byToken(kept)!.device);
  });

  it("give Claude Code the header, replace only after the exchange, and print nothing of the key", async () => {
    const page = await (await fetch(`${base}/connect.md`)).text(), yan = signIn("Yan", "viewer"), bin = mkdtempSync(join(tmpdir(), "zhinu-bin-")), log = join(bin, "log");
    const claude = (then: string) => {
      writeFileSync(join(bin, "claude"), `#!/bin/sh\nprintf '%s\\n' "$@" | tee -a "${log}"\n${then}\n`);
      chmodSync(join(bin, "claude"), 0o755);
      rmSync(log, { force: true });
    };
    const go = (c: string, how: (cmd: string) => string = (x) => x) => run(how(commands(page, "Claude Code", c)[0]!), { PATH: `${bin}:${process.env.PATH}` });
    const args = () => readFileSync(log, "utf8").split("\n").slice(0, -1), replace = (x: string) => x.replace("replace=no", "replace=yes");
    claude("");
    expect(await go(code(yan).code)).toBe(connected("Yan", "look"));
    expect(args().slice(0, -1)).toEqual(["mcp", "add", "--scope", "user", "--transport", "http", "qixi", `${base}/mcp`, "--header"]);
    expect(store.byToken(args().at(-1)!.replace("Authorization: Bearer ", ""))).toMatchObject({ person: "Yan", level: "viewer" });
    // Without a key nothing is removed or added.
    claude("");
    expect(await go("wrong", replace)).toContain("404");
    expect(existsSync(log)).toBe(false);
    await go(code(yan).code, replace);
    expect(args().slice(0, 7)).toEqual(["mcp", "remove", "--scope", "user", "qixi", "mcp", "add"]);
    claude("exit 1");
    const failed = await go(code(yan).code);
    expect(failed).toContain("Adding it failed. Tell your person to end the unused entry");
    expect(failed).not.toMatch(/Connected as|[\w-]{43}/);
    store.removePerson("Yan");
  });
});
