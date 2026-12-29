/** Qixi used by several people, each signed in (Q0058): what starts as a person's own there (Q0074). */
import type { AccessMe } from "./access-protocol.ts";

/** A person signed in with a device of theirs. Not Qixi's own window on its own computer (its device is `app-…`), nor a page there with no sign-in. */
export const amongOthers = (a: Pick<AccessMe, "via" | "device"> | undefined): boolean => a?.via === "device" && !a.device?.startsWith("app-");
