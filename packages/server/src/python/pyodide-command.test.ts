// The Pyodide host's command inside the desktop app (batch 40 c2): Qixi's Electron runs it as Node, never as a second Qixi.
import { afterEach, expect, it } from "vitest";
import { pyodideCommand } from "./runner.ts";

const had = Object.getOwnPropertyDescriptor(process.versions, "electron");
afterEach(() => {
  if (had) Object.defineProperty(process.versions, "electron", had);
  else delete (process.versions as Record<string, string | undefined>).electron;
});

it("adds ELECTRON_RUN_AS_NODE only on Electron, whatever the containment", () => {
  expect(JSON.stringify(pyodideCommand("/p", "/c", 512, "none"))).not.toContain("ELECTRON_RUN_AS_NODE");
  Object.defineProperty(process.versions, "electron", { value: "45.1.0", configurable: true, enumerable: true });
  for (const how of ["none", "unshare"] as const) {
    const c = pyodideCommand("/p", "/c", 512, how);
    expect(c.env?.ELECTRON_RUN_AS_NODE).toBe("1");
    expect([c.cmd, ...c.args]).toContain("--permission");
  }
});
