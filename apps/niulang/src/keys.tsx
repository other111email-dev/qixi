/**
 * Niulang's keys (batch 11 item 9, Niulang D0025, Zhinü D0256): the shell's key listener and hotkey index
 * (@qixi/workbench shell/keys.ts, HotkeyIndex.tsx) with Niulang's table (core `NIULANG_ACTIONS`). Shift+?
 * opens the index, Esc closes it, `?` typed in the chat still types. Rebinding is the person's prefs on the
 * session (`keymaps.niulang`), as the companion's settings are, so the chat agent can say and change them
 * (get_hotkeys / set_hotkey with app "niulang").
 */
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { appKeyListener, HotkeyIndex, savingPrefs, setKeyStripHidden, useKeyStripHidden } from "@qixi/workbench";
import { defaultsPatch, keymapOf, keymapPatch, NIULANG_ACTIONS, type NiulangAction, type NiulangKeymap, overridesOf, type Prefs, prefsNow } from "@zhinu/core";
import type { NiulangClient } from "./session.ts";

/** The listener in every Niulang window (installed per window through the shell's setUpWindows). */
export const niulangKeys = appKeyListener<NiulangAction>();

/** Actions done here whatever window has the focus. Draw, undo/redo/Esc while drawing and talk are the ink layer's and the chat's own. */
export const NIULANG_APP_ACTIONS: ReadonlySet<NiulangAction> = new Set<NiulangAction>(["help", "fit", "seeThrough", "measure", "measureAngle", "pushPull", "moveFaces", "rotateFaces", "deleteSelected", "fillet", "chamfer", "revolve", "groove", "hole", "sweep", "loft", "shell", "draft", "split", "tolerance", "pattern", "polarPattern", "mirror", "booleanBodies", "params", "section", "items", "view", "details", "files", "whiteboards", "chat", "sessionMap", "rib", "thicken", "faceFillet", "curvePattern", "tablePattern", "exploded", "explodeBack", "explodeOn", "surface", "fillSurface", "trimSurface", "knit", "baseFlange", "edgeFlange", "flatPattern", "hem", "jog", "review", "reviewBefore"]);

/** The direct-edit keys (D0050): each starts its tool on the picked faces (tools.tsx; was a strip in Details before Niulang D0104). */
export const DIRECT_OF: Partial<Record<NiulangAction, "push-pull" | "move" | "rotate">> = { pushPull: "push-pull", moveFaces: "move", rotateFaces: "rotate" };

/** Which window each panel key opens (App.tsx's window ids). */
export const PANEL_OF: Partial<Record<NiulangAction, string>> = { items: "items", view: "view", details: "details", files: "explorer", whiteboards: "whiteboard", chat: "chat", sessionMap: "session" };

/** The person's prefs on the session, live, and a way to change them. */
export function usePrefs(client: NiulangClient): [Prefs, (patch: Prefs) => void] {
  const [prefs, setPrefs] = useState<Prefs>({});
  useEffect(() => {
    let live = true;
    client.call("prefs.get", {}).then((p) => live && setPrefs(p), () => undefined);
    const off = client.on("prefs", setPrefs);
    // A cell got another id (Qixi Q0084): its row in the Workspace and Recent go on with it.
    const offId = client.on("cellId", (e) => setPrefs((p) => prefsNow(p, (id) => (id === e.from ? e.to : id))));
    return () => { live = false; off(); offId(); };
  }, [client]);
  const set = (patch: Prefs) => {
    // Per-app lists (keymaps, Recent) are merged here as the server merges them: a patch names its own app only.
    setPrefs((p) => ({ ...p, ...patch, ...(patch.keymaps ? { keymaps: { ...p.keymaps, ...patch.keymaps } } : {}), ...(patch.workspace ? { workspace: { ...p.workspace, ...patch.workspace } } : {}), ...(patch.recent ? { recent: { ...p.recent, ...patch.recent } } : {}) }));
    void savingPrefs(patch, client.call("prefs.set", { prefs: patch })).then((p) => p && setPrefs(p));
  };
  return [prefs, set];
}

/** Niulang's keys as the person has them. */
export function useNiulangKeymap(prefs: Prefs): NiulangKeymap {
  return useMemo(() => keymapOf(prefs, "niulang") as NiulangKeymap, [prefs.keymaps?.niulang]);
}

export const KeymapCtx = createContext<NiulangKeymap>(keymapOf({}, "niulang") as NiulangKeymap);
/** The keys, for windows that show or use one (the chat's talk key). */
export const useKeymap = () => useContext(KeymapCtx);

/** The index (Shift+?), with find a command folded in (Zhinü D0373, Niulang D0120): type what you want, click or Enter runs it. */
export function NiulangHotkeys({ prefs, setPrefs, keymap, onClose, query, runAction }: { prefs: Prefs; setPrefs(p: Prefs): void; keymap: NiulangKeymap; onClose(): void; query?: string; runAction(a: string): void }) {
  const stripHidden = useKeyStripHidden();
  return (
    <HotkeyIndex
      table={NIULANG_ACTIONS}
      keymap={keymap}
      overrides={overridesOf(prefs, "niulang")}
      onRebind={(o) => setPrefs(keymapPatch("niulang", o))}
      onReset={() => setPrefs(defaultsPatch("niulang"))}
      onClose={onClose}
      resetLabel="Reset to Niulang's"
      appName="Niulang"
      commandWindows={["view"]}
      {...(query ? { query } : {})}
      runAction={runAction}
      hint="Click a row to do it; click its key to change it. Or ask in the chat: “what's the key for fit view?”, “make fit view F”."
      foot="3D view: drag to orbit, right-drag to pan, scroll to zoom; click a hole or a named face to see its other side."
    >
      {/* The key strip under the 3D view (Niulang D0104): hidden with its ✕, back from here (as Zhinü's). */}
      <label className="help-prefs"><input type="checkbox" checked={!stripHidden} onChange={(e) => setKeyStripHidden(!e.target.checked)} /> Show the key strip (words + keys under the 3D view)</label>
    </HotkeyIndex>
  );
}
