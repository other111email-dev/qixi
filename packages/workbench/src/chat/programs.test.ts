import { expect, it } from "vitest";
import { behind } from "./programs.ts";
it("the list is behind while a computer that answers isn't in it (Q0370)", () => {
  const mine = (...ids: string[]) => ({ connect: { computers: ids.map((id) => ({ id })) } }) as never, l = (...ids: string[]) => ids.map((id) => ({ id })) as never;
  expect([behind(mine("a", "b"), l("a")), behind(mine("a"), l("a", "old")), behind(mine("a"), undefined), behind(undefined, l())]).toEqual([true, false, false, false]);
});
