/**
 * Zhinü's companion (D0131, D0147): the shared companion (@qixi/workbench/companion, D0235) with Zhinü's
 * character, her settings from the person's prefs, the open design's edits and the agents' presence.
 */
import { type CompanionSettings as CoreSettings } from "@zhinu/core";
import { CALL_EVENT, Companion as Shared, type CompanionSettings, ZHINU_CHARACTER } from "@qixi/workbench/companion";
import type { DockviewApi } from "dockview-react";
import type { RefObject } from "react";
import { useZhinu } from "../context.tsx";

export { CALL_EVENT };

/** The package's settings type and Zhinü's core one must stay the same shape (D0235): this fails to type-check otherwise. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const _same: Same<CompanionSettings, CoreSettings> = true;
void _same;

export function Companion({ api }: { api: RefObject<DockviewApi | null> }) {
  const z = useZhinu();
  return (
    <Shared
      api={api}
      character={ZHINU_CHARACTER}
      settings={z.prefs.companion}
      onSettings={(companion) => z.setPrefs({ companion })}
      agentWorking={z.src.presence.some((p) => p.actor.kind === "agent" && !!p.status)}
      docId={z.project ? z.src.designId : undefined}
      doc={z.project}
    />
  );
}
