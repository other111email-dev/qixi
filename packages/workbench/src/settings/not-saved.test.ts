/** Settings that couldn't be saved are said until they are (batch 47 item 7). */
import { beforeEach, expect, it } from "vitest";
import { hideNotSaved, notSaved, savingPrefs } from "./not-saved.ts";

const no = (m = "The disk is full") => Promise.reject(new Error(m));
beforeEach(hideNotSaved);

it("says what and why, and stops when the same thing is saved, not another", async () => {
  expect(await savingPrefs({ dockLayouts: {} }, no())).toBeUndefined();
  expect(notSaved()).toMatch(/^Not saved: the window layout\. The disk is full\. /);
  await savingPrefs({ keymap: {} }, no());
  await savingPrefs({ keymaps: {} }, no());
  expect(notSaved()).toMatch(/^Not saved: the window layout, your keys\. /);
  expect(await savingPrefs({ toolbar: true }, Promise.resolve("ok"))).toBe("ok");
  expect(notSaved()).toMatch(/the window layout/);
  await savingPrefs({ dockLayouts: {} }, Promise.resolve());
  expect(notSaved()).toMatch(/^Not saved: your keys\. /);
  await savingPrefs({ keymap: {}, keymaps: {} }, Promise.resolve());
  expect(notSaved()).toBeUndefined();
});

it("what the page notes for itself isn't said", async () => {
  await savingPrefs({ recent: {} }, no());
  expect(notSaved()).toBeUndefined();
  await savingPrefs({ recent: {}, somethingNew: 1 }, no());
  expect(notSaved()).toMatch(/^Not saved: your settings\. /);
});
