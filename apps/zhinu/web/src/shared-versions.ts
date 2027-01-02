/** The shared parts of the open cell with their versions (Qixi Q0573), read again when the cell's library parts or the library change. */
import { librariesOf, type Project, type SessionClient, type SharedPartVersions } from "@zhinu/core";
import { useEffect, useState } from "react";

/** The library the shared parts are in (`libraries/shared/`, Q0057). */
export const SHARED_LIBRARY = "shared";

/** One shared part's versions; undefined: not from the shared library, or not in this cell. */
export function useSharedVersion(client: SessionClient | undefined, project: Project | undefined, library: string | undefined, cell: string | undefined): SharedPartVersions | undefined {
  const shared = library === SHARED_LIBRARY && !!cell, bindings = project && librariesOf(project).bindings;
  const [got, setGot] = useState<SharedPartVersions>();
  const [tick, setTick] = useState(0);
  useEffect(() => (shared ? client?.on("libraries", () => setTick((t) => t + 1)) : undefined), [client, shared]);
  useEffect(() => {
    if (!client || !shared || !bindings) return setGot(undefined);
    let live = true;
    client.call("libraries.versions", { cell }).then((r) => live && setGot(r.parts[0]), () => live && setGot(undefined));
    return () => void (live = false);
  }, [client, shared, cell, bindings, tick]);
  return got?.cell === cell ? got : undefined;
}
