import type { AccessMe, OwnDevice } from "@zhinu/core";
import { expect, it } from "vitest";
import { comeBack, earlierOnes, signOutOthers, staysLinked, waysIn } from "./leaving.ts";

const me: AccessMe = { person: "Mei", level: "editor", signIn: true, via: "device", device: "d" } as AccessMe;
const google = { id: "a", person: "Mei", service: "google" as const, at: "2026-12-29T00:00:00Z" };
const d = (id: string, added?: OwnDevice["added"]): OwnDevice => ({ id, label: id, at: google.at, lastSeen: google.at, ...(added ? { added } : {}) });

it("who has no account that signs them in now is told how they come back", () => {
  expect(comeBack(me)).toBe("To come back you need a new link from the server admin");
  expect(comeBack({ ...me, level: "owner" })).toBe("To come back you need a new link, made on the server or by another admin");
  expect(comeBack({ ...me, accounts: [google], services: ["google"] })).toBeUndefined();
  // The server turned Google off.
  expect([waysIn({ ...me, accounts: [google], services: ["github"] }), comeBack({ ...me, accounts: [google] })]).toEqual([[], "To come back you need a new link from the server admin"]);
});

it("the accounts that were linked there are named, once each, and stay", () => {
  expect(staysLinked([d("a"), d("b")])).toBeUndefined();
  expect(staysLinked([d("a", ["google"]), d("b", ["google"])])).toBe("Google was linked there and stays linked. If it isn't your account, unlink it under Signing in.");
});

it("the newest of each kind of browser stands on the page, and any that is open; older ones of the kind are folded, idle ones aren't there", () => {
  const b = (id: string, label: string, day: number, more: Partial<OwnDevice> = {}): OwnDevice => ({ id, label, at: `2026-12-${day}T00:00:00Z`, lastSeen: google.at, ...more });
  const ids = (l: OwnDevice[]) => l.map((x) => x.id), chrome = "Chrome on Android";
  const { now, earlier } = earlierOnes([b("old", chrome, 28), b("laptop", "Firefox on Linux", 20), b("gone", chrome, 10, { idle: true }), b("new", chrome, 30), b("open", chrome, 25, { connected: true })]);
  expect([ids(now), ids(earlier)]).toEqual([["new", "open", "laptop"], ["old"]]);
});

it("a browser that ended with another one isn't an error; one that stays is", async () => {
  let there = ["a", "b", "c", "d"];
  const asked: string[] = [];
  const why = await signOutOthers(["a", "b", "c", "d"], async (id) => {
    asked.push(id);
    if (id === "c") throw new Error("doesn't know this one");
    there = there.filter((x) => x !== id && !(id === "a" && x === "b"));
    if (id === "d") throw new Error("That browser isn't signed in any more");
  }, async () => there.map((x) => d(x)));
  expect([asked, why, there]).toEqual([["a", "c", "d"], "doesn't know this one", ["c"]]);
});
