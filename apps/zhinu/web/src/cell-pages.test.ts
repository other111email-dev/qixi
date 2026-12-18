/** The cell search's pages of other cells (batch 26 review 11): a failed read is retried, a later read refreshes. */
import type { PageEntry } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { refreshPages } from "./cell-pages.ts";

const page = (n: number) => ({ number: n, name: `p${n}`, path: `/${n}` }) as unknown as PageEntry;

describe("refreshPages", () => {
  it("retries a cell whose read failed, and reads again on the next open", async () => {
    const cache = new Map<string, PageEntry[]>();
    const inFlight = new Set<string>();
    let calls = 0;
    let pages = [page(1)];
    const read = async (id: string) => {
      calls++;
      if (calls === 1) throw new Error(`${id}: session busy`);
      return pages;
    };
    await refreshPages(["a"], read, cache, inFlight);
    expect(cache.has("a")).toBe(false);
    expect(inFlight.size).toBe(0);
    await refreshPages(["a"], read, cache, inFlight);
    expect(cache.get("a")).toHaveLength(1);
    // The cell gains a page: the next open sees it.
    pages = [page(1), page(2)];
    await refreshPages(["a"], read, cache, inFlight);
    expect(cache.get("a")).toHaveLength(2);
    expect(calls).toBe(3);
  });
  it("one read per cell at a time; a failure keeps the pages already known", async () => {
    const cache = new Map<string, PageEntry[]>([["a", [page(1)]]]);
    const inFlight = new Set<string>();
    let release!: () => void;
    let calls = 0;
    const slow = (id: string) => (calls++, new Promise<PageEntry[]>((_, no) => (release = () => no(new Error(id)))));
    const first = refreshPages(["a"], slow, cache, inFlight);
    await refreshPages(["a"], slow, cache, inFlight);
    expect(calls).toBe(1);
    release();
    await first;
    expect(cache.get("a")).toHaveLength(1);
  });
});
