/** What the page does about reporting, blocking and asking first (Qixi Q0420). Small: the chat has it on the first screen; the forms load when used. */
import type { AiAsk, Asked, SafetyMethods, SessionClient } from "@zhinu/core";

export interface SafetyClient {
  call<M extends keyof SafetyMethods>(method: M, params: SafetyMethods[M]["params"]): Promise<SafetyMethods[M]["result"]>;
  /** People sign in here: only then is there somebody to report to, or to block. */
  readonly signIn: boolean;
  /** There is no /privacy to link to yet. */
  readonly rulesLater?: boolean;
}
export const safetyOf = (client: Pick<SessionClient, "call" | "hello">): SafetyClient => ({
  call: (m, p) => client.call(m, p as never) as never,
  get signIn() {
    return !!client.hello.access?.signIn;
  },
  get rulesLater() {
    return !!client.hello.access?.rulesLater;
  },
});

/** The person's OK to what was asked. */
export const sayOk = (s: Pick<SafetyClient, "call">, a: Asked): Promise<unknown> => ("ai" in a ? s.call("safety.ai.ok", a.ai) : s.call("safety.rules", { version: a.rules }));

/** One's own agent in a room, or somebody else's; else a service. */
export const isAgent = (a: Pick<AiAsk, "id">): boolean => a.id.startsWith("agent:");
const changed = "qixi-safety";
/** Something of it changed on this page: what lists it looks again. */
export const safetyChanged = (): void => void window.dispatchEvent(new Event(changed));
export function onSafety(f: () => void): () => void {
  window.addEventListener(changed, f);
  return () => window.removeEventListener(changed, f);
}
