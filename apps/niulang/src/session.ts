/**
 * The app's only way to the knowledge base (Niulang D0008, D0018; Zhinü hard rule 3): Zhinü's session at
 * `/rpc` with the Niulang add-on (`niulang.*`, Niulang D0017), and STEP files by `GET /kb-file/<path>`.
 * Who is asking is said once, in `hello`, as the person at this computer (`/api/whoami`, as Zhinü does):
 * every change the session records is theirs (Zhinü D0016), so the app has no "You" field.
 */
import type { Method, Methods as NiulangMethods, NiulangSessionMethods } from "@niulang/core";
import type { NiulangCall } from "@niulang/kb/tools";
import { type Actor, connectSession, type Methods, type SessionClient } from "@zhinu/core";

export type NiulangClient = SessionClient<Methods & NiulangSessionMethods>;

export async function connect(): Promise<{ client: NiulangClient; me: Actor }> {
  const who = await fetch("/api/whoami").then((r) => (r.ok ? (r.json() as Promise<{ name?: string }>) : undefined)).catch(() => undefined);
  const me: Actor = { kind: "human", id: who?.name || "Guest" };
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const client = await connectSession<Methods & NiulangSessionMethods>(`${proto}://${location.host}/rpc`, me, WebSocket, 30_000, { app: "niulang" });
  return { client, me };
}

/** A Niulang command (D0008 name) through the session as `niulang.<name>`; the session fills in `by`. */
export function niulangCall(client: Pick<NiulangClient, "call">): NiulangCall {
  return (<M extends Method>(method: M, params: Omit<NiulangMethods[M]["params"], "by">) =>
    client.call(`niulang.${method}` as `niulang.${M}`, params as never) as Promise<NiulangMethods[M]["result"]>) as NiulangCall;
}

export async function fetchKbFile(path: string): Promise<Uint8Array> {
  const res = await fetch(`/kb-file/${path.split("/").map(encodeURIComponent).join("/")}`);
  if (!res.ok) throw new Error(`Couldn't load ${path} (${res.status}).`);
  return new Uint8Array(await res.arrayBuffer());
}
