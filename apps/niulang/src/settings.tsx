/**
 * Niulang's Settings window (batch 12 item 13, Niulang D0047, D0048; Zhinü D0295–D0297): the shared Settings
 * (@qixi/workbench) with the sections that apply here: Add-ons (Niulang's, then Zhinü's on the same server),
 * Agents ask, Chat and models, Hotkeys (Niulang's keys, click to rebind; Shift+? still opens the index),
 * Display, Companion, Workspace, Usage. Every change is a session command, as in Zhinü.
 */
import { createContext, useContext, useState } from "react";
import { HotkeyTable, SessionMapView, SettingsWindow, sharedSections, type SettingsClient, type ShellTheme, useFeaturesState, useJoinAsks, useOpenReports, useSharedAsks } from "@qixi/workbench";
import { defaultsPatch, keymapPatch, NIULANG_ACTIONS, type NiulangKeymap, overridesOf, type Prefs, roleAllows } from "@zhinu/core";
import { MODULES } from "@niulang/core";
import { useNiulang } from "./state.tsx";

/** What the window needs from the app (prefs and theme live in App.tsx). */
export interface NiulangSettingsValue {
  prefs: Prefs;
  setPrefs(patch: Prefs): void;
  keymap: NiulangKeymap;
  theme: { choice: ShellTheme; set(c: ShellTheme): void };
}
export const NiulangSettingsCtx = createContext<NiulangSettingsValue | undefined>(undefined);

/** Niulang's core (Niulang D0006), for the "always on" list; and the add-ons named but not built yet. */
const CORE = MODULES.filter((m) => m.core).map((m) => ({ name: m.title, description: `Always on: ${m.why}.` }));
const PLANNED = MODULES.filter((m) => !m.core && m.methods.length === 0).map((m) => ({ id: m.id, name: m.title }));

function NiulangKeys({ v }: { v: NiulangSettingsValue }) {
  const [note, setNote] = useState("");
  return (
    <div className="settings-keys">
      <div className="settings-control">
        <button type="button" className="mini" onClick={() => v.setPrefs(defaultsPatch("niulang"))}>Reset to Niulang's</button>
      </div>
      <HotkeyTable table={NIULANG_ACTIONS} keymap={v.keymap} overrides={overridesOf(v.prefs, "niulang")} onRebind={(o) => v.setPrefs(keymapPatch("niulang", o))} onNote={setNote} />
      {note && <p className="muted" role="status">{note}</p>}
    </div>
  );
}

/** The shell's session map in Settings (Zhinü D0437; was its own window), with the add-ons on beside it (Niulang D0020). */
function SessionMapSettings({ client, me, dark }: { client: ReturnType<typeof useNiulang>["client"]; me: ReturnType<typeof useNiulang>["me"]; dark: boolean }) {
  const on = useFeaturesState(client as unknown as SettingsClient)?.on ?? [];
  return (
    <SessionMapView
      client={client}
      mode="live"
      me={me}
      dark={dark}
      positionsKey="niulang"
      app="niulang"
      extra={<div className="sm-leaves" aria-label="Add-ons on"><b>Add-ons on</b><div className="muted">{on.length ? on.join(", ") : "none"}</div></div>}
    />
  );
}

export function SettingsPanel() {
  const s = useNiulang();
  const v = useContext(NiulangSettingsCtx);
  const client = s.client as unknown as SettingsClient;
  const features = useFeaturesState(client);
  const sharedAsks = useSharedAsks(s.client as never), joinAsks = useJoinAsks(s.client as never), reports = useOpenReports(s.client as never);
  if (!v) return <div className="panel-empty">Loading…</div>;
  const sections = sharedSections({
    app: "niulang",
    client,
    me: s.me,
    features,
    sharedAsks,
    joinAsks,
    reports,
    admin: roleAllows(client.hello.role ?? "engineer", "admin"),
    prefs: v.prefs,
    setPrefs: v.setPrefs,
    toast: (t) => s.setError(t),
    theme: v.theme,
    hotkeys: <NiulangKeys v={v} />,
    core: CORE,
    planned: PLANNED,
    sessionMap: <SessionMapSettings client={s.client} me={s.me} dark={s.dark} />,
  });
  return <SettingsWindow label="Niulang settings" sections={sections} />;
}
