/** Who is an owner of this Qixi (Qixi Q0058): what is the owner's alone isn't shown to anyone else. */
import type { SessionClient } from "@zhinu/core";

/** Whether this connection may use what is the owner's (settings, folders, whose AI people use). An older server: as before. */
export const isOwner = (client: Pick<SessionClient, "hello"> | undefined): boolean => (client?.hello.access?.level ?? "owner") === "owner";
