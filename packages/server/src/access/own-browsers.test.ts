/** Signing one's own browsers out, for somebody who isn't an admin (Qixi Q0300, Q0290). */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Actor } from "@zhinu/core";
import { expect, it } from "vitest";
import { Gate } from "./gate.ts";
import { accessHandlers } from "./handlers.ts";
import { METHOD_ACCESS } from "./methods.ts";
import { DEFAULT_LIMITS } from "./server-mode.ts";
import { AccessStore } from "./store.ts";

const server = { origin: "https://q.example.com", host: "q.example.com", limits: DEFAULT_LIMITS, rulesLater: true as const };
const set = () => {
  const clock = { t: Date.parse("2026-12-01T12:00:00Z") }, store = new AccessStore(mkdtempSync(join(tmpdir(), "qixi-own-browsers-")), () => clock.t);
  store.several = true;
  const gate = new Gate({ server, store });
  const as = (person: string) => {
    const access = accessHandlers({ gate: () => gate, standing: () => ({ person, level: "viewer" }), connected: () => new Set<string>() });
    const come = () => store.byToken(store.redeem(store.invite({ person, level: "viewer", by: "x" }).code, "Firefox Linux")!.token)!.device;
    const by = (device: string, kind: "human" | "agent" = "human") => ({ actor: { kind, id: person } as Actor, access: { via: "device" as const, device, address: "x" } as never });
    return { come, by, me: (d: string) => access["access.me"]({}, by(d)), out: (d: string, id: string, kind?: "agent") => access["access.signOutOwn"]({ id }, by(d, kind)) };
  };
  return { store, as };
};

it("a viewer sees their own browsers and signs another of them out", () => {
  const { store, as } = set(), mei = as("Mei"), ann = as("Ann"), first = mei.come(), other = mei.come(), anns = ann.come();
  store.answerNewDevice(first, other, true);
  const { id: key } = store.addProgram("Mei", "agent", first);
  expect(METHOD_ACCESS["access.signOutOwn"]).toBe("viewer");
  expect(mei.me(first).devices!.map((d) => [d.id, d.label, !!d.current, !!d.idle])).toEqual([[first, "Firefox on Linux", true, false], [other, "Firefox on Linux", false, false]]);
  // Not somebody else's, not a program, not the one that asks; each is answered like one that isn't there.
  for (const id of [anns, key, first, "nothing"]) expect(() => mei.out(first, id)).toThrow("That browser isn't signed in any more");
  expect(() => mei.out(first, other, "agent")).toThrow(/for a person to decide/);
  mei.out(first, other);
  expect(mei.me(first).devices!.map((d) => d.id)).toEqual([first]);
  expect(ann.me(anns).devices!.map((d) => d.id)).toEqual([anns]);
});

it("a new browser is told of no others and signs none out", () => {
  const { store, as } = set(), mei = as("Mei"), first = mei.come(), other = mei.come();
  expect(mei.me(other).devices).toBeUndefined();
  expect(() => mei.out(other, first)).toThrow(/This browser is new/);
  expect(store.byDevice(first)?.person).toBe("Mei");
});
