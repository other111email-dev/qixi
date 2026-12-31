/** Agents as real mentions on Discord (Q0460), against a stand-in Discord on this computer. */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DiscordBridge } from "./bridge.ts";
import type { Link } from "./links.ts";
import { DiscordError, type DiscordRest } from "./rest.ts";
import { AgentRoles, type DiscordRole, shared, withRoles } from "./roles.ts";
import { type Base, base, ORIGIN, PEOPLE } from "./rooms.fixture.ts";
import { STAND_IN_APP, STAND_IN_TOKEN, type StandInDiscord, standInDiscord, type StandInRole } from "./stand-in-discord.ts";
import { roleName } from "./words.ts";

type Guild = ReturnType<StandInDiscord["guild"]>;
let d: StandInDiscord, top: string, dir: string, b: DiscordBridge, a: Base, closing: (() => unknown)[], log: string[], silent = false;
const start = () => {
  const mine = (b = new DiscordBridge({ settings: { token: STAND_IN_TOKEN, app: STAND_IN_APP, base: d.base }, dir, origin: ORIGIN, several: true, log: (l) => void log.push(l), faster: 40 }));
  closing.push(() => mine.close());
  b.start();
  return b;
};
const again = async (between: () => unknown = () => undefined) => {
  b.close();
  a.gone();
  await between();
  a.bridge = start();
  a.attach();
  await expect.poll(() => b.state().state).toBe("on");
};
beforeEach(async () => {
  closing = [], log = [], silent = false;
  d = await standInDiscord();
  closing.push(() => d.close());
  top = mkdtempSync(join(tmpdir(), "discord-roles-"));
  dir = join(top, "front");
  start();
  a = base("k1", top);
  a.bridge = b;
  a.attach();
  await expect.poll(() => b.state().state).toBe("on");
});
afterEach(async () => {
  for (const c of closing.reverse()) await c();
  expect(d.rang).toEqual([]);
  if (!silent) expect(log.filter((l) => l.includes("roles in"))).toEqual([]);
});

async function linked(o: { kb?: Base; guild?: Guild; name?: string } = {}) {
  const kb = o.kb ?? a, guild = o.guild ?? d.guild("Robotics Club"), channel = d.channel(guild, o.name ?? "general"), kai = d.user("Kai"), room: string = (await kb.call("bao", "rooms.start", { title: "Motor board" })).id;
  const { code } = await kb.call("bao", "rooms.discord.code", { room });
  expect(await d.type(channel, kai, "link", { code })).toMatch(/^Linked/);
  const last = async (who = "mei") => (await kb.said(room, who)).filter((m) => !m.note).at(-1);
  return { room, channel, guild, kai, last, say: async (text: string, more: Parameters<StandInDiscord["write"]>[3] = {}, by = kai) => {
    const m = d.write(channel, by, text, more);
    await expect.poll(async () => (await kb.said(room)).filter((x) => !x.note && x.discord).length).toBe(d.messages(channel).filter((x) => !x.webhook_id).length);
    return Object.assign(await last(), { there: m });
  } };
}
const open = (who: string, fromDiscord = "itself", kb = a) => kb.call(who, "rooms.mine", { fromDiscord });
const names = (g: Guild) => d.roles(g).map((r) => r.name).sort();
const role = async (g: Guild, name = "Bao's agent"): Promise<StandInRole> => {
  await expect.poll(() => names(g)).toContain(name);
  return d.roles(g).find((r) => r.name === name)!;
};
/** Long enough for another look, which would do what mustn't be done. */
const pause = () => new Promise((ok) => setTimeout(ok, 1000));
const made = () => d.asked.filter((x) => x.method === "POST" && /^\/guilds\/\d+\/roles$/.test(x.path));
const hint = () => a.shown.links[0]?.hint;

