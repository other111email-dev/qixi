/** The list of people, links and devices (Q0058): one use, hashed, expiring, kept over a restart, removable, bounded. */
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AccessStore, DEVICE_DAYS, deviceLabel, INVITE_HOURS, isOf, MAX_DEVICES, MAX_INVITES, personName } from "./store.ts";

const dir = () => mkdtempSync(join(tmpdir(), "qixi-access-"));
const UA = "Mozilla/5.0 (Android 14; Mobile; rv:128.0) Gecko/128.0 Firefox/128.0";
/** A store with a clock the test moves. */
const at = (d: string) => {
  const clock = { t: Date.parse("2026-12-23T00:00:00Z") };
  return { clock, s: new AccessStore(d, () => clock.t) };
};

describe("access.json", () => {
  it("a link signs one browser in, once; only hashes are kept, for this account only", () => {
    const d = dir(), { s } = at(d);
    const i = s.invite({ person: "Mei", level: "editor", by: "Ben" });
    expect(s.look(i.code)).toMatchObject({ person: "Mei", level: "editor" });
    const r = s.redeem(i.code, UA)!;
    expect(s.redeem(i.code, UA)).toBeUndefined();
    expect(s.look(i.code)).toBeUndefined();
    expect(s.byToken(r.token)).toMatchObject({ person: "Mei", level: "editor" });
    expect(s.byToken(i.code)).toBeUndefined();
    const text = readFileSync(join(d, "access.json"), "utf8");
    expect(text).not.toContain(i.code);
    expect(text).not.toContain(r.token);
    if (process.platform !== "win32") expect(statSync(join(d, "access.json")).mode & 0o077).toBe(0);
    expect(existsSync(join(d, "access.json.lock"))).toBe(false);
    expect(s.list().devices[0]!.label).toBe("Firefox on Android");
  });

  it("links and devices are there after a restart, and end by themselves", () => {
    const d = dir(), { s, clock } = at(d);
    const i = s.invite({ person: "Mei", level: "viewer", by: "Ben" }), j = s.invite({ person: "Li", level: "viewer", by: "Ben" });
    const again = new AccessStore(d, () => clock.t);
    const { token } = again.redeem(i.code, UA)!;
    expect(s.byToken(token)).toMatchObject({ person: "Mei" }); // another program's change is seen
    clock.t += INVITE_HOURS * 3600_000 + 1;
    expect(again.redeem(j.code, UA)).toBeUndefined();
    clock.t += DEVICE_DAYS * 86400_000;
    expect(again.byToken(token)).toBeUndefined();
    expect(again.list().devices).toEqual([]);
  });

  it.skipIf(process.platform === "win32")("only a file that isn't there means nobody: one that can't be reached is an error", () => {
    const d = dir(), { s } = at(d), file = join(d, "access.json");
    expect(s.people()).toEqual([]);
    const { token } = s.redeem(s.invite({ person: "Mei", level: "editor", by: "Ben" }).code, UA)!;
    renameSync(file, `${file}.kept`);
    symlinkSync(file, file); // leads to itself
    expect(() => s.byToken(token)).toThrow(/ELOOP/);
    expect(() => s.byToken(token)).toThrow(/ELOOP/);
    rmSync(file);
    renameSync(`${file}.kept`, file);
    expect(s.byToken(token)).toMatchObject({ person: "Mei" });
  });

  it("a removed device, a changed level and a cancelled link count at once", () => {
    const { s } = at(dir());
    let changes = 0;
    s.onChange = () => void changes++;
    const { token } = s.redeem(s.invite({ person: "Mei", level: "editor", by: "Ben" }).code, UA)!;
    const id = s.byToken(token)!.device;
    s.setLevel("mei", "viewer");
    expect(s.byDevice(id)!.level).toBe("viewer");
    expect(s.removeDevice(id)).toBe(true);
    expect(s.removeDevice(id)).toBe(false);
    expect(s.byToken(token)).toBeUndefined();
    expect(changes).toBe(2);
    const i = s.invite({ person: "Li", level: "editor", by: "Ben" });
    expect(s.cancelInvite(i.id)).toBe(true);
    expect(s.look(i.code)).toBeUndefined();
    // Signed out isn't removed: both stay, with what they may do, until an owner takes them off the list.
    expect(s.list().people).toEqual([{ name: "Mei", level: "viewer" }, { name: "Li", level: "editor" }]);
  });

  it("a removed person is gone with every device and link; the same name later is somebody else", () => {
    const d = dir(), { s } = at(d);
    // A list from before people had ids: they get one when it is first asked for.
    writeFileSync(join(d, "access.json"), JSON.stringify({ schemaVersion: 1, people: [{ name: "Mei", level: "editor" }], invites: [], devices: [] }));
    const first = s.personId("mei");
    expect(first).toBeTruthy();
    const { token } = s.redeem(s.invite({ person: "Mei", level: "editor", by: "Ben" }).code, UA)!;
    const link = s.invite({ person: "Mei", level: "editor", by: "Ben" }).code;
    expect(s.personId("Mei")).toBe(first);
    let changes = 0;
    s.onChange = () => void changes++;
    expect(s.removePerson(" MEI ")).toBe(true);
    expect(changes).toBe(1);
    expect(s.removePerson("Mei")).toBe(false);
    expect(s.byToken(token)).toBeUndefined();
    expect(s.look(link)).toBeUndefined();
    expect(s.list()).toEqual({ people: [], invites: [], devices: [] });
    s.invite({ person: "Mei", level: "viewer", by: "Ben" });
    expect(s.personId("Mei")).not.toBe(first);
    // What is kept under the name without an id was the first one's: she was here before ids.
    expect([isOf({ by: "Mei" }, { name: "Mei", id: first!, before: true }), isOf({ by: "Mei" }, s.named("Mei")), isOf({ by: "Mei", person: first }, s.named("Mei")), isOf({ by: "Mei", person: s.personId("Mei") }, s.named("Mei"))]).toEqual([true, false, false, true]);
    expect(isOf({ by: "Zoe" }, s.named("Zoe"))).toBe(false); // on no list
    // The first owner of an empty list set this Qixi up; whoever is first after everybody was removed didn't.
    const t = at(dir()).s;
    t.invite({ person: "Ben", level: "owner", by: "Ben" });
    expect(t.named("Ben").before).toBe(true);
    t.removePerson("Ben");
    t.invite({ person: "Ben", level: "owner", by: "Ben" });
    expect(t.named("Ben").before).toBeUndefined();
  });

  it("one person per name: a link can't quietly give someone other rights", () => {
    const { s } = at(dir());
    s.invite({ person: "Ben", level: "owner", by: "Ben" });
    expect(() => s.invite({ person: "ben ", level: "viewer", by: "Ben" })).toThrow(/already here with the permission Server admin/);
    expect(() => s.invite({ person: "Mei", level: "boss" as never, by: "Ben" })).toThrow();
    for (const bad of ["", "  ", "a\u200bb", "x".repeat(61), "__proto__", "constructor", "!!", 5, undefined]) expect(() => personName(bad)).toThrow();
    expect(personName("  Zoë  O'Neil-王 ")).toBe("Zoë O'Neil-王");
  });

  it("a file that can't be read lets nobody in, and isn't overwritten", () => {
    const d = dir(), { s } = at(d);
    const { token } = s.redeem(s.invite({ person: "Mei", level: "editor", by: "Ben" }).code, UA)!;
    writeFileSync(join(d, "access.json"), '{"schemaVersion":2}');
    expect(() => s.byToken(token)).toThrow(/can't be read/);
    expect(() => s.invite({ person: "Li", level: "editor", by: "Ben" })).toThrow(/can't be read/);
    expect(readFileSync(join(d, "access.json"), "utf8")).toBe('{"schemaVersion":2}');
    expect(existsSync(join(d, "access.json.lock"))).toBe(false);
  });

  it("a lock left by a killed program doesn't stay in the way", () => {
    const d = dir(), { s } = at(d), lock = join(d, "access.json.lock");
    writeFileSync(lock, "");
    utimesSync(lock, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
    expect(s.invite({ person: "Mei", level: "editor", by: "Ben" }).person).toBe("Mei");
  });

  it("the file is bounded: unused links and signed-in devices", () => {
    const { s } = at(dir());
    for (let n = 0; n < MAX_INVITES; n++) s.invite({ person: `P${n}`, level: "viewer", by: "Ben" });
    expect(() => s.invite({ person: "One more", level: "viewer", by: "Ben" })).toThrow(/cancel some first/);
    s.invite({ person: "P0", level: "viewer", by: "Ben" }); // a new link for the same person replaces theirs
    expect(s.list().invites).toHaveLength(MAX_INVITES);
    const d = dir(), big = at(d).s;
    const end = "2027-01-01T00:00:00.000Z";
    writeFileSync(join(d, "access.json"), JSON.stringify({ schemaVersion: 1, people: [{ name: "Mei", level: "editor" }], invites: [], devices: Array.from({ length: MAX_DEVICES }, (_, n) => ({ id: `d${n}`, hash: `h${n}`, person: "Mei", label: "x", at: end, expires: end, lastSeen: end })) }));
    expect(() => big.redeem(big.invite({ person: "Mei", level: "editor", by: "Ben" }).code, UA)).toThrow(/remove some first/);
  });

  it("the installed app's own link: one at a time, for two minutes, never on disk", () => {
    const d = dir(), { s, clock } = at(d);
    // Known before its window has signed in, or without one: what belongs to them isn't tidied away.
    expect(s.appPerson).toBeUndefined();
    s.setAppPerson("Ben");
    expect(s.appPerson).toBe("Ben");
    const first = s.appCode("Ben"), second = s.appCode("Ben");
    expect(s.redeem(first, UA)).toBeUndefined();
    const { token } = s.redeem(second, UA)!;
    expect(s.byToken(token)).toMatchObject({ person: "Ben", level: "owner" });
    const late = s.appCode("Ben");
    clock.t += 2 * 60_000 + 1;
    expect(s.redeem(late, UA)).toBeUndefined();
    expect(existsSync(join(d, "access.json"))).toBe(false);
  });

  it("says a device in words", () => {
    expect(deviceLabel("")).toBeTruthy();
    expect(deviceLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1")).toMatch(/Safari on iPhone|Safari on iOS/);
  });
});

describe("an older Qixi in between, which knows no ids (batch 49)", () => {
  /** What an older version leaves of the file: no ids, no marks. */
  const older = (d: string, change: (f: { people: { name: string; level: string }[]; devices: { person: string }[]; invites: { person: string }[] }) => void = () => undefined) => {
    const file = join(d, "access.json"), f = JSON.parse(readFileSync(file, "utf8"));
    f.people = f.people.map(({ name, level }: { name: string; level: string }) => ({ name, level }));
    delete f.begun;
    change(f);
    writeFileSync(file, `${JSON.stringify(f, null, 2)}\n`);
  };
  const enter = (s: AccessStore, person: string, level: "owner" | "editor") => s.redeem(s.invite({ person, level, by: "test" }).code, "Firefox on Linux");

  it("gives everybody whose device or link is still there their id back", () => {
    const d = dir(), s = new AccessStore(d);
    enter(s, "Ben", "owner");
    enter(s, "Mei", "editor");
    s.invite({ person: "Lee", level: "editor", by: "Ben" }); // not opened yet
    const had = s.people();
    older(d);
    expect(new AccessStore(d).people()).toEqual(had);
    // In the terminal, too, and again after a second time.
    older(d);
    new AccessStore(d).setLevel("Mei", "viewer");
    expect(new AccessStore(d).people().map((p) => [p.id, p.before])).toEqual(had.map((p) => [p.id, p.before]));
  });

  it("gives nobody else that id, nor what has none", () => {
    const d = dir(), s = new AccessStore(d);
    enter(s, "Ben", "owner");
    enter(s, "Mei", "editor");
    const first = s.personId("Mei");
    // Removed and invited again in the older version: the name is there, the device is another.
    older(d, (f) => {
      const mei = f.devices.find((x) => x.person === "Mei")!;
      f.devices = [...f.devices.filter((x) => x !== mei), { ...mei, id: "another", hash: "0".repeat(64) } as never];
    });
    const t = new AccessStore(d);
    expect(t.personId("Mei")).not.toBe(first);
    expect(t.named("Mei").before).toBeUndefined();
    expect(isOf({ by: "Mei" }, t.named("Mei"))).toBe(false);
    // The first one's device under another's name is no reason either.
    older(d, (f) => f.people.push({ name: "Zed", level: "editor" }));
    expect(t.named("Zed").before).toBeUndefined();
    // Emptied in the older version: the first there is again isn't who set it up.
    older(d, (f) => Object.assign(f, { people: [], devices: [], invites: [] }));
    const u = new AccessStore(d);
    u.invite({ person: "Mei", level: "owner", by: "Mei" });
    expect(u.named("Mei").before).toBeUndefined();
  });

  it("gives nobody an id from a damaged list of ids", () => {
    const d = dir(), s = new AccessStore(d);
    enter(s, "Ben", "owner");
    const had = s.personId("Ben");
    writeFileSync(join(d, "access-ids.json"), "{");
    older(d);
    const t = new AccessStore(d);
    expect(t.personId("Ben")).not.toBe(had);
    expect(t.named("Ben").before).toBeUndefined();
  });
});

