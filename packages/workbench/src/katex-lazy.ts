/**
 * KaTeX loaded on first use (batch 41 p2, F20): KaTeX is ~0.9 MiB of the page, and only math in a knowledge page
 * or a computed trace needs it. `useKatex()` gives it once loaded (undefined until then: draw the TeX as text).
 * The module and its CSS come from the app's own bundle (offline, D0009).
 */
import { useEffect, useState } from "react";

type Katex = typeof import("katex").default;
let loaded: Katex | undefined;
let loading: Promise<Katex> | undefined;

export function loadKatex(): Promise<Katex> {
  // A failed load is forgotten, so a later use asks again (batch 41 rc); until then the TeX shows as text.
  loading ??= Promise.all([import("katex"), import("katex/dist/katex.min.css")]).then(([m]) => (loaded = m.default)).catch((e: unknown) => {
    loading = undefined;
    throw e;
  });
  return loading;
}

export function useKatex(): Katex | undefined {
  const [k, setK] = useState<Katex | undefined>(loaded);
  useEffect(() => {
    if (k) return;
    let live = true;
    loadKatex().then((m) => live && setK(() => m), () => undefined);
    return () => {
      live = false;
    };
  }, [k]);
  return k;
}
