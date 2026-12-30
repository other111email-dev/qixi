import type { AccessMe, OwnDevice } from "@zhinu/core";
import { expect, it } from "vitest";
import { comeBack, endsToo, signOutOthers, waysIn } from "./leaving.ts";

const me: AccessMe = { person: "Mei", level: "editor", signIn: true, via: "device", device: "d" } as AccessMe;
const google = { id: "a", person: "Mei", service: "google" as const, at: "2026-12-29T00:00:00Z" };
const d = (id: string, ends?: OwnDevice["ends"]): OwnDevice => ({ id, label: id, at: google.at, lastSeen: google.at, ...(ends ? { ends } : {}) });

it("who has no account that signs them in now is told how they come back", () => {
  expect(comeBack(me)).toBe("To come back you need a new link from the server admin");
  expect(comeBack({ ...me, level: "owner" })).toBe("To come back you need a new link, made on the server or by another admin");
  expect(comeBack({ ...me, accounts: [google], services: ["google"] })).toBeUndefined();
  // The server turned Google off.
  expect([waysIn({ ...me, accounts: [google], services: ["github"] }), comeBack({ ...me, accounts: [google] })]).toEqual([[], "To come back you need a new link from the server admin"]);
});

it("the accounts that end are named, once each", () => {
  expect(endsToo([d("a"), d("b")])).toBeUndefined();
  expect(endsToo([d("a", ["google"]), d("b", ["google"])])).toMatch(/^Google was linked .* ends Google too: you can't sign in with it then/);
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
