/**
 * The app's only way to the knowledge base (Niulang D0008, D0018; Zhinü hard rule 3): Zhinü's session at
 * `/rpc` with the Niulang add-on (`niulang.*`, Niulang D0017), and STEP files by `GET /kb-file/<path>`.
 * Who is asking is said once, in `hello`, as the person at this computer (`/api/whoami`, as Zhinü does):
 * every change the session records is theirs (Zhinü D0016), so the app has no "You" field.
 */
import type { Method, Methods as NiulangMethods, NiulangSessionMethods } from "@niulang/core";
import type { NiulangCall } from "@niulang/kb/tools";
import { whoami } from "@qixi/workbench";
import { type Actor, connectSession, type Methods, type SessionClient } from "@zhinu/core";
import { type CallsWrapper, wrapCalls } from "./calls.ts";

export type NiulangClient = SessionClient<Methods & NiulangSessionMethods>;

export async function connect(): Promise<{ client: NiulangClient; me: Actor }> {
  const who = await whoami();
  const me: Actor = { kind: "human", id: who?.name || "Guest" };
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const raw = await connectSession<Methods & NiulangSessionMethods>(`${proto}://${location.host}/rpc`, me, WebSocket, 30_000, { app: "niulang" }).catch((e: Error) => {
    // `served`: Qixi answered a moment ago and its session didn't, for no reason it gave.
    throw Object.assign(e, { served: !!who && /^(Couldn't connect|Connection closed)/.test(e.message) });
  });
  // Every read once, and the item first (batch 41 v1, calls.ts): a person's key or click lets side calls go at once.
  // Shown again (another tab or window was in front): kept answers are forgotten, a change no event tells of (a board's
  // layout edited in Zhinü) may have come meanwhile (batch 41 ra).
  const w = wrapCalls(raw, {
    input: (go) => { for (const e of ["keydown", "pointerdown"]) window.addEventListener(e, go, { capture: true, once: true }); },
    shown: (forget) => document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") forget(); }),
  });
  // Opening an item from the address: side panels wait until it is drawn (firstDrawn), or its open failed.
  if (new URLSearchParams(location.search).get("item")) w.holdSide();
  calls = w;
  (window as unknown as { __niulangCalls?: CallsWrapper<NiulangClient> }).__niulangCalls = w;
  // Signed in: the server says who this is (Qixi Q0058).
  return { client: w.client, me: { ...me, id: raw.hello.access?.person ?? me.id } };
}

let calls: CallsWrapper<NiulangClient> | undefined;
/** The open item is drawn, or won't be (it failed, isn't there, or no 3D window shows it): side panels' calls go. */
export function firstDrawn(): void {
  calls?.releaseSide();
}

/** A Niulang command (D0008 name) through the session as `niulang.<name>`; the session fills in `by`. */
export function niulangCall(client: Pick<NiulangClient, "call">): NiulangCall {
  return (<M extends Method>(method: M, params: Omit<NiulangMethods[M]["params"], "by">) =>
    client.call(`niulang.${method}` as `niulang.${M}`, params as never) as Promise<NiulangMethods[M]["result"]>) as NiulangCall;
}

/** A knowledge base file. `v` (a mesh's STEP hash, batch 41 m1): its address names it, so the browser may keep it. */
export async function fetchKbFile(path: string, v?: string): Promise<Uint8Array> {
  const res = await fetch(`/kb-file/${path.split("/").map(encodeURIComponent).join("/")}${v ? `?v=${encodeURIComponent(v)}` : ""}`);
  if (!res.ok) throw new Error(`Couldn't load ${path} (${res.status}).`);
  return new Uint8Array(await res.arrayBuffer());
}
