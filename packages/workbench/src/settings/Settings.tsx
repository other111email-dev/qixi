/**
 * Settings (batch 12 item 13, Zhinü D0295–D0297, Niulang D0047–D0048): one window per tool, this one component
 * (one look, Zhinü D0222). Sections in a list on the left with a search box; each setting says in words who it
 * applies to (D0296) and, when you can't change it, who can (Zhinü D0069). Every change is one session command
 * (Zhinü D0004), so the chat agent can do the same; nothing new is kept in the browser.
 *
 * Each tool passes its sections: the shared ones from `sections.tsx` (Add-ons, Agents ask, Chat and models,
 * Hotkeys, Display, Companion, Workspace, Usage) and its own (Zhinü: Parts policy).
 */
import { type ReactNode, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { SCOPE_WORDS, type SectionInfo, type SettingScope, searchSections, settingsSection, shownSection } from "./model.ts";

export interface SettingsSection extends SectionInfo {
  render(): ReactNode;
  /** A count next to its name (agents waiting for an answer). */
  badge?: number;
}

export interface SettingsWindowProps {
  /** "Zhinü settings", "Niulang settings": the window's accessible name. */
  label: string;
  sections: SettingsSection[];
}

export function SettingsWindow({ label, sections }: SettingsWindowProps) {
  const [query, setQuery] = useState("");
  // The section asked for from elsewhere (settingsSection.ask: a button, open_tab, the old Features id).
  const wanted = useSyncExternalStore(settingsSection.subscribe, settingsSection.get);
  const [asked, setAsked] = useState<string | undefined>(wanted.section);
  useEffect(() => { if (wanted.section) { setAsked(wanted.section); setQuery(""); } }, [wanted]);
  const found = useMemo(() => searchSections(sections, query), [sections, query]);
  const shown = shownSection(found, asked);
  const body = useRef<HTMLDivElement>(null);
  return (
    <div className="settings" aria-label={label}>
      <nav className="settings-nav" aria-label="Sections">
        <input type="search" className="settings-search" placeholder="Search settings" aria-label="Search settings" value={query} onChange={(e) => setQuery(e.target.value)} />
        <ul role="tablist" aria-orientation="vertical">
          {found.map((s) => (
            <li key={s.id}>
              <button type="button" role="tab" className={`settings-tab${shown?.id === s.id ? " on" : ""}`} aria-selected={shown?.id === s.id} data-section={s.id} onClick={() => { setAsked(s.id); body.current?.scrollTo?.(0, 0); }}>
                {s.title}{s.badge ? <sup className="badge" aria-label={`${s.badge} waiting`}>{s.badge}</sup> : null}
              </button>
            </li>
          ))}
        </ul>
        {!found.length && <p className="muted">Nothing matches “{query}”.</p>}
      </nav>
      <div className="settings-body" ref={body} role="tabpanel" aria-label={shown?.title ?? "Settings"} data-section={shown?.id}>
        {shown && <h3>{shown.title}</h3>}
        {shown?.render()}
      </div>
    </div>
  );
}

/** Who a setting applies to, in words (D0296): a small badge with the longer reason as its tooltip. */
export function ScopeBadge({ scope }: { scope: SettingScope }) {
  const w = SCOPE_WORDS[scope];
  return <span className="settings-scope" data-scope={scope} title={w.title}>{w.label}</span>;
}

/** One setting: its name, who it applies to, the control, a line about it, and who can change it when you can't. */
export function Setting({ label, scope, children, hint, locked, id }: { label: string; scope: SettingScope; children: ReactNode; hint?: ReactNode; /** Why you can't change it ("Engineers change this."). */ locked?: string; id?: string }) {
  return (
    <div className="settings-row" data-setting={id ?? label}>
      <div className="settings-row-head">
        <span className="settings-label">{label}</span>
        <ScopeBadge scope={scope} />
      </div>
      <div className="settings-control">{children}</div>
      {hint && <div className="muted settings-hint">{hint}</div>}
      {locked && <div className="muted settings-hint">{locked}</div>}
    </div>
  );
}
