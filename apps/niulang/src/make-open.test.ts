/** What the card shows of "Can it be made?" while a choice is being kept (batch 46 item 1). */
import { beforeEach, describe, expect, it } from "vitest";
import { askNow, saves } from "./make-open.ts";

const choose = (item: string) => { saves.waiting++; saves.made++; saves.item = item; };
describe("an answer of make.get", () => {
  beforeEach(() => Object.assign(saves, { waiting: 0, item: "", made: 0 }));
  it("is shown when nothing was chosen since it was asked", () => {
    expect(askNow("a")()).toBe(true);
  });
  it("is not shown when asked before a choice, though that is kept by the time it comes", () => {
    const current = askNow("a");
    choose("a");
    expect(current()).toBe(false);
    saves.waiting--;
    expect(current()).toBe(false);
  });
  it("is not shown when asked while a choice was on its way; asked after it, it is", () => {
    choose("a");
    const current = askNow("a");
    saves.waiting--;
    expect(current()).toBe(false);
    expect(askNow("a")()).toBe(true);
  });
});
