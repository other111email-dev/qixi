import type { CopyMade, SessionClient } from "@zhinu/core";

const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** A project's file (Q0063), made on the server and fetched. undefined: `gone()` said nobody waits for it any more. */
export async function projectFile(client: Pick<SessionClient, "call">, project: string, o: { chats?: boolean; got?(bytes: number, of: number): void; gone?(): boolean } = {}): Promise<{ made: CopyMade; file: Blob } | undefined> {
  const made = await client.call("project.copy.make", { project, chats: !!o.chats });
  try {
    const parts: Uint8Array<ArrayBuffer>[] = [];
    for (let offset = 0, done = false; !done; ) {
      if (o.gone?.()) return undefined;
      const r = await client.call("project.copy.read", { id: made.id, offset }), b = fromBase64(r.data);
      parts.push(b);
      offset += b.length;
      done = r.done;
      o.got?.(offset, made.bytes);
    }
    return { made, file: new Blob(parts, { type: "application/octet-stream" }) };
  } finally {
    void client.call("project.copy.drop", { id: made.id }).catch(() => undefined);
  }
}

export function saveFile(name: string, data: Blob): void {
  const url = URL.createObjectURL(data);
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
