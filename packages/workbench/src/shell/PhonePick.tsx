/** A drop-down in a phone's menu (Qixi Q0280): its name, what is chosen, and under it the list, its rows as high as a finger needs. */
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef } from "react";

export interface PickRow {
  key: string;
  label: string;
  on?: boolean | undefined;
  /** Something new in it: said beside its name. */
  news?: string | undefined;
  pick(): void;
}
const dot = (label: string): ReactNode => <span className="room-new" role="img" aria-label={label} />;

export function PhonePick({ label, value, rows, open, setOpen }: { label: string; value: string; rows: PickRow[]; open: boolean; setOpen(open: boolean): void }) {
  const id = useId(), button = useRef<HTMLButtonElement>(null), list = useRef<HTMLDivElement>(null);
  const all = () => [...(list.current?.querySelectorAll<HTMLElement>("[role=option]") ?? [])];
  useEffect(() => {
    if (!open) return;
    (all().find((e) => e.getAttribute("aria-selected") === "true") ?? all()[0])?.focus({ preventScroll: true });
    list.current?.scrollIntoView({ block: "nearest" });
  }, [open]);
  const shut = () => (setOpen(false), button.current?.focus({ preventScroll: true }));
  const key = (e: KeyboardEvent) => {
    const l = all(), i = l.indexOf(document.activeElement as HTMLElement);
    const to = e.key === "ArrowDown" ? i + 1 : e.key === "ArrowUp" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? l.length - 1 : undefined;
    if (e.key === "Escape") return e.preventDefault(), shut();
    if (e.key === "Tab") return setOpen(false);
    if (to === undefined) return;
    e.preventDefault();
    l[Math.max(0, Math.min(l.length - 1, to))]?.focus();
  };
  const news = rows.find((r) => r.news && !r.on)?.news;
  return (
    <div className="phone-pick">
      <h4 id={`${id}l`}>{label}</h4>
      <button ref={button} type="button" role="combobox" className={`field-input phone-pick-now${open ? " on" : ""}`} aria-labelledby={`${id}l`} aria-haspopup="listbox" aria-expanded={open} aria-controls={`${id}o`} onClick={() => setOpen(!open)}
        onKeyDown={(e) => !open && (e.key === "ArrowDown" || e.key === "ArrowUp") && (e.preventDefault(), setOpen(true))}>
        <span className="phone-name">{value}</span>{!open && news && dot(news)}<span className="caret" aria-hidden>{open ? "▴" : "▾"}</span>
      </button>
      {open && (
        <div ref={list} id={`${id}o`} className="bar-drop" role="listbox" aria-labelledby={`${id}l`} onKeyDown={key}>
          {rows.map((r) => (
            <button key={r.key} type="button" role="option" tabIndex={-1} aria-selected={!!r.on} className={`bar-drop-row${r.on ? " on" : ""}`} onClick={() => (shut(), r.pick())}>
              <span className="bar-drop-label">{r.label}</span>{r.news && dot(r.news)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
