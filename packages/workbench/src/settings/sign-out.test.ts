/** Signing a device out (Qixi Q0058): what waited in the chat goes from the browser before the sign-in page comes. */
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => (vi.useRealTimers(), vi.unstubAllGlobals(), vi.doUnmock("../chat/chat-kept.ts")));

it("forgets the chat, then goes to the sign-in page, also when the connection ends before the answer or the browser's database hangs", async () => {
  vi.useFakeTimers();
  vi.resetModules();
  const did: string[] = [];
  let hangs = false;
  vi.doMock("../chat/chat-kept.ts", () => ({ forgetChats: () => (did.push("forget"), hangs ? new Promise(() => undefined) : Promise.resolve()) }));
  vi.stubGlobal("location", { assign: (to: string) => did.push(to) });
  const { signOut } = await import("./sign-out.ts");
  void signOut({ call: async (m: string) => (did.push(m), null) } as never);
  await vi.advanceTimersByTimeAsync(300);
  expect(did.splice(0)).toEqual(["access.signOut", "forget", "/sign-in"]);
  hangs = true;
  void signOut({ call: async () => { throw new Error("Connection closed"); } } as never);
  await vi.advanceTimersByTimeAsync(2000);
  expect(did).toEqual(["forget", "/sign-in"]);
});
