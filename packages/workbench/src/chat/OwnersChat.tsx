/**
 * The Chat window for someone who isn't the owner of this Qixi (Qixi Q0058): the chat runs programs and spends the
 * owner's AI account on the owner's computer, so the session refuses it; say so instead of a box that can't answer.
 */
import type { SessionClient } from "@zhinu/core";

/** Whether this connection may use what is the owner's (the chat, settings, folders). An older server: as before. */
export const isOwner = (client: Pick<SessionClient, "hello"> | undefined): boolean => (client?.hello.access?.level ?? "owner") === "owner";

export function OwnersChat({ client }: { client: Pick<SessionClient, "hello"> }) {
  return (
    <div className="panel-empty" role="note">
      The AI chat works on the owner's computer and account, so only the owner of this Qixi can use it. You're signed in as {client.hello.access?.person}.
    </div>
  );
}
