/**
 * A window whose code doesn't load draws what happened instead of throwing (batch 41 rc): React's own `lazy` throws
 * to the nearest error boundary, and there is none, so the whole page went blank.
 */
import { createElement } from "react";
import { prerender } from "react-dom/static";
import { describe, expect, it } from "vitest";
import { lazyChunk, lazyPanel } from "./lazy-panel.tsx";

async function html(el: React.ReactElement): Promise<string> {
  const { prelude } = await prerender(el);
  return await new Response(prelude).text();
}

const Hello = ({ who }: { who: string }) => createElement("p", null, `hello ${who}`);

describe("lazyPanel / lazyChunk", () => {
  it("draws the window once its chunk is there", async () => {
    const P = lazyPanel(async () => ({ Hello }), "Hello");
    expect(await html(createElement(P, { who: "Ben" }))).toContain("hello Ben");
  });

  it("a chunk that doesn't load draws what happened, with Try again and Reload page", async () => {
    const P = lazyPanel(async (): Promise<{ Hello: typeof Hello }> => { throw new TypeError("Failed to fetch dynamically imported module: /assets/Hello-abc.js"); }, "Hello");
    const out = await html(createElement(P, { who: "Ben" }));
    expect(out).toContain('data-testid="chunk-failed"');
    expect(out).toContain("Failed to fetch dynamically imported module");
    expect(out).toContain("Try again");
    expect(out).toContain("Reload page");
    expect(out).not.toContain("hello");
  });

  it("an export missing from its module is a failure too, not a crash", async () => {
    const C = lazyChunk(async () => ({}) as { Hello: typeof Hello }, "Hello");
    expect(await html(createElement(C, { who: "Ben" }))).toContain("Hello is not in its module");
  });

  it("preload never leaves an unhandled rejection", async () => {
    const P = lazyPanel(async (): Promise<{ Hello: typeof Hello }> => { throw new Error("offline"); }, "Hello");
    let unhandled = false;
    const on = () => { unhandled = true; };
    // The test runs in Node; the package has no Node types (it is browser code).
    const proc = (globalThis as unknown as { process: { on(e: string, f: () => void): void; off(e: string, f: () => void): void } }).process;
    proc.on("unhandledRejection", on);
    P.preload();
    await new Promise((r) => setTimeout(r, 20));
    proc.off("unhandledRejection", on);
    expect(unhandled).toBe(false);
  });
});
