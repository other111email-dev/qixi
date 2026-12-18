/**
 * The selection of the schematic view in front as a knowledge subject (a
 * part or a net; D0086), which the chat's /why and /critical use by default
 * (D0137), plus this person's provenance filter for the out-of-date markers
 * and a "show on schematic" highlight. Plain stores shared by the views; the
 * filter is a per-person preference kept in this browser.
 */
import { DEFAULT_FILTER, type KnowledgeFilter, type Member, type Subject } from "@zhinu/core";
import { useSyncExternalStore } from "react";

function store<T>(initial: T) {
  let value = initial;
  const fns = new Set<() => void>();
  return {
    get: () => value,
    set(next: T) {
      if (next === value) return;
      value = next;
      for (const f of fns) f();
    },
    subscribe(f: () => void) {
      fns.add(f);
      return () => void fns.delete(f);
    },
  };
}

/** The subject the front view's selection stands for (undefined: nothing, or several things). */
export const inspected = store<Subject | undefined>(undefined);
export const useInspected = () => useSyncExternalStore(inspected.subscribe, inspected.get);

const FILTER_KEY = "zhinu.knowledgeFilter";
function loadFilter(): KnowledgeFilter {
  try {
    return { ...DEFAULT_FILTER, ...(JSON.parse(localStorage.getItem(FILTER_KEY) ?? "{}") as Partial<KnowledgeFilter>) };
  } catch {
    return DEFAULT_FILTER;
  }
}
/** Provenance filter (PLAN §5.13): which facts the Inspector and the out-of-date markers show. */
export const knowledgeFilter = store<KnowledgeFilter>(loadFilter());
export const useKnowledgeFilter = () => useSyncExternalStore(knowledgeFilter.subscribe, knowledgeFilter.get);
export function setKnowledgeFilter(f: KnowledgeFilter) {
  knowledgeFilter.set(f);
  try {
    localStorage.setItem(FILTER_KEY, JSON.stringify(f));
  } catch {
    // private window: the filter lasts this visit only
  }
}

/** Parts, pins and nets the Inspector asked the schematic to tint ("Show on schematic" for the filter's matches). */
export const knowledgeHighlight = store<Member[]>([]);
export const useKnowledgeHighlight = () => useSyncExternalStore(knowledgeHighlight.subscribe, knowledgeHighlight.get);