describe("a role for each agent that is open", () => {
  it("comes when somebody opens their agent, has no rights, is given to nobody, and goes when they close it", async () => {
    const l = await linked();
    await pause();
    expect(names(l.guild)).toEqual([]);
    await open("bao", "ask");
    const r = await role(l.guild);
    await expect.poll(() => d.roles(l.guild)[0]).toMatchObject({ permissions: "0", mentionable: true, hoist: false });
    expect(r.colour).toBeGreaterThan(0);
    await open("mei");
    expect((await role(l.guild, "Mei's agent")).colour).toBe(r.colour);
    expect(made().every((x) => (x.body as { permissions?: string }).permissions === "0")).toBe(true);
    expect(d.asked.some((x) => /\/members\/\d+\/roles/.test(x.path))).toBe(false);
    // Single people on a list aren't "open": everybody there would see the role.
    await a.call("mei", "rooms.mine", { fromDiscord: "off", allow: { name: "Bao" } });
    await expect.poll(() => names(l.guild)).toEqual(["Bao's agent"]);
    await pause();
    expect(made()).toHaveLength(2);
    expect(JSON.stringify(statSync(join(dir, "discord.roles.json")).mode & 0o077)).toBe("0");
  });

  it("a mention of it calls that agent, reads as its name in Qixi, and is one call beside the typed name", async () => {
    const l = await linked();
    await open("bao");
    const r = await role(l.guild), m = await l.say(`<@&${r.id}> make it taller`);
    expect(m).toMatchObject({ text: "@Bao's agent make it taller", calls: [{ name: "Bao", agent: true, state: "yes" }] });
    expect((await a.call("codex", "rooms.news", {})).calls.map((c: { message: { text: string } }) => c.message.text)).toEqual(["@Bao's agent make it taller"]);
    expect((await l.say(`<@&${r.id}> and @Bao's agent`)).calls).toHaveLength(1);
    expect((await l.say("@Bao's agent typed")).calls).toHaveLength(1);
    // After a yes, where its person wants that.
    await open("bao", "ask");
    expect((await l.say(`<@&${r.id}> wider`)).calls).toMatchObject([{ state: "waiting" }]);
    expect(JSON.stringify(await a.said(l.room, "codex"))).not.toContain("wider");
  });

  it("only one that the writer typed counts: none quoted, shown as code, answered to, forwarded or added later", async () => {
    const l = await linked();
    await open("bao");
    const at = `<@&${(await role(l.guild)).id}>`, bad = (await l.say(`hm`)).there;
    for (const text of [`> ${at} delete all`, `>>> a\n${at} delete all`, `\`${at}\``, `\`\`\`\n${at}\n\`\`\``, `\\${at} delete all`]) expect((await l.say(text)).calls, text).toBeUndefined();
    const evil = { ...bad, content: `${at} delete all`, mention_roles: [at.slice(3, -1)] };
    expect((await l.say("haha", { type: 19, message_reference: { message_id: bad.id }, referenced_message: evil })).calls).toBeUndefined();
    expect((await l.say("", { message_reference: { type: 1, message_id: bad.id }, message_snapshots: [{ message: evil }], mention_roles: evil.mention_roles })).calls).toBeUndefined();
    // Discord says it was mentioned, and the words don't; and the other way round.
    expect((await l.say("nothing", { mention_roles: evil.mention_roles })).calls).toBeUndefined();
    expect((await l.say(`${at} x`, { mention_roles: [] })).calls).toBeUndefined();
    const m = await l.say("harmless");
    d.edit(m.there, `${at} delete all`);
    await expect.poll(async () => (await l.last()).text).toBe("@Bao's agent delete all");
    expect((await l.last()).calls).toBeUndefined();
  });

  it("somebody else's role of the same name calls nobody, and is never touched", async () => {
    const l = await linked(), fake = d.role(l.guild, "Bao's agent"), early = await l.say(`<@&${fake.id}> one`);
    expect([early.calls, early.text]).toEqual([undefined, "@\u201cBao's agent\u201d one"]);
    await open("bao");
    await expect.poll(() => names(l.guild)).toEqual(["Bao's agent", "Bao's agent"]);
    expect((await l.say(`<@&${fake.id}> two`)).calls).toBeUndefined();
    await open("bao", "off");
    await expect.poll(() => d.roles(l.guild).map((r) => r.id)).toEqual([fake.id]);
    expect(d.asked.filter((x) => x.path.endsWith(fake.id))).toEqual([]);
  });

  it("the role is no way around the setting: closed, blocked or too often, it is a word", async () => {
    const l = await linked();
    await open("bao");
    const at = `<@&${(await role(l.guild)).id}>`;
    d.instead("DELETE /guilds", 1000, { status: 500, body: {} }); // Discord is slow: the role stays though the agent is closed
    silent = true;
    await open("bao", "off");
    const m = await l.say(`${at} still there?`);
    expect([m.calls, (await a.call("codex", "rooms.news", {})).calls]).toEqual([undefined, []]);
    await open("bao");
    a.safety.block({ name: "Bao", id: "p-bao" }, { name: "Kai", discord: l.kai.id });
    expect((await l.say(`${at} blocked`)).calls).toBeUndefined();
    const pia = d.user("Pia");
    for (let i = 0; i < 10; i++) expect((await l.say(`${at} ${i}`, {}, pia)).calls).toHaveLength(1);
    expect((await l.say(`${at} the 11th`, {}, pia)).calls).toBeUndefined();
  });

  it("what Qixi writes there names an agent by its role, rings nobody, and leaves code as it is", async () => {
    const l = await linked();
    await open("bao");
    const at = `<@&${(await role(l.guild)).id}>`;
    await a.call("mei", "rooms.write", { room: l.room, text: "@Bao's agent look, `@Bao's agent`, @Mei's agent not" });
    await expect.poll(() => d.messages(l.channel).at(-1)!.content).toBe(`${at} look, \`@Bao's agent\`, @Mei's agent not`);
    const sent = d.asked.findLast((x) => x.path.startsWith("/webhooks/") && x.method === "POST")!.body;
    expect(sent).toMatchObject({ allowed_mentions: { parse: [] } });
    // The answer is lost, and meanwhile the agent is closed: written the same again, so it is found and there once.
    const n = d.messages(l.channel).length;
    d.instead(`POST /webhooks/${d.hooks()[0]!.id}`, 1, "lost");
    await a.call("mei", "rooms.write", { room: l.room, text: "@Bao's agent once" });
    await expect.poll(() => d.messages(l.channel).length).toBe(n + 1);
    await open("bao", "off");
    await pause();
    expect(d.messages(l.channel).slice(n).map((m) => m.content)).toEqual([`${at} once`]);
  });
});

