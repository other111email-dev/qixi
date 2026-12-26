import { afterEach, describe, expect, it, vi } from "vitest";
import { answerPageVisit, isPageVisit } from "../page-visits.ts";

const visit = (path: string, mode = "navigate") => isPageVisit({ request: { mode } as Request, url: new URL(path, "https://qixi.test"), sameOrigin: true });
const request = { mode: "navigate" } as Request;
const kept = new Response("kept");

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
const world = (fetch: () => Promise<Response>, cached: Response | undefined = kept) => {
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("caches", { match: () => Promise.resolve(cached) });
};

describe("a visit to a page, as the service worker answers it (batch 49)", () => {
  it("is Zhinü's own page, never the API, Niulang, a file or signing in", () => {
    expect(["/", "/?design=my%2Fa", "/share"].map((p) => visit(p))).toEqual([true, true, true]);
    expect(["/api/designs", "/rpc", "/niulang", "/niulang/?item=x", "/kb-file/a.step", "/sign-in", "/sign-in?next=/"].map((p) => visit(p))).toEqual([false, false, false, false, false, false, false]);
    expect(visit("/assets/a.js", "cors")).toBe(false);
  });
  it("is the server's answer whenever there is one, a refusal too", async () => {
    for (const status of [200, 401, 404, 500]) {
      world(() => Promise.resolve(new Response("new", { status })));
      expect(await (await answerPageVisit({ request })).text()).toBe("new");
    }
  });
  it("is the kept page with no server, or a proxy that can't reach it", async () => {
    world(() => Promise.reject(new TypeError("Failed to fetch")));
    expect(await answerPageVisit({ request })).toBe(kept);
    world(() => Promise.resolve(new Response("Bad gateway", { status: 502 })));
    expect(await answerPageVisit({ request })).toBe(kept);
  });
  it("is Qixi's own word that it is starting", async () => {
    world(() => Promise.resolve(new Response("starting", { status: 503, headers: { "x-qixi-server": "1" } })));
    expect(await (await answerPageVisit({ request })).text()).toBe("starting");
  });
  it("doesn't wait for ever", async () => {
    vi.useFakeTimers();
    world(() => new Promise(() => undefined));
    const a = answerPageVisit({ request });
    await vi.advanceTimersByTimeAsync(5000);
    expect(await a).toBe(kept);
  });
});
