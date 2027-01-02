/** What a browser that nobody has said is the person's may do through the session's calls, and what those note for a later no (Qixi Q0117). */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, PREFS_SCHEMA_VERSION } from "@zhinu/core";
import { expect, it } from "vitest";
import { programHandlers } from "../ai/programs.ts";
import { Session } from "../session.ts";
import { Gate } from "./gate.ts";
import { accessHandlers } from "./handlers.ts";
import { DEFAULT_LIMITS } from "./server-mode.ts";
import { AccessStore } from "./store.ts";

const server = { origin: "https://q.example.com", host: "q.example.com", limits: DEFAULT_LIMITS, rulesLater: true as const };
const set = (level: "owner" | "editor" = "editor") => {
  const dir = mkdtempSync(join(tmpdir(), "qixi-new-")), store = new AccessStore(dir);
  store.several = true;
  const gate = new Gate({ server, store }), host = { gate: () => gate, standing: () => ({ person: "Mei", level }), connected: () => new Set<string>() };
  const come = () => store.byToken(store.redeem(store.invite({ person: "Mei", level, by: "x" }).code, "x")!.token)!.device;
  const by = (device: string) => ({ actor: { kind: "human", id: "Mei" } as Actor, access: { via: "device" as const, device, address: "x" } as never });
  return { dir, store, gate, access: accessHandlers(host), programs: programHandlers(host), come, by };
};

it("a no ends the key and the phone link that were made in the page there", () => {
  const { store, access, programs, come, by } = set("owner"), first = come(), other = come();
  const { key } = programs["ai.program.add"]({ name: "x" }, by(other)), phone = access["access.phone"]({}, by(other)), code = (phone as { url: string }).url.split("#")[1]!;
  expect([store.byToken(key)?.person, store.look(code)?.person]).toEqual(["Mei", "Mei"]);
  store.answerNewDevice(first, other, false);
  expect([store.byToken(key), store.look(code)]).toEqual([undefined, undefined]);
});

it("a new browser doesn't end the person's accounts, which would sign the others out", () => {
  const { store, access, come, by } = set(), first = come(), other = come();
  store.linkAccount(first, { service: "github", sub: "1" });
  const { id } = store.accounts()[0]!;
  expect(() => access["access.unlink"]({ id }, by(other))).toThrow(/This browser is new/);
  store.answerNewDevice(first, other, true);
  access["access.unlink"]({ id }, by(other));
  expect(store.accounts()).toEqual([]);
});

it("the work of a person that goes on is said with their id", () => {
  const { dir, store, gate, come } = set();
  come();
  const s = new Session({}, { workspace: mkdtempSync(join(tmpdir(), "qixi-new-kb-")), configDir: mkdtempSync(join(tmpdir(), "qixi-new-cfg-")), gate });
  const running = (...by: (string | undefined)[]) => ((s as unknown as { jobs: { running(): unknown[] } }).jobs = Object.assign(Object.create((s as unknown as { jobs: object }).jobs), { running: () => by.map((b) => ({ by: b })) }));
  running("Mei");
  expect(s.working()).toMatchObject({ work: true, whose: [store.personId("Mei")] });
  expect(s.working().unsaid).toBeUndefined();
  running("Mei", "a-model");
  expect(s.working()).toMatchObject({ whose: [store.personId("Mei")], unsaid: true });
  // The list can't be read: work goes on, and asking doesn't end the process.
  writeFileSync(join(dir, "access.json"), "{");
  expect(s.working()).toMatchObject({ work: true, whose: [], unsaid: true });
  s.close();
});

it("somebody new of the same name doesn't get the cells of one who was removed while the knowledge base slept", () => {
  const { store, gate, come } = set(), configDir = mkdtempSync(join(tmpdir(), "qixi-new-cfg-")), workspace = mkdtempSync(join(tmpdir(), "qixi-new-kb-"));
  const prefs = () => (JSON.parse(readFileSync(join(configDir, "prefs.json"), "utf8")) as Record<string, unknown>)["Mei"];
  const list = { schemaVersion: PREFS_SCHEMA_VERSION, theme: "dark", workspace: { cells: ["secret-cell"] } };
  // Asleep after that: a closed session of the test's would still hear what the gate says.
  const opened = () => (new Session({}, { workspace, configDir, gate }).close(), void (gate.onChange = () => undefined));
  come();
  opened();
  writeFileSync(join(configDir, "prefs.json"), JSON.stringify({ Mei: list }));
  opened();
  expect(prefs()).toEqual(list);
  store.removePerson("Mei");
  come();
  opened();
  expect(prefs()).toEqual({ schemaVersion: PREFS_SCHEMA_VERSION, theme: "dark" });
  // Once: what the new one opens stays.
  writeFileSync(join(configDir, "prefs.json"), JSON.stringify({ Mei: list }));
  opened();
  expect(prefs()).toEqual(list);
});
