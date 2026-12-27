/**
 * What Zhinü's page gives Niulang's windows (batch 50 item 3, Qixi Q0089), mounted while one is open: the page's session,
 * prefs, theme and open cell, and the page's own answer to what they ask for (its chat, its Knowledge window, a sketch
 * beside the 3D). Draws nothing.
 */
import type { DockviewApi } from "dockview-react";
import { type RefObject, useMemo, useSyncExternalStore } from "react";
import { type HostPage, type HostWindow, NiulangHost, type SketchParams } from "@niulang/app/embed";
import { filesWindow } from "@qixi/workbench";
import { useZhinu } from "../context.tsx";
import { openKnowledge } from "../knowledge-open.ts";
import { niulangUrl } from "../other-app.ts";
import { openThreeD, type ThreeDParams } from "../three-d-open.ts";
import { threeDInk, threeDKeys, threeDWindows } from "../three-d-windows.ts";

const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));
const side = (kind: string) => window.dispatchEvent(new CustomEvent("zhinu-panel", { detail: kind }));

export function ThreeDHost({ api }: { api: RefObject<DockviewApi | null> }) {
  const z = useZhinu();
  const open = useSyncExternalStore(threeDWindows.subscribe, threeDWindows.get);
  const pageCell = z.src.designId || "";
  const put = (id: string, params: ThreeDParams) => {
    const p = api.current?.getPanel(id);
    if (p) p.api.updateParameters({ cell: undefined, view: undefined, asked: undefined, searchFirst: undefined, ...params });
  };
  const windows = useMemo(() => Object.fromEntries(Object.entries(open.views).map(([id, params]): [string, HostWindow] => {
    const follows = params.cell === undefined;
    return [id, {
      cell: params.cell ?? pageCell,
      // Its breadboard was asked for on one cell: the window following to another shows that one's 3D.
      ...(params.view && (!follows || params.viewOf === pageCell) ? { view: params.view } : {}),
      asked: params.asked,
      open: (cell, view) => {
        const also = view ? { view, viewOf: cell, asked: Date.now() } : { asked: Date.now() };
        // The window that follows the open cell takes the page along; a cell only Niulang opens (a mechanical part) stays
        // this window's own, and the page's cell stays open.
        if (!follows) return put(id, { cell, ...also });
        if (cell === pageCell) return put(id, also);
        if (!z.src.designs.some((d) => d.id === cell)) return put(id, { cell, ...also });
        put(id, also);
        z.src.open(cell);
      },
      ...(!follows && params.cell && params.cell !== pageCell && pageCell ? { follow: () => put(id, {}) } : {}),
    }];
  })), [open.views, pageCell, z.src.designs, z.src.open]);

  const { client, me } = z.src;
  if (!client || !me) return null;
  const sketch = open.sketch ? open.sketches[open.sketch] : undefined;
  const beside = (id: string) => {
    const d = api.current, p = d?.getPanel(id), view = open.view ? d?.getPanel(open.view) : undefined;
    if (!p || !view) return;
    if (p.group === view.group) { p.api.moveTo({ group: view.group, position: "right" }); view.api.setActive(); p.api.setActive(); }
    else if (!view.api.isVisible) view.api.setActive();
  };
  const page: HostPage = {
    client: client as unknown as HostPage["client"], me, dark: z.dark,
    theme: { choice: z.themeChoice, set: z.setThemeChoice },
    prefs: z.prefs, setPrefs: z.setPrefs,
    features: z.features?.on ?? NO_FEATURES,
    windows,
    front: { view: open.view, sketch: sketch ? { id: sketch.sketch, item: sketch.item } : undefined },
    keys: open.keys,
    blocked: () => z.helpOpen || !!z.newDesignAsk || !!z.interop,
    help: () => z.setHelpOpen(true),
    sessionMap: () => window.dispatchEvent(new CustomEvent("zhinu-session-map")),
    say: toast,
    beside,
    panel: (id, params) => {
      const d = api.current;
      if (!d) return;
      if (id === "view") return void (open.view && d.getPanel(open.view) ? d.getPanel(open.view)!.api.setActive() : openThreeD());
      if (id.startsWith("sketch:")) {
        const there = d.getPanel(id);
        if (there) return there.api.setActive();
        const group = open.view ? d.getPanel(open.view)?.group : undefined;
        d.addPanel({ id, component: "sketch", title: "Sketch", params: params as unknown as SketchParams, ...(group ? { position: { referenceGroup: group } } : {}) });
        return;
      }
      if (id === "chat") return side("chat");
      if (id === "knowledge") return openKnowledge((params ?? {}) as never);
      if (id === "whiteboard") return void window.dispatchEvent(new CustomEvent("zhinu-scratch"));
      if (id === "items") return z.setNewDesignAsk({});
      if (id === "explorer") return (filesWindow.set("workspace"), side("explorer"));
      if (id.startsWith("file:")) return z.openFile(`disk:workspace:${String(params?.path ?? id.slice(5))}`);
      // Drawings and the library aren't here yet: Niulang's own page has them.
      const cell = open.view ? windows[open.view]?.cell : "";
      if (!window.open(cell ? niulangUrl(cell) : "/niulang/", "qixi-niulang")) return toast("The browser kept Niulang's page from opening: allow pop-ups for this page.");
      toast(`${id.startsWith("drawing") ? "Drawings are" : "That is"} in Niulang's own page for now: opened beside this one.`);
    },
  };
  return <NiulangHost page={page} onKeys={threeDKeys.set} onInk={threeDInk.set} />;
}

const NO_FEATURES: readonly string[] = [];
