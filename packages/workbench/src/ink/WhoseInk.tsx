/**
 * Who drew this (batch 50 item 13): with two people on a cell, the pointer over somebody else's ink shows their name
 * beside it, while drawing or not. Your own ink and the agents' (which has its colour and its pill) say nothing.
 */
import { type InkAcross, inkSpaceKey, type InkSpace, type Stroke } from "@zhinu/core";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { distanceToStroke } from "./draw.ts";
import type { DrawTarget } from "./draw-mode.ts";

type Pt = { x: number; y: number };
/** How near its line the pointer is on a stroke, in screen px. FITTED: as near as a hand gets without aiming. */
const NEAR_PX = 8;
interface Mark { space: InkSpace; by: string; strokes: Stroke[] }

/** Whose stroke is under a screen point: the nearest one's person. */
export function whoseInk(at: Pt, marks: Mark[], shown: DrawTarget[]): string | undefined {
  let who: string | undefined, best = NEAR_PX;
  for (const t of shown) {
    const r = t.el()?.getBoundingClientRect();
    if (!r || at.x < r.left || at.x > r.right || at.y < r.top || at.y > r.bottom) continue;
    const here = new Set(t.spaces().map((s) => inkSpaceKey(s)));
    for (const m of marks) {
      if (!here.has(inkSpaceKey(m.space))) continue;
      const k = t.pxPerUnit(m.space), p = t.toSpace(m.space, at.x, at.y);
      for (const s of m.strokes) {
        const d = distanceToStroke(p, s) * k;
        if (d <= best) (best = d, who = m.by);
      }
    }
  }
  return who;
}

/** `whole`: strokes across windows as they are on screen now, in screen px. */
export function WhoseInk({ win, marks, targets, whole }: { win: Window; marks: Mark[]; targets(): DrawTarget[]; whole: { across: InkAcross; stroke: Pick<Stroke, "points"> }[] }) {
  const now = useRef({ marks, targets, whole });
  now.current = { marks, targets, whole };
  const [tag, setTag] = useState<{ at: Pt; who: string }>();
  const any = marks.length > 0 || whole.length > 0;
  useEffect(() => {
    if (!any) return setTag(undefined);
    let raf = 0;
    const move = (e: PointerEvent) => {
      win.cancelAnimationFrame(raf);
      raf = win.requestAnimationFrame(() => {
        const at = { x: e.clientX, y: e.clientY }, el = e.target as Element | null, c = now.current;
        // Over something that lies on the view (a menu, a dialog, the draw bar) it isn't the ink that is pointed at.
        const free = !e.buttons && e.pointerType !== "touch" && !!el?.closest;
        const on = free ? c.targets().filter((t) => t.el()?.contains(el) || !!el.closest(".uink canvas")) : [];
        const who = whoseInk(at, c.marks, on) ?? (free && (on.length || el.closest(".uink canvas")) ? c.whole.find((w) => distanceToStroke(at, w.stroke) <= NEAR_PX)?.across.by : undefined);
        setTag((t) => (who ? { at, who } : t && undefined));
      });
    };
    win.addEventListener("pointermove", move);
    return () => (win.cancelAnimationFrame(raf), win.removeEventListener("pointermove", move));
  }, [win, any]);
  if (!tag) return null;
  const style = { position: "fixed", zIndex: 60, pointerEvents: "none", "--person": "var(--accent)", transform: `translate(${tag.at.x + 12}px, ${tag.at.y + 14}px)` } as CSSProperties;
  return <span className="person-tag" data-ink-by={tag.who} style={style}>{tag.who}</span>;
}
