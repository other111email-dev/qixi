/** Errors in words a person can use (batch 47 item 7). */
import { SessionError } from "@zhinu/core";
import { expect, it } from "vitest";
import { CODE_DIDNT_LOAD, MAYBE_DONE, NO_CONNECTION, plainError } from "./plain-error.ts";

it("code that didn't load, in each browser's words, asks for a reload", () => {
  for (const m of ["Failed to fetch dynamically imported module: http://x/assets/tools-abc.js", "error loading dynamically imported module: http://x/a.js", "Importing a module script failed.", "Unable to preload CSS for /assets/a.css"])
    expect(plainError(new TypeError(m)), m).toBe(CODE_DIDNT_LOAD);
  expect(CODE_DIDNT_LOAD).toMatch(/reload the page/);
});

it("nobody there: no connection; the server's own words stay", () => {
  for (const m of ["Failed to fetch", "NetworkError when attempting to fetch resource.", "Load failed"]) expect(plainError(new TypeError(m)), m).toBe(NO_CONNECTION);
  expect(plainError(new Error("The disk is full"))).toBe("The disk is full");
  expect(plainError("odd")).toBe("odd");
});

it("a line that went before the answer isn't called undone", () => {
  const never = new SessionError("Connection closed");
  never.notSent = true;
  expect(plainError(never)).toBe(NO_CONNECTION);
  expect(plainError(new SessionError("Connection closed"))).toBe(MAYBE_DONE);
});
