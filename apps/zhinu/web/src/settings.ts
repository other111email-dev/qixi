/**
 * Per-person display settings (D0032), kept in this browser. Only for what
 * the info panel shows by default; the panel works without them.
 */
import { INFO_SECTIONS, type InfoSection } from "@zhinu/core";
import { useCallback, useState } from "react";

export interface Settings {
  /** Part fields shown without expanding (Reference is always shown). */
  defaultFields: string[];
  /** Info sections open when something is selected. */
  defaultSections: InfoSection[];
}

const KEY = "zhinu.settings";
const DEFAULTS: Settings = { defaultFields: ["Value"], defaultSections: [] };

/**
 * Settings saved by an older Zhinü (Qixi Q0047, zhinu/v5): the card's Knowledge, Groups and History sections are gone
 * (what's known is the Knowledge wiki), so only sections the card still has are kept; anything else in the browser is dropped.
 */
export function migrateSettings(saved: unknown): Settings {
  const o = saved && typeof saved === "object" ? (saved as Partial<Record<keyof Settings, unknown>>) : {};
  const fields = Array.isArray(o.defaultFields) ? o.defaultFields.filter((x): x is string => typeof x === "string") : DEFAULTS.defaultFields;
  const sections = Array.isArray(o.defaultSections) ? INFO_SECTIONS.filter((x) => (o.defaultSections as unknown[]).includes(x)) : DEFAULTS.defaultSections;
  return { defaultFields: fields, defaultSections: sections };
}

function load(): Settings {
  try {
    return migrateSettings(JSON.parse(localStorage.getItem(KEY) ?? "{}"));
  } catch {
    return DEFAULTS;
  }
}

export function useSettings(): [Settings, (s: Settings) => void] {
  const [s, set] = useState(load);
  const save = useCallback((next: Settings) => {
    set(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      /* private mode: keep for this session only */
    }
  }, []);
  return [s, save];
}
