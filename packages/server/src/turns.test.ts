/** Waiting work shared between people (Niulang 0253): whoever had no turn for longest is next, one person's own work stays in order, and nothing is kept once nothing waits. */
import { describe, expect, it } from "vitest";
import { asPerson, TurnOrder, Turns, whose } from "./turns.ts";

const tick = () => new Promise((r) => setTimeout(r, 1));

describe("taking turns", () => {
  it("one person's many wait behind another's one; each person's own keep their order", async () => {
    const t = new Turns(), did: string[] = [], job = (who: string, n: number) => asPerson(who, () => t.run(async () => { did.push(`${whose()}${n}`); await tick(); }));
    const all = [1, 2, 3, 4].map((n) => job("Ann", n));
    await tick();
    all.push(job("Bo", 1), job("Bo", 2), job("Cy", 1));
    await Promise.all(all);
    // Ann's second may have begun before the others asked; from then on they come first, and nobody comes twice while another waits.
    expect(did.filter((x) => x.startsWith("Ann"))).toEqual(["Ann1", "Ann2", "Ann3", "Ann4"]);
    expect(did.filter((x) => x.startsWith("Bo"))).toEqual(["Bo1", "Bo2"]);
    expect(did.slice(-1)).toEqual(["Ann4"]);
    expect(did.indexOf("Cy1")).toBeLessThan(did.indexOf("Bo2"));
  });

  it("someone who asks one at a time doesn't pass a person already waiting again and again", () => {
    const o = new TurnOrder<string>();
    o.push("Ann", "a1"); o.push("Ann", "a2"); o.push("Bo", "b1");
    const got = [o.shift()!.item, o.shift()!.item];
    o.push("Bo", "b2");
    got.push(o.shift()!.item, o.shift()!.item);
    expect(got).toEqual(["a1", "b1", "a2", "b2"]);
  });

  it("at most so many at once, and so many of one person's, who leaves the last place for another; a failure gives its place back", async () => {
    const t = new Turns({ at: 3, each: 2 });
    let now = 0, most = 0, ann = 0, mostAnn = 0;
    const job = (who: string, fail = false) => t.run(async () => {
      most = Math.max(most, ++now);
      if (who === "Ann") mostAnn = Math.max(mostAnn, ++ann);
      await tick();
      now--;
      if (who === "Ann") ann--;
      if (fail) throw new Error("no");
    }, who);
    const anns = Promise.allSettled([1, 2, 3, 4, 5, 6].map((n) => job("Ann", n % 2 === 0)));
    expect(now).toBe(2);
    const bo = job("Bo");
    expect(now).toBe(3); // at once, though four of Ann's wait
    await bo;
    expect((await anns).filter((r) => r.status === "rejected")).toHaveLength(3);
    expect([most, mostAnn, t.waiting]).toEqual([3, 2, 0]);
  });

  it("who had a turn is remembered only while something waits", () => {
    const o = new TurnOrder<number>();
    for (let i = 0; i < 1000; i++) o.push(`p${i}`, i);
    while (o.shift());
    expect(o.remembered).toBe(1000);
    o.rest();
    expect(o.remembered).toBe(0);
  });
});