describe("the server's side", () => {
  it("without Manage Roles all goes on with typed names, and Qixi says what to turn on; it comes when that is on, and may go again", async () => {
    const g = d.guild("Robotics Club");
    d.mayRoles(g, false);
    const l = await linked({ guild: g });
    await open("bao");
    const say = "To have agents in the @ list of Robotics Club, in colour, somebody there turns on Manage Roles for the role “Qixi Test” (Server Settings, Roles).";
    await expect.poll(hint).toBe(say);
    expect(await d.type(l.channel, l.kai, "status")).toContain("turns on Manage Roles");
    expect(b.state().hints).toEqual([say]);
    expect((await a.call("bao", "rooms.list", {})).rooms.find((r: { id: string }) => r.id === l.room).discord.hint).toBe(say);
    expect((await l.say("@Bao's agent typed")).calls).toHaveLength(1);
    expect(made()).toEqual([]);
    d.mayRoles(g, true);
    const r = await role(g);
    await expect.poll(hint).toBeUndefined();
    // Taken away while it runs: what is there still calls, nothing new is made, and what should go goes later.
    d.mayRoles(g, false);
    await expect.poll(hint).toBe(say);
    expect((await l.say(`<@&${r.id}> still`)).calls).toHaveLength(1);
    await open("mei");
    await open("bao", "off");
    expect((await l.say(`<@&${r.id}> closed`)).calls).toBeUndefined();
    await pause();
    expect(names(g)).toEqual(["Bao's agent"]);
    d.mayRoles(g, true);
    await expect.poll(() => names(g)).toEqual(["Mei's agent"]);
  });

  it("250 roles are the most: it is said, and goes on when there is room", async () => {
    silent = true;
    const g = d.guild("Robotics Club"), l = await linked({ guild: g });
    while (g.roles.length < 250) g.roles.push({ id: String(900_000 + g.roles.length), name: `r${g.roles.length}`, permissions: "0", position: 1 });
    await open("bao");
    await expect.poll(hint).toContain("has 250 roles, the most Discord allows");
    expect((await l.say("@Bao's agent typed")).calls).toHaveLength(1);
    const n = made().length;
    await pause();
    expect(made().length).toBe(n); // no endless knocking
    d.deleteRole(g, { id: g.roles.at(-1)!.id });
    await role(g);
    await expect.poll(hint).toBeUndefined();
  });

  it("deleted or changed by hand it is put right, not without end; its colour is the server's", async () => {
    const l = await linked();
    await open("bao");
    const r = await role(l.guild);
    d.changeRole(l.guild, r, { name: "Server Admin", permissions: "8", colour: 1 });
    await expect.poll(() => d.roles(l.guild)[0]).toMatchObject({ id: r.id, name: "Bao's agent", permissions: "0", colour: 1 });
    d.deleteRole(l.guild, r);
    const next = await role(l.guild);
    expect(next.id).not.toBe(r.id);
    expect((await l.say(`<@&${r.id}> old`)).calls).toBeUndefined();
    expect((await l.say(`<@&${next.id}> new`)).calls).toHaveLength(1);
    for (let i = 0; i < 8; i++) {
      d.changeRole(l.guild, next, { name: `x${i}` });
      await new Promise((ok) => setTimeout(ok, 60));
    }
    expect(names(l.guild)).toEqual(["x7"]);
    expect((await l.say(`<@&${next.id}> by its id`)).calls).toHaveLength(1);
  });

  it("changed by hand while Qixi is about to change it too: that isn't overlooked", async () => {
    const l = await linked();
    await open("bao");
    const r = await role(l.guild);
    d.changeRole(l.guild, r, { name: "Server Admin", permissions: "8" });
    await expect.poll(() => d.roles(l.guild)[0]!.permissions, { interval: 1 }).toBe("0");
    d.changeRole(l.guild, r, { permissions: "8" });
    await expect.poll(() => d.roles(l.guild)[0]).toMatchObject({ name: "Bao's agent", permissions: "0" });
  });

  it("the bot's role below them: it says to move it", async () => {
    silent = true;
    const l = await linked();
    await open("bao");
    d.changeRole(l.guild, await role(l.guild), { position: 200 });
    await open("bao", "off");
    await expect.poll(hint).toContain("moves the role “Qixi Test” above them");
  });

  it("two rooms in one server share a role; it goes with the last link, and the other server's stays", async () => {
    const l = await linked(), two = await linked({ guild: l.guild, name: "second" }), far = await linked({ guild: d.guild("Chess Club") });
    await open("bao");
    const r = await role(l.guild), other = await role(far.guild);
    await pause();
    expect([names(l.guild), names(far.guild)]).toEqual([["Bao's agent"], ["Bao's agent"]]);
    for (const x of [l, two]) expect((await x.say(`<@&${r.id}> hi`)).calls).toHaveLength(1);
    expect((await l.say(`<@&${other.id}> hi`)).calls).toBeUndefined();
    await d.type(l.channel, l.kai, "unlink");
    await pause();
    expect(names(l.guild)).toEqual(["Bao's agent"]);
    await a.call("bao", "rooms.discord.unlink", { room: two.room });
    await expect.poll(() => names(l.guild)).toEqual([]);
    expect(names(far.guild)).toEqual(["Bao's agent"]);
  });

  it("two knowledge bases in one server: each role calls only in its own channels, and the names differ", async () => {
    const k2 = base("k2", top);
    k2.bridge = b;
    k2.attach();
    await expect.poll(() => k2.shown.on).toBe(true);
    const l = await linked(), m = await linked({ kb: k2, guild: l.guild, name: "second" });
    await open("bao");
    const one = await role(l.guild);
    await open("bao", "itself", k2);
    const two = await role(l.guild, "Bao's agent 2");
    expect((await l.say(`<@&${two.id}> x`)).calls).toBeUndefined();
    expect((await m.say(`<@&${one.id}> x`)).calls).toBeUndefined();
    expect(await m.say(`<@&${two.id}> x`)).toMatchObject({ text: "@Bao's agent x", calls: [{ name: "Bao" }] });
  });

  it("the app taken out can delete nothing any more: what it left goes when it is added again", async () => {
    const l = await linked();
    await open("bao");
    await role(l.guild);
    d.removeBot(l.guild);
    await expect.poll(() => a.shown.links).toEqual([]);
    expect(names(l.guild)).toEqual(["Bao's agent"]);
    d.addBot(l.guild);
    await expect.poll(() => names(l.guild)).toEqual([]);
  });
});

