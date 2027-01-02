/** Signing a device out (Qixi Q0058): what waited in the chat goes from the browser, but only once the device is signed out. */
import { afterEach, expect, it, vi } from "vitest";

// Each test loads the modules anew; on a slow machine, the first time, that alone takes over the usual 5 s, and the late one then runs into the next.
vi.setConfig({ testTimeout: 30_000 });

afterEach(() => (vi.useRealTimers(), vi.unstubAllGlobals(), vi.doUnmock("../chat/chat-kept.ts")));
const failed = (notSent: boolean) => async () => { throw Object.assign(new Error("Connection closed"), { notSent }); };

/** What happened, and what was said. `whoami`: the server's answer afterwards; undefined: none. */
async function out(call: (m: string) => Promise<unknown>, whoami?: { status: number; body: unknown }, hangs = false) {
  vi.useFakeTimers();
  vi.resetModules();
  const did: string[] = [], said: string[] = [];
  vi.doMock("../chat/chat-kept.ts", () => ({ forgetChats: () => (did.push("forget"), hangs ? new Promise(() => undefined) : Promise.resolve()) }));
  vi.stubGlobal("location", { pathname: "/", assign: (to: string) => did.push(to) });
  vi.stubGlobal("fetch", async () => {
    if (!whoami) throw new TypeError("fetch failed");
    return new Response(JSON.stringify(whoami.body), { status: whoami.status, headers: { "content-type": "application/json" } });
  });
  const { signOut } = await import("./sign-out.ts");
  void signOut({ call } as never, (t) => void said.push(t));
  await vi.advanceTimersByTimeAsync(2000);
  return { did, said };
}

it("forgets the chat, then goes to the sign-in page, also when the browser's database hangs", async () => {
  const gone = { did: ["forget", "/sign-in"], said: [] };
  expect(await out(async () => null)).toEqual(gone);
  expect(await out(async () => null, undefined, true)).toEqual(gone);
});
it("no answer, but the server doesn't know this device any more: signed out", async () => {
  expect(await out(failed(false), { status: 403, body: { signIn: true } })).toEqual({ did: ["forget", "/sign-in"], said: [] });
});
it("not signed out: said, and nothing is forgotten", async () => {
  expect(await out(failed(true))).toEqual({ did: [], said: ["You're still signed in here: no connection."] });
  // It was sent, and nobody can be asked now.
  expect(await out(failed(false))).toEqual({ did: [], said: ["No connection, so you may still be signed in here. Try again in a moment."] });
  expect(await out(async () => { throw new Error("This is Qixi's own window"); }, { status: 200, body: { name: "Mei" } })).toEqual({ did: [], said: ["You're still signed in here: This is Qixi's own window"] });
});
