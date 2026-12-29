/** Signs this browser out (Qixi Q0058): what waited in the chat goes with it, then the sign-in page. */
import { forgetChats } from "../chat/chat-kept.ts";
import type { SettingsClient } from "./sections.tsx";

const after = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function signOut(client: Pick<SettingsClient, "call">): Promise<void> {
  // The connection closes with the device, so an error here is the answer that couldn't come any more.
  await client.call("access.signOut", {}).catch(() => undefined);
  // A browser's database that doesn't answer keeps nobody signed in.
  await Promise.race([Promise.all([forgetChats(), after(200)]), after(1000)]);
  location.assign("/sign-in");
}