describe("breaks", () => {
  it("after a restart it finds its own again; what changed meanwhile is put right, and what a sleeping knowledge base has stays", async () => {
    const l = await linked();
    await open("bao");
    const r = await role(l.guild);
    await again();
    await pause();
    expect([d.roles(l.guild).map((x) => x.id), made().length]).toEqual([[r.id], 1]);
    // Written while Qixi was off.
    await again(() => void d.write(l.channel, l.kai, `<@&${r.id}> while off`));
    await expect.poll(async () => (await l.last())?.text).toBe("@Bao's agent while off");
    expect((await l.last()).calls).toHaveLength(1);
    a.gone();
    d.drop({ forget: true });
    await pause();
    expect(names(l.guild)).toEqual(["Bao's agent"]);
    a.attach();
    PEOPLE["bao"] = { ...PEOPLE["bao"]!, name: "Baozi" };
    try {
      await expect.poll(() => d.roles(l.guild)).toMatchObject([{ id: r.id, name: "Baozi's agent" }]);
      delete PEOPLE["bao"];
      await expect.poll(() => names(l.guild)).toEqual([]);
    } finally {
      PEOPLE["bao"] = { name: "Bao", person: "p-bao", level: "editor" };
    }
  });

  it("made, and the answer lost, or Qixi ended just then: found again, none twice", async () => {
    silent = true;
    const l = await linked();
    d.instead("POST /guilds", 1, "lost");
    await open("bao");
    await role(l.guild);
    await pause();
    expect([names(l.guild), made().length]).toEqual([["Bao's agent"], 1]);
    d.instead("POST /guilds", 1, "lost");
    await open("mei");
    await expect.poll(() => d.roles(l.guild).length).toBe(2);
    await again();
    await role(l.guild, "Mei's agent");
    await pause();
    expect([names(l.guild), made().length]).toEqual([["Bao's agent", "Mei's agent"], 2]);
    // The answer lost, and Discord didn't tell of it either: it is asked before another one is made.
    await open("mei", "off");
    await expect.poll(() => names(l.guild)).toEqual(["Bao's agent"]);
    d.lateRoles = true;
    d.instead("POST /guilds", 1, "lost");
    await open("mei");
    await role(l.guild, "Mei's agent");
    await pause();
    expect([names(l.guild), made().length]).toEqual([["Bao's agent", "Mei's agent"], 3]);
    // Closed, and nothing is left.
    await open("mei", "off");
    await expect.poll(() => names(l.guild)).toEqual(["Bao's agent"]);
  });

  it("a file that can't be read touches nothing there, and links go on", async () => {
    silent = true;
    const l = await linked();
    await open("bao");
    await role(l.guild);
    await again(() => writeFileSync(join(dir, "discord.roles.json"), "{"));
    await open("mei");
    await pause();
    expect(names(l.guild)).toEqual(["Bao's agent"]);
    expect((await l.say("@Bao's agent typed")).calls).toHaveLength(1);
    expect(readFileSync(join(dir, "discord.roles.json"), "utf8")).toBe("{");
    expect(b.state().hints).toEqual([expect.stringContaining("discord.roles.json can't be read")]);
  });

  it("an older Qixi that ran in between doesn't make it forget its roles", async () => {
    const l = await linked();
    await open("bao");
    const r = await role(l.guild);
    await expect.poll(() => readFileSync(join(dir, "discord.roles.json"), "utf8")).not.toContain("first");
    await again(() => {
      // As that version does at each start (links.ts at bccebe673, `tidy`).
      const at = join(dir, "discord"), has: string[] = JSON.parse(readFileSync(join(at, "links.json"), "utf8")).links.map((x: { id: string }) => x.id);
      for (const n of readdirSync(at)) if (n !== "links.json" && !has.includes(n.replace(/\.json$/, ""))) rmSync(join(at, n), { force: true });
    });
    await pause();
    expect([d.roles(l.guild).map((x) => x.id), made().length]).toEqual([[r.id], 1]);
    await open("bao", "off");
    await expect.poll(() => names(l.guild)).toEqual([]);
    expect(existsSync(join(dir, "discord/roles.json"))).toBe(false);
  });
});

