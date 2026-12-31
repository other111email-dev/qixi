/** What a page finds of a shared file (Q0260), over a made-up browser cache. */
import { SHARE_KEPT_MS } from "@zhinu/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { lookShared } from "./shared-in.ts";

let kept: Map<string, Response>;
beforeEach(() => {
  kept = new Map();
  const cache = { match: async (k: string) => kept.get(k)?.clone(), keys: async () => [...kept.keys()].map((url) => ({ url })), delete: async (k: { url: string }) => kept.delete(k.url) };
  vi.stubGlobal("caches", { has: async () => true, open: async () => cache });
});
afterEach(() => vi.unstubAllGlobals());
const share = (more: object) => {
  kept.set("/share/who", Response.json({ person: "p" }));
  kept.set("/share/file/0", new Response("x", { headers: { "content-type": "image/png" } }));
  kept.set("/share/kept", Response.json({ at: 1000, names: ["a.png"], ...more }));
};

it("shared before anybody signed in: found, and said so; shared by the person: only found", async () => {
  share({});
  expect(await lookShared(undefined, "p", 2000)).toMatchObject({ from: "web", before: true });
  share({ for: "p" });
  expect(await lookShared(undefined, "p", 2000)).not.toHaveProperty("before");
});
it("somebody else's, or too old: gone, the note of who was here stays", async () => {
  for (const [more, now] of [[{ for: "q" }, 2000], [{ for: "p" }, 1000 + SHARE_KEPT_MS]] as const) {
    share(more);
    expect(await lookShared(undefined, "p", now)).toBeUndefined();
    expect([...kept.keys()]).toEqual(["/share/who"]);
  }
});
