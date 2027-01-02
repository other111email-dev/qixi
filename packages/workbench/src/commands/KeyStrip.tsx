/**
 * The key strip (D0262): words + keys for what the person is doing now, 6–8 of them, never a toolbar of
 * icons. Hideable per person (✕), back from the hotkey index (Shift+?) or Settings. Its last entry opens the index (Shift+?, D0373; labelled so since batch 18 item 8). Clicking an entry runs
 * it, so it is also a gentle way to learn the key. Styles: `.key-strip` in @qixi/ui style.css.
 */
import { showCombo } from "@zhinu/core";
import { usePhoneLayout } from "../shell/narrow.ts";
import { useDrawing } from "../ink/draw-mode.ts";
import { PhoneRows } from "../shell/PhoneRows.tsx";
import { type CommandDef, openHotkeyIndex, setKeyStripHidden, stripFor, useCommandsVersion, useKeyStripHidden } from "./registry.ts";

export function KeyStrip({ situation: own, label: ownLabel, held, tool, elsewhere }: { situation: string; /** The tool in hand, said on a phone's Tools button. */ tool?: string | undefined; /** Commands that the window's own phone menu has already, with the list of them all: not shown twice there. */ elsewhere?: string[]; /** A tool is in hand, or something picked. */ held?: boolean; /** What the strip is about ("Path", "Parts selected"), shown first. */ label?: string }) {
  useCommandsVersion();
  const hidden = useKeyStripHidden(), phone = usePhoneLayout();
  // While drawing, the draw tool's keys (batch 18 item 11, Zhinü D0384); the app's come back after Done.
  const drawing = useDrawing();
  const situation = drawing ? "drawing" : own;
  const label = drawing ? "Drawing" : ownLabel;
  // On a phone it is in the menu behind the window's tools, not in the way of anything; Draw has its own button (Q0126).
  if (hidden && !phone) return null;
  const list = stripFor(situation).filter((c) => !phone || !(c.draws || c.notOnPhone || elsewhere?.includes(c.id)));
  const key = (c: CommandDef) => {
    const off = c.disabled?.();
    return (
      <button key={c.id} type="button" className={`chip key-strip-k${c.active?.() ? " on" : ""}`} disabled={!!off} {...(c.again ? { "data-again": "" } : {})} title={off ? `${c.title}: ${off}` : c.title} aria-pressed={c.active ? !!c.active() : undefined} onClick={() => c.run()}>
        {c.short ?? c.title}
        {c.key && <kbd>{showCombo(c.key)}</kbd>}
      </button>
    );
  };
  return (
    <PhoneRows order={2} held={held} tool={tool}>
    {(!phone || !elsewhere || list.length > 0) && <div className="key-strip" role="toolbar" aria-label={`Keys${label ? ` for ${label}` : ""}`}>
      {label && <span className="key-strip-ctx">{label}:</span>}
      {list.map(key)}
      {/* The one way to every key and command (D0373): the hotkey index, `?`. */}
      {!(phone && elsewhere) && <button type="button" className="chip key-strip-k" title="Every key and command, by its words (Shift+?)" onClick={() => openHotkeyIndex()}>
        {/* Shift+? spelt out (batch 18 item 8; Ben, 2026-11-28: "labelling button with Shift+? might be more clear"). */}
        Keys and commands <kbd>Shift+?</kbd>
      </button>}
      {!phone && <button type="button" className="mini key-strip-hide" title="Hide the key strip (Shift+? brings it back)" aria-label="Hide the key strip" onClick={() => setKeyStripHidden(true)}>
        Hide ✕
      </button>}
    </div>}
    </PhoneRows>
  );
}