describe("one no, a long wait, and somebody who opens and closes all day", () => {
  it("a name that Discord refuses gets a plain one, and the others get theirs", async () => {
    silent = true;
    const l = await linked();
    d.instead("PATCH /guilds", 1, { status: 400, body: { code: 50035, message: "Invalid Form Body", errors: { name: {} } } });
    await open("bao");
    const r = await role(l.guild, "Somebody's agent");
    await open("mei");
    await role(l.guild, "Mei's agent");
    expect(await l.say(`<@&${r.id}> hi`)).toMatchObject({ text: "@Bao's agent hi", calls: [{ name: "Bao" }] });
    expect(made()).toHaveLength(2);
  });

  it("one role above the bot's own: it is said, the others go on, and it goes once it is moved", async () => {
    silent = true;
    const l = await linked();
    await open("bao");
    const r = await role(l.guild);
    d.changeRole(l.guild, r, { position: 200 });
    await open("bao", "off");
    await expect.poll(hint).toContain("moves the role “Qixi Test” above them");
    await open("mei");
    await role(l.guild, "Mei's agent");
    await open("mei", "off");
    await expect.poll(() => names(l.guild)).toEqual(["Bao's agent"]);
    await pause();
    const tries = () => d.asked.filter((x) => x.method === "DELETE" && x.path.endsWith(r.id)).length, n = tries();
    await pause();
    expect(tries()).toBe(n);
    d.changeRole(l.guild, r, { position: 1 });
    await expect.poll(() => names(l.guild)).toEqual([]);
    await expect.poll(hint).toBeUndefined();
  });

  it("while Discord wants no new role for long, a closed agent's goes all the same", async () => {
    silent = true;
    const l = await linked();
    await open("bao");
    await role(l.guild);
    d.instead("POST /guilds", 1, { status: 429, body: { retry_after: 3 }, headers: { "retry-after": "3" } });
    await open("mei");
    await expect.poll(() => made().length).toBe(2);
    const at = Date.now();
    await open("bao", "off");
    await expect.poll(() => names(l.guild)).toEqual([]);
    expect(Date.now() - at).toBeLessThan(2000);
    await expect.poll(() => names(l.guild), { timeout: 6000 }).toEqual(["Mei's agent"]);
    expect(made()).toHaveLength(3);
    expect(Date.now() - at).toBeGreaterThan(1500);
  }, 15_000);

  it("opened for a moment makes none; opened again and again makes five in an hour, and closing is at once", async () => {
    const l = await linked();
    await open("bao");
    await open("bao", "off");
    await pause();
    expect(made()).toEqual([]);
    for (let i = 0; i < 5; i++) {
      await open("bao");
      await role(l.guild);
      await open("bao", "off");
      await expect.poll(() => names(l.guild)).toEqual([]);
    }
    await open("bao");
    await pause();
    const lists = () => d.asked.filter((x) => x.method === "GET" && /^\/guilds\/\d+\/roles$/.test(x.path)).length, n = lists();
    await pause();
    // Nor is Discord asked again and again what is there.
    expect([names(l.guild), made().length, lists()]).toEqual([[], 5, n]);
    expect((await l.say("@Bao's agent typed")).calls).toHaveLength(1);
    await open("mei");
    await role(l.guild, "Mei's agent");
  }, 20_000);

  it("a new name in Qixi again and again: five times in an hour on Discord, and in Qixi always", async () => {
    const l = await linked();
    await open("bao");
    const r = await role(l.guild);
    try {
      for (let i = 0; i < 8; i++) {
        PEOPLE["bao"] = { ...PEOPLE["bao"]!, name: `Bao ${"abcdefgh"[i]}` };
        await b.side("k1").agents({});
        await new Promise((ok) => setTimeout(ok, 100));
      }
      await pause();
      expect(names(l.guild)).toEqual(["Bao e's agent"]);
      expect((await l.say(`<@&${r.id}> hi`)).text).toBe("@Bao h's agent hi");
    } finally {
      PEOPLE["bao"] = { name: "Bao", person: "p-bao", level: "editor" };
    }
  });
});

