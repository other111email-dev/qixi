/** "Is there a newer Qixi?" (batch 43 a3), against a made-up GitHub: no network. */
import { describe, expect, it } from "vitest";
import { ANSWER_MAX, askNewerRelease, compareVersions, type FetchLike, parseVersion } from "./newer-release.ts";

declare const TextEncoder: new () => { encode(text: string): Uint8Array };
/** An answer's body that comes in pieces, as from a network. */
const bodyOf = (...parts: Uint8Array[]) => ({ getReader: () => ({ read: async () => (parts.length ? { done: false, value: parts.shift()! } : { done: true }), cancel: async () => undefined }) });
const REPO = "https://github.com/someone/qixi";
const release = (tag: string, more: object = {}) => ({ tag_name: tag, draft: false, prerelease: /-/.test(tag), published_at: "2027-01-05T10:00:00Z", ...more });
const asked: { url: string; headers: Record<string, string> }[] = [];
const github = (status: number, body: unknown, headers: Record<string, string> = {}): FetchLike => async (url, init) => {
  asked.push({ url, headers: init.headers });
  return { status, headers: { get: (n) => headers[n] ?? null }, body: bodyOf(...[...(typeof body === "string" ? body : JSON.stringify(body))].map((c) => new TextEncoder().encode(c))) };
};
const ask = (current: string | null, fetch: FetchLike, now = 0) => askNewerRelease({ current, repo: REPO, fetch, now: () => now });

describe("versions", () => {
  it("orders as Semantic Versioning §11 does", () => {
    const order = ["0.1.0-alpha.1", "0.2.0-alpha", "0.2.0-alpha.1", "0.2.0-alpha.beta", "0.2.0-beta", "0.2.0-beta.2", "0.2.0-beta.11", "0.2.0-rc.1", "0.2.0", "0.10.0", "1.0.0"].map((v) => parseVersion(v)!);
    for (let i = 1; i < order.length; i++) {
      expect(compareVersions(order[i - 1]!, order[i]!)).toBeLessThan(0);
      expect(compareVersions(order[i]!, order[i - 1]!)).toBeGreaterThan(0);
    }
    expect(compareVersions(parseVersion("v0.2.0+x")!, parseVersion("0.2.0")!)).toBe(0);
    for (const bad of ["", "latest", "1.2", "library-3", "1.2.3 4"]) expect(parseVersion(bad)).toBeUndefined();
  });
});

describe("asking GitHub", () => {
  it("finds a newer release, a beta included, and names its page", async () => {
    const r = await ask("0.2.0-beta.1", github(200, [release("v0.2.0-beta.1"), release("v0.3.0-beta.1"), release("v9.0.0", { draft: true }), release("library-3"), null]));
    expect(r).toMatchObject({ state: "newer", newest: "0.3.0-beta.1", current: "0.2.0-beta.1", page: `${REPO}/releases/tag/v0.3.0-beta.1` });
    expect(r.message).toContain("There is a newer Qixi: 0.3.0-beta.1 (2027-01-05). This one is 0.2.0-beta.1.");
    // What was asked: the public list, with nothing of the person's in it.
    expect(asked.at(-1)).toEqual({ url: "https://api.github.com/repos/someone/qixi/releases?per_page=100", headers: { accept: "application/vnd.github+json", "accept-language": "en", "user-agent": "Qixi", "x-github-api-version": "2022-11-28" } });
  });

  it("doesn't offer a beta to someone on a finished version", async () => {
    expect(await ask("1.0.0", github(200, [release("v1.1.0-beta.1"), release("v1.0.0")]))).toMatchObject({ state: "current", newest: "1.0.0" });
  });

  it("says when this is the newest, newer than the newest, or has no version", async () => {
    const list = github(200, [release("v0.2.0-beta.1")]);
    expect((await ask("0.2.0-beta.1", list)).message).toBe("This is the newest Qixi, 0.2.0-beta.1 (2027-01-05).");
    expect((await ask("0.2.0", list)).state).toBe("none"); // only a beta is out, and this is finished
    expect((await ask("0.3.0-beta.1", list)).state).toBe("ahead");
    const src = await ask(null, list);
    expect(src).toMatchObject({ state: "unversioned", newest: "0.2.0-beta.1", current: null });
    expect(src.message).toContain("runs from source");
  });

  it("offline, the hourly limit, and other answers are said plainly and still offer the release page", async () => {
    const off = await ask("0.2.0", async () => { throw new TypeError("fetch failed"); });
    expect(off).toMatchObject({ state: "offline", page: `${REPO}/releases` });
    expect(off.message).toBe("Couldn't reach GitHub. Check the internet connection and try again. Qixi itself works without one.");
    const limit = await ask("0.2.0", github(403, {}, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1000" }), 100_000);
    expect(limit.state).toBe("limit");
    expect(limit.message).toContain("Try again in 15 minutes");
    expect((await ask("0.2.0", github(429, {}, { "retry-after": "30" }))).message).toContain("Try again in a minute");
    expect((await ask("0.2.0", github(429, {}))).message).toContain("Try again later");
    expect(await ask("0.2.0", github(403, {}))).toMatchObject({ state: "error" });
    expect((await ask("0.2.0", github(404, {}))).message).toContain("answered 404");
    expect((await ask("0.2.0", github(200, "not JSON"))).state).toBe("error");
    expect((await ask("0.2.0", github(200, { message: "?" }))).state).toBe("error");
    expect((await ask("0.2.0", github(200, []))).state).toBe("none");
  });

  it("an answer that never ends is given up at its bound; one that breaks off is an error too", async () => {
    const piece = new Uint8Array(1024 * 1024).fill(32);
    let read = 0, stopped = false;
    const endless: FetchLike = async () => ({ status: 200, headers: { get: () => null }, body: { getReader: () => ({ read: async () => (read++, { done: false, value: piece }), cancel: async () => { stopped = true; } }) } });
    expect((await ask("0.2.0", endless)).state).toBe("error");
    expect(read * piece.length).toBeLessThanOrEqual(ANSWER_MAX + piece.length);
    expect(stopped).toBe(true);
    const broken: FetchLike = async () => ({ status: 200, headers: { get: () => null }, body: { getReader: () => ({ read: async () => { throw new Error("reset"); }, cancel: async () => undefined }) } });
    expect((await ask("0.2.0", broken)).state).toBe("error");
    expect((await ask("0.2.0", async () => ({ status: 200, headers: { get: () => null }, body: null }))).state).toBe("error");
  });

  it("believes no strange tag, link or waiting time in the answer", async () => {
    const r = await ask("0.2.0-beta.1", github(200, [release(`v9.0.0-${"a".repeat(300)}`), release("v9.0.0-<b>x</b>"), release("v0.3.0", { html_url: "https://evil.example/", url: "https://evil.example/" })]));
    expect(r).toMatchObject({ newest: "0.3.0", page: `${REPO}/releases/tag/v0.3.0` });
    expect((await ask("0.2.0", github(429, {}, { "retry-after": "1e300" }))).message).toContain("Try again later");
  });

  it("asks only github.com repositories, and links no other site", async () => {
    const n = asked.length;
    expect((await askNewerRelease({ current: "1.0.0", repo: "https://example.org/a/b", fetch: github(200, []) }))).toMatchObject({ state: "error", page: "" });
    expect(asked.length).toBe(n);
  });
});
