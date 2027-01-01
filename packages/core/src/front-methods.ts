/**
 * On a server with several knowledge bases, who may come in is asked of the server's front and never of a knowledge base's process: the answers have
 * links and keys in them that open everything a person is in (Qixi Q0144). `/api/access`, outside any knowledge base, with the page's cookie.
 * The session's `call` leads there by itself, so a page asks as it does everywhere else.
 */
import type { AccessMethods } from "./access-protocol.ts";
import type { AiProgramMethods } from "./ai-protocol.ts";
import type { BackupMethods } from "./backup-protocol.ts";
import { kbOfPath } from "./kb-address.ts";
import type { SafetyMethods } from "./safety-protocol.ts";

type FrontMethods = AccessMethods & AiProgramMethods & BackupMethods & SafetyMethods;
type FrontMethod = keyof FrontMethods & string;
const FRONT: Record<FrontMethod, true> = {
  "access.me": true, "access.signOut": true, "access.list": true, "access.invite": true, "access.cancelInvite": true, "access.removeDevice": true, "access.signOutOwn": true, "access.accountMine": true, "access.unlink": true,
  "access.setLevel": true, "access.signOutPerson": true, "access.removePerson": true, "access.asking": true, "access.bringing": true, "access.stopAnyone": true,
  "access.letIn": true, "access.linkAsked": true, "access.refuse": true, "access.phone": true, "ai.programs": true, "ai.program.add": true, "ai.program.code": true, "ai.program.antigravity": true, "ai.program.end": true,
  "backups.list": true, "backups.make": true, "backups.download": true, // they hold the sign-in files
  // What a person said once, on the whole server, and reports to its admins (Q0420): no knowledge base's process may say it for them.
  "safety.mine": true, "safety.rules": true, "safety.ai.ok": true, "safety.ai.withdraw": true, "safety.block": true, "safety.unblock": true,
  "report.preview": true, "report.send": true, "report.list": true, "report.file": true, "report.done": true, "report.remove": true,
};
export const isFrontMethod = (m: string): m is FrontMethod => Object.hasOwn(FRONT, m);

const here = () => kbOfPath((globalThis as { location?: { pathname?: string } }).location?.pathname ?? "")?.id;

/** Whether a page has to ask the front for this. What somebody may do in this knowledge base (`access.me`) its process says too, and only it. */
export const askedOfFront = (method: string): boolean => method !== "access.me" && isFrontMethod(method) && here() !== undefined;

type Ask = (url: string, o: object) => Promise<{ json(): Promise<unknown> }>;
export async function askFront<M extends FrontMethod>(method: M, params: FrontMethods[M]["params"]): Promise<FrontMethods[M]["result"]> {
  let said: { result?: unknown; error?: string };
  try {
    said = (await (await (globalThis as unknown as { fetch: Ask }).fetch("/api/access", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ method, params, kb: here() }) })).json()) as typeof said;
  } catch {
    throw new Error("Qixi didn't answer. Try again");
  }
  if (!("result" in said)) throw new Error(said.error ?? "Qixi didn't answer. Try again");
  return said.result as never;
}
/** Where there is one: on a server with several, one's own accounts and the services are the front's; elsewhere the session has them. */
export const ownAccess = (client: { call(m: "access.me", p: Record<string, never>): Promise<AccessMethods["access.me"]["result"]> }): Promise<AccessMethods["access.me"]["result"]> =>
  here() !== undefined ? askFront("access.me", {}) : client.call("access.me", {});
