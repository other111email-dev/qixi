/** The page's last error and the way to "Report a problem" (batch 43 a4). */
import { ERROR_TEXT_MAX } from "@zhinu/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { settingsCommands } from "./commands.ts";
import { settingsSection } from "./model.ts";
import { agoWords, lastError, noteCallError, noteError, reportAsk, windowWords } from "./problem.ts";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
});
afterEach(() => vi.unstubAllGlobals());

it("keeps one error, the last, within its bound, also over a reload", async () => {
  noteError(new TypeError("first"));
  expect(lastError()!.text).toMatch(/^TypeError: first\n/);
  noteError("No cell x", "cell.open");
  expect(lastError()).toMatchObject({ text: "No cell x", during: "cell.open" });
  expect(store.size).toBe(1);
  noteError("z".repeat(10 * ERROR_TEXT_MAX));
  expect(lastError()!.text.length).toBeLessThanOrEqual(ERROR_TEXT_MAX);
  noteError("No cell y");
  // A reload: the module starts empty and reads the tab's storage; without it there is simply no error.
  vi.resetModules();
  const fresh = await import("./problem.ts");
  expect(fresh.lastError()?.text).toBe("No cell y");
  store.set("qixi.last-error", "{broken");
  expect(fresh.lastError()).toBeUndefined();
  store.clear();
  expect(fresh.lastError()).toBeUndefined();
});

it("what the person may not do isn't a fault to report", () => {
  noteError("before");
  noteCallError("voice.status", "Only the owner of this Qixi can do that.", true);
  expect(lastError()!.text).toBe("before");
  noteCallError("cell.open", "No cell z", false);
  expect(lastError()).toMatchObject({ text: "No cell z", during: "cell.open" });
});

it("an error without its message in the stack (Firefox) keeps both", () => {
  noteError({ name: "TypeError", message: "x is undefined", stack: "draw@http://localhost/a.js:1:2" });
  expect(lastError()!.text).toBe("TypeError: x is undefined\ndraw@http://localhost/a.js:1:2");
});

it("'Report a problem' in find a command opens About and asks for the report once", () => {
  let opened = 0;
  const c = settingsCommands(() => opened++).find((x) => x.id === "settings.report")!;
  for (const w of ["bug", "crash", "issue"]) expect(c.words).toContain(w);
  c.run();
  expect(opened).toBe(1);
  expect(settingsSection.get().section).toBe("about");
  expect(reportAsk.take()).toBe(true);
  expect(reportAsk.take()).toBe(false);
});

it("says the window and the age in words", () => {
  expect(windowWords("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Electron/45.1.0 Safari/537.36")).toBe("Qixi window");
  expect(windowWords("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0")).toBe("Edge 140");
  expect(windowWords("Mozilla/5.0 (X11; Linux x86_64; rv:141.0) Gecko/20100101 Firefox/141.0")).toBe("Firefox 141");
  expect(windowWords("Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1")).toBe("Safari 19");
  expect([10_000, 60_000, 150_000, 3_700_000, 8_000_000].map(agoWords)).toEqual(["less than a minute ago", "a minute ago", "2 minutes ago", "an hour ago", "2 hours ago"]);
});
