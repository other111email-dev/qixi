/** The knowledge bases in a page (Qixi Q0117, Q0118): with one nothing is asked and nothing is drawn; the words with several. */
import type { KbMine, KbsMine } from "@zhinu/core";
import { createElement } from "react";
import { prerender } from "react-dom/static";
import { beforeEach, expect, it, vi } from "vitest";

const shared: KbMine = { id: "shared", name: "Global", kind: "shared", level: "owner", keeps: true, count: 5, editors: 4 };
const own: KbMine = { id: "own1", name: "Ben's own", kind: "own", level: "owner", keeps: true, count: 1, editors: 1 };
const robot: KbMine = { id: "abc", name: "Garden robot", kind: "together", level: "editor", keeps: false, count: 2, editors: 2, others: ["Mei"], keeper: "Mei" };
const all: KbsMine = { person: "Ben", kbs: [shared, own, robot], deleted: [] };
const asked = vi.fn(async (..._a: unknown[]) => Response.json(all));
const at = async (pathname: string) => {
  vi.stubGlobal("location", { pathname });
  vi.stubGlobal("window", { addEventListener: () => undefined });
  vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: () => undefined });
  vi.stubGlobal("fetch", asked);
  vi.resetModules();
  return import("./kbs.ts");
};
beforeEach(() => asked.mockClear());

it("where there is one knowledge base, nothing is asked and the Files window is as it was", async () => {
  const { watchKbs } = await at("/niulang/");
  watchKbs(() => undefined);
  expect(asked).not.toHaveBeenCalled();
  const { KbRow } = await import("./KbRow.tsx");
  const { prelude } = await prerender(createElement(KbRow));
  expect(await new Response(prelude).text()).toBe("");
  const { sharedSections } = await import("../settings/sections.tsx");
  expect(sharedSections({ client: { hello: {} } } as never).map((s) => s.id)).toContain("account");
}, 30_000);

it("with several it is asked once, of the server and not of the knowledge base", async () => {
  const { watchKbs } = await at("/k/abc/");
  await new Promise<void>((ok) => (watchKbs(ok), watchKbs(() => undefined)));
  expect(asked.mock.calls).toEqual([["/api/kbs", {}]]);
  const { sharedSections } = await import("../settings/sections.tsx");
  // Somebody who isn't an owner has the section too.
  expect(sharedSections({ client: { hello: { access: { level: "viewer" } } } } as never).map((s) => s.id)).toContain("account");
  // The server's backups are the shared one's to show (Q0119).
  const owner = { client: { hello: { access: { level: "owner", signIn: true, backups: true } } } } as never;
  expect(sharedSections(owner).map((s) => s.id)).not.toContain("backups");
  vi.stubGlobal("location", { pathname: "/k/shared/" });
  expect(sharedSections(owner).map((s) => s.id)).toContain("backups");
}, 30_000);

it("says who is in each, and whose it is", async () => {
  const { aboutKb, whoIsIn } = await at("/k/abc/");
  expect([shared, own, robot].map(whoIsIn)).toEqual(["5 people", "only you", "you and Mei"]);
  expect([shared, own, robot].map(aboutKb)).toEqual(["5 people, you own it", "only you", "you and Mei, who owns it"]);
  expect(aboutKb({ ...robot, count: 3, others: ["Mei", "Tom"], level: "viewer" })).toBe("you, Mei and Tom, Mei owns it, you may look");
  expect(aboutKb({ ...robot, count: 4, others: ["Mei", "Tom", "Ann"], keeps: true })).toBe("4 people, you own it");
  expect(aboutKb({ ...shared, level: "editor", keeps: false })).toBe("5 people");
});

it("the same as sentences, on one's account page (Q0300)", async () => {
  const { whoSees } = await at("/k/abc/");
  expect([shared, { ...shared, everybody: true as const }, { ...shared, editors: 1 }, { ...shared, editors: 0 }, own, robot].map(whoSees)).toEqual(["5 people can see it. 4 people can edit", "Everyone on this Qixi can see it. 4 people can edit", "5 people can see it. 1 person can edit", "5 people can see it. Nobody can edit", "Only you", "You and Mei"]);
});

it("another one opens in the same app", async () => {
  const { kbPage } = await at("/");
  expect(["/k/shared/", "/k/shared/item/x", "/k/shared/niulang/item/x", "/k/shared/niulang"].map((p) => kbPage("abc", p))).toEqual(["/k/abc/", "/k/abc/", "/k/abc/niulang/", "/k/abc/niulang/"]);
});

