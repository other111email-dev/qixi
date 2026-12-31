/** What can be done with one message (Qixi Q0420): a quiet button that shows with the pointer over the message, and always on a touch screen. */
import { useMenu } from "../chat/use-menu.ts";

export interface MoreItem { label: string; line?: string; run(): void }
export function MoreMenu({ items, left }: { items: MoreItem[]; left?: boolean }) {
  const m = useMenu();
  if (!items.length) return null;
  return (
    <div className={`chat-menu-anchor room-more${m.open ? " on" : ""}`} ref={m.box}>
      <button type="button" className="mini" aria-haspopup="menu" aria-expanded={m.open} aria-label="More about this message" onClick={() => m.setOpen((o) => !o)}>More</button>
      {m.open && (
        <div className={`chat-menu chat-menu-${left ? "left" : "right"}`} role="menu" aria-label="This message">
          {items.map((x) => <button key={x.label} type="button" role="menuitem" onClick={() => { m.setOpen(false); x.run(); }}><span>{x.label}</span>{x.line && <span className="muted">{x.line}</span>}</button>)}
        </div>
      )}
    </div>
  );
}
