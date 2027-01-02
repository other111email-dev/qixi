import { expect, it, vi } from "vitest";

// Each test loads the modules anew; on a slow machine, the first time, that alone takes over the usual 5 s, and the late one then runs into the next.
vi.setConfig({ testTimeout: 30_000 });

const kept = new Map<string, string>();
vi.stubGlobal("sessionStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
vi.stubGlobal("localStorage", { getItem: () => "files" }); // what an earlier version remembered for good

it("a page starts on the Workspace, whatever was used before; the tab picked is kept when the page loads itself again", async () => {
  const first = (await import("./files-window.tsx")).filesWindow;
  expect(first.get()).toBe("workspace");
  first.set("files");
  expect(first.get()).toBe("files");
  vi.resetModules();
  const again = (await import("./files-window.tsx")).filesWindow;
  expect(again.get()).toBe("files");
  kept.clear();
  vi.resetModules();
  expect((await import("./files-window.tsx")).filesWindow.get()).toBe("workspace");
});