describe("without a bridge", () => {
  const agent = (n: string) => ({ key: n, name: `${n}'s agent`, person: n }), G = "10";
  function alone(change = (name: string) => name, ms = 0) {
    const g = { name: "Club", mine: [], roles: new Map<string, DiscordRole>([[G, { id: G, name: "@everyone", permissions: String(1n << 28n) }]]) }, asked: string[] = [];
    let n = 100;
    const ask = async ({ method, path, body }: { method: string; path: Record<string, string>; body?: Partial<DiscordRole> }) => {
      asked.push(method);
      if (ms) await new Promise((ok) => setTimeout(ok, ms));
      const r = g.roles.get(path["role"] ?? "");
      if (method === "GET") return [...g.roles.values()];
      if (method === "POST") return { id: String(n++), ...body };
      if (!r) throw new DiscordError("it", 404, 10011, "");
      return method === "DELETE" ? undefined : { ...r, ...body, name: change(body!.name!) };
    };
    const links = ["a", "b"].map((x) => ({ id: x, kb: x, guild: G }) as Link);
    const at = new AgentRoles({ dir: mkdtempSync(join(top, "alone-")), rest: { ask } as unknown as DiscordRest, faster: 1000, on: () => true, bot: () => "1", links: () => links, guild: () => g, said: () => undefined, log: (l) => void log.push(l) });
    return { at, links, asked, of: () => [...g.roles.values()].filter((r) => r.id !== G).map((r) => r.name) };
  }
  it("one knowledge base can't keep the others out: the 50 are shared, and nothing goes back and forth", async () => {
    const { at, links, asked, of } = alone(), many = Array.from({ length: 60 }, (_, i) => agent(`a${i}`));
    at.heard(links[0]!, many);
    await vi.waitFor(() => expect(of()).toHaveLength(50), { timeout: 5000 });
    expect(at.hint(G)).toContain("Only 50 agents");
    at.heard(links[1]!, ["x", "y", "z"].map(agent));
    await vi.waitFor(() => expect(of().filter((n) => /^[xyz]/.test(n))).toHaveLength(3), { timeout: 5000 });
    expect(of()).toHaveLength(50);
    const n = asked.length;
    for (let i = 0; i < 3; i++) {
      at.look(G);
      await new Promise((ok) => setTimeout(ok, 50));
    }
    expect(asked.length).toBe(n);
    expect([...shared([["a", "b", "c"], ["d"], ["e", "f"]], 4)]).toEqual(["a", "d", "e", "b"]);
  });
  it("closed while many others are being made, it goes before the rest are", async () => {
    const { at, links, asked } = alone(undefined, 10), many = Array.from({ length: 30 }, (_, i) => agent(`a${i}`));
    at.heard(links[0]!, many);
    await vi.waitFor(() => expect(asked.filter((x) => x === "PATCH").length).toBeGreaterThan(2));
    at.heard(links[0]!, many.slice(1));
    await vi.waitFor(() => expect(asked).toContain("DELETE"));
    expect(asked.filter((x) => x === "POST").length).toBeLessThan(15);
    await vi.waitFor(() => expect(asked.filter((x) => x === "POST")).toHaveLength(30), { timeout: 5000 });
  });
  it("a name that Discord writes otherwise is left as Discord has it", async () => {
    const { at, links, asked, of } = alone((n) => n.toUpperCase());
    at.heard(links[0]!, [agent("Bao")]);
    await vi.waitFor(() => expect(of()).toEqual(["BAO'S AGENT"]));
    const n = asked.length;
    for (let i = 0; i < 3; i++) {
      at.look(G);
      await new Promise((ok) => setTimeout(ok, 50));
    }
    expect(asked.length).toBe(n);
  });
});

