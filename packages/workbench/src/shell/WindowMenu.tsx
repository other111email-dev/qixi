/**
 * The menu of a window's title or tab (Zhinü D0595): right-click, a long press, or the menu key. What dragging does, without
 * dragging: a window of its own (D0139), or a tab of another window. Drawn by `WindowTab`; nothing of it is seen before.
 */
import type { DockviewApi, IDockviewPanelHeaderProps } from "dockview-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { narrowWindow } from "./narrow.ts";
import { paletteAt } from "./window-palette.ts";
import { toOwnWindow, toTabOf } from "./window-tabs.ts";

type Group = DockviewApi["groups"][number];
const nameOf = (g: Group) => [...new Set([g.activePanel, ...g.panels].map((p) => p?.title ?? p?.id ?? ""))].join(", ");

export function WindowMenu({ api, containerApi }: IDockviewPanelHeaderProps) {
  const mark = useRef<HTMLElement>(null);
  const [at, setAt] = useState<{ x: number; y: number; keys: boolean }>();
  useEffect(() => {
    let tab: HTMLElement | null = null, held: ReturnType<typeof setTimeout> | undefined, from = { x: 0, y: 0 }, byKey = false;
    // A field in the title has the browser's own menu.
    const ours = (e: Event) => !narrowWindow() && !(e.target as Element).closest("input, textarea");
    const open = (e: MouseEvent) => {
      if (!ours(e)) return;
      e.preventDefault();
      letGo();
      const keys = byKey, r = (e.currentTarget as Element).getBoundingClientRect();
      setAt(keys ? { x: r.left, y: r.bottom, keys } : { x: e.clientX, y: e.clientY, keys });
    };
    // Held with a finger: Safari says nothing of it itself.
    const letGo = () => clearTimeout(held);
    // Browsers disagree on the button and pointer they give the menu key's event: what was pressed last says it.
    const key = () => void (byKey = true);
    const down = (e: PointerEvent) => {
      letGo();
      byKey = false;
      if (e.pointerType !== "touch" || !ours(e)) return;
      from = { x: e.clientX, y: e.clientY };
      held = setTimeout(() => setAt({ ...from, keys: false }), 600);
    };
    const move = (e: PointerEvent) => { if (Math.hypot(e.clientX - from.x, e.clientY - from.y) > 8) letGo(); };
    const off = () => {
      letGo();
      tab?.removeEventListener("contextmenu", open);
      tab?.removeEventListener("keydown", key);
      tab?.removeEventListener("pointerdown", down);
      tab?.removeEventListener("pointermove", move);
      for (const e of ["pointerup", "pointercancel"]) tab?.removeEventListener(e, letGo);
    };
    // dockview makes the tab's element anew each time it is moved, and puts this content into it.
    const on = () => {
      const now = mark.current?.closest<HTMLElement>(".dv-tab") ?? null;
      if (now === tab) return;
      off();
      tab = now;
      tab?.addEventListener("contextmenu", open);
      tab?.addEventListener("keydown", key);
      tab?.addEventListener("pointerdown", down);
      tab?.addEventListener("pointermove", move);
      for (const e of ["pointerup", "pointercancel"]) tab?.addEventListener(e, letGo);
    };
    on();
    const moved = containerApi.onDidMovePanel(on);
    return () => (moved.dispose(), off());
  }, [containerApi]);
  return (
    <>
      <i hidden ref={mark} />
      {at && mark.current && <Menu at={at} id={api.id} dock={containerApi} from={mark.current} close={() => setAt(undefined)} />}
    </>
  );
}

function Menu({ at, id, dock, from, close }: { at: { x: number; y: number; keys: boolean }; id: string; dock: DockviewApi; from: HTMLElement; close(): void }) {
  const box = useRef<HTMLDivElement | null>(null), shut = useRef(close), doc = from.ownerDocument;
  shut.current = close;
  const [over, setOver] = useState<Group>();
  // Which window is meant, where two have the same name.
  useEffect(() => {
    if (!over) return;
    over.element.dataset["meant"] = "";
    return () => void delete over.element.dataset["meant"];
  }, [over]);
  const place = useCallback((el: HTMLDivElement | null) => {
    box.current = el;
    if (!el) return;
    const w = doc.defaultView!, r = el.getBoundingClientRect();
    el.style.left = `${Math.max(8, Math.min(at.x, w.innerWidth - r.width - 8))}px`;
    el.style.top = `${Math.max(8, Math.min(at.y, w.innerHeight - r.height - 8))}px`;
    el.querySelector("button")?.focus({ preventScroll: true });
  }, [at]);
  useEffect(() => {
    const out = (e: Event) => { if (!box.current?.contains(e.target as Node)) shut.current(); };
    const key = (e: KeyboardEvent) => {
      const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
      if (e.key !== "Escape" && !step) return;
      e.preventDefault();
      e.stopPropagation();
      if (!step) return (shut.current(), at.keys ? from.closest<HTMLElement>(".dv-tab")?.focus() : undefined);
      const rows = [...box.current!.querySelectorAll("button")];
      rows[(rows.indexOf(doc.activeElement as HTMLButtonElement) + step + rows.length) % rows.length]?.focus();
    };
    const w = doc.defaultView!;
    doc.addEventListener("pointerdown", out, true);
    w.addEventListener("keydown", key, true);
    return () => (doc.removeEventListener("pointerdown", out, true), w.removeEventListener("keydown", key, true));
  }, []);
  const panel = dock.getPanel(id);
  if (!panel) return null;
  const others = dock.groups.filter((g) => g !== panel.group && g.panels.length > 0);
  const act = (run: () => void) => () => {
    close();
    run();
    // Opened with the keyboard: it goes on from the tab, in its new place.
    if (at.keys) setTimeout(() => panel.group.element.querySelector<HTMLElement>(`[data-tab-panel-id="${CSS.escape(id)}"]`)?.focus(), 0);
  };
  return createPortal(
    <div ref={place} className="ctx-menu" role="menu" aria-label={`Window: ${panel.title ?? id}`} data-palette={paletteAt(from)} onContextMenu={(e) => e.preventDefault()}>
      {panel.group.panels.length > 1 && <button type="button" role="menuitem" onClick={act(() => toOwnWindow(panel))}>Own window</button>}
      {others.map((g) => (
        <button key={g.id} type="button" role="menuitem" onPointerEnter={() => setOver(g)} onPointerLeave={() => setOver(undefined)} onFocus={() => setOver(g)} onBlur={() => setOver(undefined)} onClick={act(() => toTabOf(dock, panel, g))}>
          Make it a tab of: {nameOf(g)}
        </button>
      ))}
      {!others.length && panel.group.panels.length < 2 && <button type="button" role="menuitem" disabled>No other window to join</button>}
    </div>,
    doc.body,
  );
}
