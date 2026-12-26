import { expect, it, vi } from "vitest";

const kept = new Map<string, string>();
vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
const { filesWindow } = await import("./files-window.tsx");

it("a tab shown for now isn't remembered; one the person picks is", () => {
  filesWindow.show("workspace");
  expect([filesWindow.get(), filesWindow.remembered()]).toEqual(["workspace", false]);
  filesWindow.show(undefined);
  expect([filesWindow.get(), filesWindow.remembered()]).toEqual(["files", false]);
  filesWindow.show("workspace");
  filesWindow.set("files");
  expect([filesWindow.get(), filesWindow.remembered()]).toEqual(["files", true]);
  filesWindow.show(undefined);
  expect(filesWindow.get()).toBe("files");
});
