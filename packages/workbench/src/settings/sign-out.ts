/** Signs this browser out (Qixi Q0058): what waited in the chat, a shared file and notifications go with it, then the sign-in page. Not signed out: `say` why, and nothing is forgotten. */
import { forgetChats } from "../chat/chat-kept.ts";
import { forgetNotices } from "../notices/notices.ts";
import { MAYBE_DONE, NO_CONNECTION, plainError } from "../plain-error.ts";
import { askServer } from "../reconnect.ts";
import type { SettingsClient } from "./sections.tsx";

const after = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function signOut(client: Pick<SettingsClient, "call">, say: (text: string) => void): Promise<void> {
  try {
    const r = await client.call("access.signOut", {});
    // More would end than one expects, in a browser that is new (Q0290).
    if (r?.ask && !window.confirm(r.ask)) return;
    if (r?.ask) await client.call("access.signOut", { anyway: true });
  } catch (e) {
    // The connection closes with the device, so the answer may just not have come any more: the server knows.
    const is = await askServer(5000), why = plainError(e);
    if (is === "away" && why === MAYBE_DONE) return say("No connection, so you may still be signed in here. Try again in a moment.");
    if (is !== "signed-out") return say(`You're still signed in here: ${why === NO_CONNECTION || why === MAYBE_DONE ? "no connection." : why}`);
  }
  // A browser's database that doesn't answer keeps nobody signed in.
  await Promise.race([Promise.all([forgetChats(), forgetNotices(), after(200)]), after(1000)]);
  location.assign("/sign-in");
}
