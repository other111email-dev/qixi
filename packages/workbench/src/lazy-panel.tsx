/**
 * Panels whose code loads when they first open (batch 41 p2, F20): `lazyPanel(() => import("./X.tsx"), "X")` is a
 * component that draws "Loading…" until X's chunk is there (from the page's own server, offline: D0009), then X.
 * The first screen then carries only what it draws. A panel opened again draws at once (the module is kept).
 *
 * **A chunk that doesn't come** (batch 41 rc): the server was updated while the page was open (its chunks have new
 * names; the old ones are gone), the server stopped, or the network dropped. React's own `lazy` then throws, and
 * with no error boundary above it the whole page goes blank. Here the window draws what happened instead, with
 * "Try again" (asks for the chunk again) and "Reload page" (an updated server's page names its new chunks); the rest
 * of the page stays as it was. `lazyChunk` is the same for a component under the caller's own `Suspense`.
 */
import { type ComponentType, lazy, Suspense, useEffect, useReducer } from "react";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyComponent = ComponentType<any>;
type ComponentKey<M> = { [k in keyof M]: M[k] extends AnyComponent ? k : never }[keyof M];

/** What a window shows when its code didn't load (shared styles: `.panel-loading`, `.mini`). */
export function ChunkFailed({ what, error, retry }: { what: string; error: unknown; retry: () => void }) {
  const why = error instanceof Error ? error.message : String(error);
  return (
    <div className="panel-loading" role="alert" data-testid="chunk-failed" data-what={what}>
      <p className="muted">This window's code didn't load ({why}). If Qixi was updated while this page was open, reload the page.</p>
      <button type="button" className="mini" onClick={retry}>Try again</button>{" "}
      <button type="button" className="mini" onClick={() => location.reload()}>Reload page</button>
    </div>
  );
}

/**
 * `React.lazy` for one named export, which never throws when the chunk doesn't load: it draws `ChunkFailed` in its
 * place, and "Try again" asks for the chunk again. Suspends to the caller's `Suspense` while loading.
 */
export function lazyChunk<M, K extends ComponentKey<M>>(load: () => Promise<M>, name: K) {
  type P = M[K] extends ComponentType<infer Q> ? Q : never;
  const subs = new Set<() => void>();
  const retry = () => {
    L = make();
    for (const f of [...subs]) f();
  };
  const make = () =>
    lazy(async (): Promise<{ default: ComponentType<P> }> => {
      try {
        const C = (await load())[name] as unknown as ComponentType<P> | undefined;
        if (!C) throw new Error(`${String(name)} is not in its module`);
        return { default: C };
      } catch (error) {
        return { default: () => <ChunkFailed what={String(name)} error={error} retry={retry} /> };
      }
    });
  let L = make();
  function LazyChunk(props: P) {
    const [, redraw] = useReducer((n: number) => n + 1, 0);
    useEffect(() => {
      subs.add(redraw);
      return () => void subs.delete(redraw);
    }, []);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return <L {...(props as any)} />;
  }
  LazyChunk.displayName = `Lazy(${String(name)})`;
  return LazyChunk;
}

export function lazyPanel<M, K extends ComponentKey<M>>(load: () => Promise<M>, name: K, fallback: React.ReactNode = <div className="panel-loading muted">Loading…</div>) {
  type P = M[K] extends ComponentType<infer Q> ? Q : never;
  const L = lazyChunk(load, name) as unknown as ComponentType<P>;
  function LazyPanel(props: P) {
    return (
      <Suspense fallback={fallback}>
        {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
        <L {...(props as any)} />
      </Suspense>
    );
  }
  LazyPanel.displayName = `Lazy(${String(name)})`;
  /** Starts loading the chunk without drawing (e.g. on hover of the button that opens it). */
  LazyPanel.preload = () => void load().catch(() => undefined);
  return LazyPanel;
}