it("a project's menu: a copy for who edits both, a move also for who owns this one, nothing elsewhere", async () => {
  const { projectMenu } = await at("/");
  // Out of one they only look at, when everybody may copy from it: into their own in one step. Not out of another one, and nothing goes out of a paused one but a copy.
  const looks = { ...shared, level: "viewer" as const, keeps: false, looks: true as const, copies: true as const };
  const labels = (kbs: KbMine[], here: string) => projectMenu({ person: "Ann", kbs, deleted: [] }, here, { group: "kb", path: "projects/arm" }).map((x) => x.label);
  expect(labels([looks], "shared")).toEqual(["Copy to my own"]);
  expect(labels([looks, own], "shared")).toEqual(["Copy to my own", "Copy to…"]);
  expect(labels([{ ...looks, copies: undefined as never }, own], "shared")).toEqual([]);
  expect(labels([own, { ...robot, keeps: true, paused: true, level: "viewer", copies: true }], robot.id)).toEqual(["Copy to my own", "Copy to…"]);
  const menu = (m: KbsMine | undefined, here: string, path = "projects/arm", group = "kb") => projectMenu(m, here, { group, path }).map((x) => `${x.label} ${x.note}`);
  expect(menu(all, "own1")).toEqual(["Move to… It leaves Ben's own", "Copy to… Then there are two"]);
  expect(menu(all, "abc")).toEqual(["Copy to… Then there are two"]);
  for (const [m, here, path, group] of [[undefined, "abc"], [{ ...all, kbs: [shared] }, "shared"], [{ ...all, kbs: [{ ...shared, level: "viewer" }, own] }, "shared"], [{ ...all, kbs: [own, { ...shared, level: "viewer" }] }, "own1"], [all, "abc", "projects"], [all, "abc", "projects/arm/cell"], [all, "abc", "libraries/x"], [all, "abc", "projects/arm", "folder:1"]] as [KbsMine | undefined, string, string?, string?][]) expect(menu(m, here, path, group), `${here} ${path}`).toEqual([]);
});

it("a browser that is new says of the others, without buttons, and how to go on; another one has them", async () => {
  const devices = [{ id: "d1", label: "Firefox on Linux", at: "2026-12-27T10:00:00Z" }];
  for (const newHere of [true, undefined]) {
    await at("/k/abc/");
    vi.doMock("./kbs.ts", () => ({ useKbs: () => ({ ...all, newDevices: devices, ...(newHere ? { newHere } : {}) }), askKbs: async () => all }));
    const { NewDevices } = await import("./NewDevices.tsx");
    const text = await new Response((await prerender(createElement(NewDevices))).prelude).text();
    expect(text).toContain("Firefox on Linux");
    expect([text.includes(">Yes, mine<"), text.includes("This browser is new too")]).toEqual([!newHere, !!newHere]);
  }
  // By the person's own account: said, not asked. What a no ends is named.
  await at("/k/abc/");
  vi.doMock("./kbs.ts", () => ({ useKbs: () => ({ ...all, newDevices: [{ ...devices[0]!, may: true, by: "google" }, { ...devices[0]!, id: "d2", label: "Old one", by: "google", idle: true }] }), askKbs: async () => all }));
  const { NewDevices, whatEnds } = await import("./NewDevices.tsx"), told = await new Response((await prerender(createElement(NewDevices))).prelude).text();
  expect([told.includes("New sign-in"), told.includes("Is this you?"), told.includes("Old one")]).toEqual([true, false, false]);
  expect(whatEnds({ label: "Chrome on Android", ends: { key: "a d", links: 1, accounts: [{ service: "google", name: "a@b.c" }], browsers: ["Firefox on Linux"], programs: 1 } })).toMatch(/signs out Chrome on Android\. It signs out Firefox on Linux too\. It unlinks Google \(a@b\.c\).*program's key ends\. An unused link made there ends/);
  expect(whatEnds({ label: "Chrome on Android" })).not.toMatch(/unlinks|too|key/);
  // Where to say yes, by name where one can answer; or one's own account here.
  const { whereToSayYes, NewHere } = await import("./NewHere.tsx");
  expect(whereToSayYes({ ...all, newDevices: [{ ...devices[0]!, may: true }, { id: "d2", label: "Safari on macOS", at: devices[0]!.at, idle: true }] })).toMatch(/^Open Qixi in Firefox on Linux \(signed in [^)]+\), then Your account there, and/);
  expect(whereToSayYes(undefined)).toMatch(/an earlier browser of yours/);
  const text = await new Response((await prerender(createElement(NewHere, { kbs: { ...all, newHere: true, provenAt: ["google"] } }))).prelude).text();
  expect([text.includes("Google"), text.includes("ask the server admin")]).toEqual([true, false]);
  vi.doUnmock("./kbs.ts");
});

it("who may come in is asked of the server's front, never of the knowledge base the page is in; elsewhere of the session (Q0144)", async () => {
  const { askedOfFront } = await import("@zhinu/core");
  await at("/k/shared/");
  expect(["access.invite", "ai.program.add", "backups.download", "access.me", "cells.list"].map(askedOfFront)).toEqual([true, true, true, false, false]);
  await at("/niulang/");
  expect(askedOfFront("access.invite")).toBe(false);
});