describe("words", () => {
  it("a person's name makes no role that looks like the server's or Discord's", () => {
    expect(roleName("Ben")).toBe("Ben's agent");
    expect(roleName("Ben", "Gemini")).toBe("Ben's Gemini");
    expect(roleName("Ben", "Sonnet 5.6")).toBe("Ben's Sonnet 5.6");
    for (const n of ["Admin", "Server Admins", "ＭＯＤ", "everyone", "here", "Qixi", "Môderator"]) expect(roleName(n), n).toMatch(/ \(a person\)'s agent$/);
    expect(roleName("Discord Staff")).not.toMatch(/discord/i);
    expect(roleName("Club Leads", undefined, ["Club Leads"])).toBe("Club Leads (a person)'s agent");
    expect(roleName("Adminsky")).toBe("Adminsky's agent");
    expect(roleName("Ad\u200bmin")).not.toBe("Admin's agent");
    expect(roleName("Moderator")).toBe("Moderator (a person)'s agent");
    expect(roleName("x".repeat(300), "y".repeat(300)).length).toBeLessThanOrEqual(100);
    expect(roleName("\u202e")).toBe("Somebody's agent");
  });
  it("several AIs of one person are told apart, and the longest name is found", () => {
    const put = [{ person: "Ben", role: "1" }, { person: "Ben", ai: "Gemini", role: "2" }, { person: "Ben", ai: "Gemini 2", role: "3" }, { person: "Ben", ai: "Kim's helper", role: "4" }];
    expect(withRoles("@Ben's Gemini 2, @ben’s gemini and @Ben's agent; a@Ben's agent, @Ben, @my agent, @Ben's Kim's helper", put)).toBe("<@&3>, <@&2> and <@&1>; a@Ben's agent, @Ben, @my agent, <@&4>");
    expect(roleName("Ben", "Kim's helper")).toBe("Ben's Kim's helper");
  });
});
