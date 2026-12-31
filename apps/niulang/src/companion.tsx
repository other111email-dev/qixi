/**
 * Niulang's companion (Niulang D0021): the shared companion (@qixi/workbench/companion, Zhinü D0235) with
 * the cowherd boy and his ox. On when the session's `companion` add-on is (Niulang D0006, Zhinü D0127: on by
 * default from a source checkout); settings are the person's prefs on the session, the same ones Zhinü's
 * companion uses (one break timer and one night per person). The boy thinks while the chat agent works; the
 * ox comes in while the agent works or a read (opening an item, a fit, "across") takes longer than a moment.
 */
import { useEffect, useState, useSyncExternalStore, type RefObject } from "react";
import { savingPrefs } from "@qixi/workbench";
import { Companion, type CompanionDock, type CompanionSettings, NIULANG_CHARACTER } from "@qixi/workbench/companion";
import type { FeaturesState, Prefs } from "@zhinu/core";
import { chatStore } from "./chat.ts";
import type { NiulangClient } from "./session.ts";

/** Event Niulang's name button sends: the boy comes to it. */
export const NIULANG_CALL_EVENT = "niulang-companion-call";

/** Whether the session's `companion` add-on is on, live. */
export function useCompanionOn(client: NiulangClient): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let live = true;
    const apply = (f: FeaturesState) => live && setOn(f.on.includes("companion"));
    client.call("features.list", {}).then(apply, () => live && setOn(false));
    const off = client.on("features", apply);
    return () => { live = false; off(); };
  }, [client]);
  return on;
}

const chatRunning = () => chatStore.running;

export function NiulangCompanion({ client, api, busy, dark }: { client: NiulangClient; api: RefObject<CompanionDock | null | undefined>; busy: string | undefined; dark: boolean }) {
  // Undefined until the person's prefs arrive: with the defaults in the meantime she said "It's late" (night 23–6) the
  // moment the app opened, over the canvas, for someone whose own settings have no night (batch 25 group D e2e fix).
  const [prefs, setPrefs] = useState<Prefs | undefined>(undefined);
  useEffect(() => {
    client.call("prefs.get", {}).then(setPrefs, () => setPrefs((p) => p ?? {}));
    return client.on("prefs", setPrefs);
  }, [client]);
  const agent = useSyncExternalStore(chatStore.subscribe, chatRunning);
  const save = (companion: CompanionSettings) => {
    setPrefs((p) => ({ ...p, companion }));
    void savingPrefs({ companion }, client.call("prefs.set", { prefs: { companion } }));
  };
  if (!prefs) return null;
  return (
    <Companion
      api={api}
      character={NIULANG_CHARACTER}
      settings={prefs.companion}
      onSettings={save}
      agentWorking={agent}
      working={agent || !!busy}
      dark={dark}
      homeSelector="canvas"
      callSelector=".bar .brand-button"
      callEvent={NIULANG_CALL_EVENT}
    />
  );
}
