/**
 * Add-on panels, loaded on demand (D0152 step 1).
 *
 * Each add-on's dock panel is its own chunk, fetched by dynamic `import()` the
 * first time the panel renders. App.tsx only renders a panel while its add-on
 * is on (D0127), so with an add-on off its panel code is never downloaded, and
 * the core bundle no longer carries it. Behaviour is otherwise unchanged.
 *
 * Only the dock panels move here. Inline add-on parts inside core views (the
 * system bar, the as-built layer, the system inspector, the model library in
 * the part inspector, the import choices) stay in the core bundle for now:
 * see D0152 "Order of work".
 */
import type { IDockviewPanelProps } from "dockview-react";
import { type ComponentType, Suspense, useEffect } from "react";
import { lazyChunk } from "@qixi/workbench";

/**
 * Popped-out windows copy the main window's stylesheets once, when they open
 * (dockview's addStyles). A chunk's CSS that arrives later is only in the main
 * document, so copy what the popout is missing.
 */
function syncStyles(win: Window) {
  if (win === window) return;
  const doc = win.document;
  const hrefs = new Set([...doc.querySelectorAll<HTMLLinkElement>("link[rel=stylesheet]")].map((l) => l.href));
  const devIds = new Set([...doc.querySelectorAll<HTMLStyleElement>("style[data-vite-dev-id]")].map((s) => s.dataset.viteDevId));
  for (const node of document.head.querySelectorAll<HTMLLinkElement | HTMLStyleElement>("link[rel=stylesheet], style[data-vite-dev-id]")) {
    if (node instanceof HTMLLinkElement) {
      if (hrefs.has(node.href)) continue;
      const link = doc.createElement("link");
      link.rel = "stylesheet";
      link.href = node.href;
      doc.head.appendChild(link);
    } else if (!devIds.has(node.dataset.viteDevId)) {
      doc.head.appendChild(node.cloneNode(true));
    }
  }
}

function StylesFor({ win }: { win: Window }) {
  useEffect(() => syncStyles(win), [win]);
  return null;
}

/** A panel from a module that loads when first shown. */
function addon<T extends Record<string, unknown>>(load: () => Promise<T>, name: keyof T) {
  // A chunk that doesn't load draws what happened, not a blank page (batch 41 rc, lazyChunk).
  const Lazy = lazyChunk(load as () => Promise<Record<string, ComponentType>>, name as string) as ComponentType;
  return (p: IDockviewPanelProps) => (
    <Suspense fallback={<p className="muted" style={{ padding: 12, margin: 0 }}>Loading…</p>}>
      <Lazy />
      <StylesFor win={p.api.getWindow()} />
    </Suspense>
  );
}

/** Dock panels that belong to an add-on (ids as in `modules.ts`), keyed by panel id. */
export const ADDON_PANELS = {
  lab: addon(() => import("./bench/LabPanel.tsx"), "LabPanel"),
  faults: addon(() => import("./bench/FaultsPanel.tsx"), "FaultsPanel"),
  session: addon(() => import("./SessionMapPanel.tsx"), "SessionMapPanel"),
};
