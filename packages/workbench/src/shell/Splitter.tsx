/**
 * A splitter any window can use (batch 18 item 2, Zhinü D0382): a thin bar between two parts that drags to
 * resize them. `orientation` is the line's own direction: "horizontal" lies across and drags up / down,
 * "vertical" stands up and drags left / right. It only reports how far it was dragged since the drag began
 * (`onDrag(px)`); the window turns that into its own sizes, clamps them to its minimums, and saves them when
 * `onDone` comes. Keyboard: focus it, then the arrow keys move it 16 px (Shift: 64); Enter or a double-click
 * resets (`onReset`). Look: `.splitter` in packages/ui/src/style.css (theme variables only).
 */
import { useRef } from "react";

export interface SplitterProps {
  orientation: "horizontal" | "vertical";
  /** What it divides, for screen readers ("Resize the columns and the output"). */
  label: string;
  /** Where it is now, 0–100 (aria-valuenow), when the window knows. */
  value?: number;
  onStart?(): void;
  /** Dragged `px` since the drag began: down / right is positive. */
  onDrag(px: number): void;
  onDone?(): void;
  onReset?(): void;
  className?: string;
}

export function Splitter(p: SplitterProps) {
  const from = useRef<{ x: number; y: number; id: number }>(undefined);
  const along = (e: { clientX: number; clientY: number }) => (p.orientation === "horizontal" ? e.clientY - from.current!.y : e.clientX - from.current!.x);
  const step = (dir: number, big: boolean) => {
    p.onStart?.();
    p.onDrag(dir * (big ? 64 : 16));
    p.onDone?.();
  };
  return (
    <div
      role="separator"
      aria-orientation={p.orientation}
      aria-label={p.label}
      {...(p.value !== undefined ? { "aria-valuenow": Math.round(p.value), "aria-valuemin": 0, "aria-valuemax": 100 } : {})}
      tabIndex={0}
      title={`${p.label}: drag, or the arrow keys; double-click resets`}
      className={`splitter splitter-${p.orientation}${p.className ? ` ${p.className}` : ""}`}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        from.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
        e.currentTarget.dataset["dragging"] = "1";
        p.onStart?.();
      }}
      onPointerMove={(e) => { if (from.current?.id === e.pointerId) p.onDrag(along(e)); }}
      onPointerUp={(e) => {
        if (from.current?.id !== e.pointerId) return;
        p.onDrag(along(e));
        from.current = undefined;
        delete e.currentTarget.dataset["dragging"];
        p.onDone?.();
      }}
      onPointerCancel={(e) => { from.current = undefined; delete e.currentTarget.dataset["dragging"]; p.onDone?.(); }}
      onDoubleClick={() => p.onReset?.()}
      onKeyDown={(e) => {
        const back = p.orientation === "horizontal" ? "ArrowUp" : "ArrowLeft", on = p.orientation === "horizontal" ? "ArrowDown" : "ArrowRight";
        if (e.key === back || e.key === on) {
          e.preventDefault();
          e.stopPropagation();
          step(e.key === on ? 1 : -1, e.shiftKey);
        } else if (e.key === "Enter") {
          e.preventDefault();
          p.onReset?.();
        }
      }}
    />
  );
}
