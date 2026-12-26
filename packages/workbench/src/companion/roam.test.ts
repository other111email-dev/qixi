/** How Zhinü roams the app (D0147), with a fake clock and made-up windows. */
import { describe, expect, it } from "vitest";
import { at, besideOf, clearLedges, clearOf, clearSpot, covers, type Ctx, crossing, cutLedges, DODGE, type Rect, SIZE, DODGE_REST, homeOf, SETTLE, SETTLE_MOST, settling, type Place, poke, type Roam, start, step, VISIT } from "./roam.ts";

const main: Place = { id: "main", w: 1280, h: 800, screenX: 0, screenY: 0, ledges: [{ x0: 0, x1: 1280, y: 794 }, { x0: 230, x1: 910, y: 95 }], home: { x: 850, y: 783 } };
const pop: Place = { id: "popout-1", w: 900, h: 600, screenX: 1300, screenY: 100, ledges: [{ x0: 0, x1: 900, y: 590 }] };
const T0 = 1_000_000;

/** Run for `ms` in 40 ms frames. */
function run(r: Roam, from: number, ms: number, c: Ctx): { r: Roam; now: number; acts: Set<string> } {
  const acts = new Set<string>();
  let now = from;
  for (let t = 0; t < ms; t += 40) {
    now = from + t;
    r = step(r, now, 40, c);
    acts.add(r.act.k);
  }
  return { r, now, acts };
}

const ctx = (over: Partial<Ctx> = {}): Ctx => ({ places: [main], mode: "wander", roam: true, motion: true, ...over });

describe("roaming", () => {
  it("starts at her corner and wanders: walks, hops, flies, stays on ledges", () => {
    const r0 = start([main], T0);
    expect({ x: r0.x, y: r0.y }).toEqual(homeOf(main));
    const { r, acts } = run(r0, T0, 120_000, ctx());
    expect(acts.has("walk")).toBe(true);
    expect(acts.has("fly") || acts.has("hop")).toBe(true);
    // Inside the window.
    expect(r.x).toBeGreaterThanOrEqual(20);
    expect(r.x).toBeLessThanOrEqual(1260);
  });

  it("is the same walk for the same seed (seeded, no Math.random)", () => {
    const a = run(start([main], T0), T0, 30_000, ctx()).r, b = run(start([main], T0), T0, 30_000, ctx()).r;
    expect([a.x, a.y, a.act.k]).toEqual([b.x, b.y, b.act.k]);
  });

  it("stays home when wandering is off", () => {
    const { acts, r } = run(start([main], T0), T0, 60_000, ctx({ roam: false }));
    expect(acts.has("walk") || acts.has("hop")).toBe(false);
    expect({ x: r.x, y: r.y }).toEqual(homeOf(main));
  });

  it("goes to what's pointed at, stands beside it facing it, and leaves after a while", () => {
    const goal = { win: "main", key: "hl-1", rect: { x: 400, y: 300, w: 60, h: 30 } };
    let { r, now } = run(start([main], T0), T0, 6000, ctx({ goal }));
    expect(r.act).toMatchObject({ k: "point", key: "hl-1" });
    const b = besideOf(goal.rect, main);
    expect({ x: r.x, y: r.y }).toEqual(b.at);
    expect(r.x).toBeGreaterThan(goal.rect.x + goal.rect.w); // beside, not on it
    // The view pans: she keeps beside it.
    const moved = { ...goal, rect: { ...goal.rect, x: 500 } };
    r = step(r, now + 40, 40, ctx({ goal: moved }));
    expect(r.x).toBe(besideOf(moved.rect, main).at.x);
    // After VISIT she's free again, even though it's still highlighted.
    ({ r } = run(r, now, VISIT + 3000, ctx({ goal: moved })));
    expect(r.act.k).not.toBe("point");
  });

  it("stays by a walkthrough step as long as it shows", () => {
    const goal = { win: "main", key: "walk:w:0", rect: { x: 400, y: 300, w: 60, h: 30 } };
    const { r } = run(start([main], T0), T0, VISIT + 10_000, ctx({ goal, goalSticky: true }));
    expect(r.act).toMatchObject({ k: "point", key: "walk:w:0" });
  });

  it("a click: a spin, livelier for a while, then back to what she was pointing at", () => {
    const goal = { win: "main", key: "hl-2", rect: { x: 400, y: 300, w: 60, h: 30 } };
    let { r, now } = run(start([main], T0), T0, 5000, ctx({ goal }));
    r = poke(r, now);
    expect(r.act.k).toBe("spin");
    expect(r.lively).toBeGreaterThan(now);
    expect(at(r, now + 350).y).toBeLessThan(r.y); // up in the air mid-spin
    ({ r } = run(r, now, 2000, ctx({ goal })));
    expect(r.act).toMatchObject({ k: "point", key: "hl-2" });
  });

  it("steps out of the way of a drag nearby", () => {
    let r = start([main], T0);
    r = step(r, T0 + 40, 40, ctx({ dodge: { win: "main", p: { x: r.x - 20, y: r.y - 30 } } }));
    expect(r.act.k).toBe("fly");
    const { r: after } = run(r, T0 + 40, 3000, ctx());
    expect(Math.abs(after.x - homeOf(main).x)).toBeGreaterThan(100);
  });

  it("steps aside from a moving cursor nearby, then lets it come for a while so it can catch her (Ben: \"Step aside near cursor\")", () => {
    let r = start([main], T0);
    const near = (q: Roam, now: number) => { const p = at(q, now); return { win: "main", p: { x: p.x - 20, y: p.y - 30 } }; };
    r = step(r, T0 + 40, 40, ctx({ cursor: near(r, T0 + 40) }));
    expect(r.act.k).toBe("fly");
    expect(r.dodged).toBe(T0 + 40);
    // Resting from dodging: the cursor on her again doesn't send her off.
    let { r: landed, now } = run(r, T0 + 40, 1500, ctx());
    const stay = step(landed, now + 40, 40, ctx({ cursor: near(landed, now + 40) }));
    expect(stay.dodged).toBe(T0 + 40);
    // After the rest, a cursor coming close moves her again (once she isn't mid-flight).
    ({ r: landed, now } = run(stay, now + 40, DODGE_REST, ctx({ roam: false })));
    const again = step(landed, now + 40, 40, ctx({ roam: false, cursor: near(landed, now + 40) }));
    expect(again.dodged).toBe(now + 40);
    expect(again.act.k).toBe("fly");
  });

  it("holds still while the pointer rests on her, so it can click her; free again once it leaves", () => {
    let { r, now } = run(start([main], T0), T0, 5000, ctx());
    // Wherever she is, once any hop in the air has landed she stands, for as long as she's held.
    const held = run(r, now, 20_000, ctx({ held: true }));
    const still = run(held.r, held.now, 10_000, ctx({ held: true }));
    expect(still.acts).toEqual(new Set(["stand"]));
    expect([still.r.x, still.r.y]).toEqual([held.r.x, held.r.y]);
    ({ r, now } = still);
    expect(run(r, now, 60_000, ctx()).acts.size).toBeGreaterThan(1);
  });

  it("never stands inside a card people read: on its top edge, or under it when there's no room above (D0195)", () => {
    // The walkthrough card along the schematic's bottom, the proposals card along its top.
    const walk = { x: 380, y: 640, w: 520, h: 140 }, proposals = { x: 400, y: 20, w: 480, h: 40 };
    const place: Place = { ...main, avoid: [walk, proposals] };
    const inside = (p: { x: number; y: number }, a: typeof walk) => p.x + SIZE.w / 2 > a.x && p.x - SIZE.w / 2 < a.x + a.w && p.y > a.y && p.y - SIZE.h < a.y + a.h;
    // A part just above the walkthrough card's text: beside it would be inside the card; she's on its top edge.
    const part = { x: 560, y: 650, w: 60, h: 40 };
    const b = besideOf(part, place);
    expect(inside(b.at, walk)).toBe(false);
    expect(b.at.y).toBe(walk.y);
    // Without the card she'd have stood in it (the bug: "she's in the way of walkthrough text").
    expect(inside(besideOf(part, main).at, walk)).toBe(true);
    // Near the top there's no room above the proposals card: just under it.
    const top = clearOf({ x: 600, y: 80 }, place);
    expect(inside(top, proposals)).toBe(false);
    expect(top.y).toBe(proposals.y + proposals.h + SIZE.h);
    // A spot clear of every card stays as it is; a stand the step gives is cleared too.
    expect(clearOf({ x: 100, y: 400 }, place)).toEqual({ x: 100, y: 400 });
    expect(inside(besideOf(part, place, { x: 600, y: 700 }).at, walk)).toBe(false);
    // Pointing at it with the card up: she ends on the card's edge, not in it.
    const goal = { win: "main", key: "walk:w:0", rect: part };
    const { r } = run(start([place], T0), T0, 6000, ctx({ places: [place], goal, goalSticky: true }));
    expect(r.act).toMatchObject({ k: "point" });
    expect(inside(r, walk)).toBe(false);
  });

  it("ledges skip the stretches under text boxes and buttons, and keep the rest (Ben: \"yes please\")", () => {
    const ledge = { x0: 900, x1: 1270, y: 794 };
    // The chat's input bar: a text box and a Send button just above the ledge.
    const box = { x: 930, y: 740, w: 200, h: 44 }, send = { x: 1200, y: 740, w: 58, h: 44 };
    const cut = cutLedges([ledge, { x0: 0, x1: 880, y: 794 }], [box, send]);
    // Nothing left where her body (SIZE.w wide) would cover the box or Send; the schematic's bottom edge stays whole.
    for (const l of cut) for (const c of [box, send]) if (l.y === 794) expect(l.x1 <= c.x - SIZE.w / 2 || l.x0 >= c.x + c.w + SIZE.w / 2).toBe(true);
    expect(cut).toContainEqual({ x0: 0, x1: 880, y: 794 });
    // A button far above (a toolbar) or below the ledge cuts nothing.
    expect(cutLedges([ledge], [{ x: 1000, y: 100, w: 60, h: 30 }, { x: 1000, y: 796, w: 60, h: 30 }])).toEqual([ledge]);
    // Her corner moves off a cut stretch to the nearest spot she can stand on.
    const h = homeOf({ ...main, home: { x: 1229, y: 794 }, ledges: cut });
    expect(cut.some((l) => l.y === h.y && h.x >= l.x0 && h.x <= l.x1)).toBe(true);
    // She wanders only on what's left.
    const place = { ...main, ledges: cut };
    const { r } = run(start([place], T0), T0, 120_000, ctx({ places: [place] }));
    expect(cut.some((l) => r.x >= l.x0 - 1 && r.x <= l.x1 + 1)).toBe(true);
  });

  it("when the ledge under her moves a little (the chat's box grew), she goes onto it at once, not after her stand", () => {
    // First frame: the chat's input row's top at 753, a ledge there; she stands on it for 3 s.
    const before: Place = { ...main, home: undefined, ledges: [{ x0: 924, x1: 1262, y: 753 }] };
    const r0 = start([before], T0);
    expect(r0.y).toBe(753);
    expect(r0.act.k).toBe("stand");
    // The box grew to two lines: the row's top is 733 now. Within the next half second she is on the new ledge.
    const after: Place = { ...before, ledges: [{ x0: 924, x1: 1262, y: 733 }] };
    const { r } = run(r0, T0 + 40, 1500, ctx({ places: [after] }));
    expect(r.y).toBe(733);
    // A stand far from any ledge (beside something pointed at) plays out as before.
    const away = { ...r0, y: 400, act: { k: "stand" as const, until: T0 + 3000 } };
    expect(step(away, T0 + 40, 40, ctx({ places: [after] })).act.k).toBe("stand");
  });

  it("a cursor far away doesn't move her", () => {
    const r = start([main], T0);
    expect(step(r, T0 + 40, 40, ctx({ cursor: { win: "main", p: { x: r.x - 400, y: r.y - 300 } } })).act.k).not.toBe("fly");
  });

  it("travels into a popped-out window: out of one edge, in at the other's", () => {
    const x = crossing(main, pop, 500);
    expect(x.out.x).toBeGreaterThan(main.w); // the pop-out is to the right
    expect(x.in.x).toBeLessThan(0);
    expect(x.in.y).toBe(400); // same height on the screen
    const goal = { win: "popout-1", key: "hl-3", rect: { x: 300, y: 200, w: 40, h: 40 } };
    const { r } = run(start([main, pop], T0), T0, 8000, ctx({ places: [main, pop], goal }));
    expect(r.win).toBe("popout-1");
    expect(r.act).toMatchObject({ k: "point", key: "hl-3" });
  });

  it("back to the main window when hers closes", () => {
    const r = { ...start([main, pop], T0), win: "popout-1" };
    expect(step(r, T0 + 40, 40, ctx()).win).toBe("main");
  });

  it("rests (asleep, on a break, weaving) where she is, on a ledge", () => {
    const { r } = run(start([main], T0), T0, 3000, ctx({ mode: "rest" }));
    expect(r.act.k).toBe("rest");
  });

  it("reduced motion: she appears where she's going, no flying in between", () => {
    const goal = { win: "main", key: "hl-4", rect: { x: 400, y: 300, w: 60, h: 30 } };
    const { r } = run(start([main], T0), T0, 200, ctx({ goal, motion: false }));
    expect(r.act).toMatchObject({ k: "point", key: "hl-4" });
  });
});

describe("standing spots", () => {
  it("takes the view's free spot beside the thing, facing it", () => {
    const goal = { win: "main", key: "hl-5", rect: { x: 400, y: 300, w: 60, h: 30 }, stand: { x: 430, y: 420 } };
    const { r } = run(start([main], T0), T0, 6000, ctx({ goal }));
    expect({ x: r.x, y: r.y }).toEqual({ x: 430, y: 420 });
    expect(besideOf(goal.rect, main, { x: 300, y: 420 }).face).toBe(1);
  });
});

describe("the pointer on her bubble or settings (batch 47 item 7)", () => {
  const goal = { win: "main", key: "hl-1", rect: { x: 400, y: 300, w: 60, h: 30 } };

  it("she neither steps aside from it nor leaves for what is pointed at, until it is gone", () => {
    const r0: Roam = { ...start([main], T0), x: 600, y: 794 };
    // Coming up from her to a button above her head: well within DODGE.
    const cursor = { win: "main", p: { x: 620, y: 794 - SIZE.h - 5 } };
    expect(step(r0, T0 + 40, 40, ctx({ cursor })).act.k).toBe("fly"); // without it
    const { r, now } = run(r0, T0, 20_000, ctx({ cursor, goal, staying: true }));
    expect([r.x, r.y, r.act.k]).toEqual([600, 794, "stand"]);
    expect(run(r, now, 8000, ctx({ goal })).r.act).toMatchObject({ k: "point", key: "hl-1" });
  });

  it("a reaction or a flight ends first; beside what is pointed at she goes on pointing", () => {
    const there = run(start([main], T0), T0, 6000, ctx({ goal }));
    const poked = poke(there.r, there.now, true);
    expect(poked.act.k).toBe("spin");
    const after = run(poked, there.now, 6000, ctx({ goal, staying: true })).r;
    expect(after.act).toMatchObject({ k: "point", key: "hl-1" });
    const flying = step(start([main], T0), T0 + 40, 40, ctx({ goal }));
    expect(flying.act.k).toBe("fly");
    const to = (flying.act as Extract<Roam["act"], { k: "fly" }>).to;
    const landed = run(flying, T0 + 40, 10_000, ctx({ goal, staying: true })).r;
    expect([landed.x, landed.y, landed.act.k]).toEqual([to.x, to.y, "stand"]);
  });
});

describe("keeping clear of controls and words (batch 45 K)", () => {
  /** A place as Companion.tsx makes it: its ledges cut around what's blocked. */
  const placeWith = (blocked: Rect[], ledges = main.ledges): Place => ({ ...main, ledges: cutLedges(ledges, blocked), blocked });
  // Niulang's wired-up view: the run's slider and its clock along the bottom, to the window's right.
  const slider = { x: 500, y: 765, w: 700, h: 18 }, clock = { x: 1210, y: 765, w: 60, h: 18 };

  it("stands, walks and lands only where she covers nothing, for minutes, with the pointer chasing her", () => {
    const place = placeWith([slider, clock]);
    let r = start([place], T0);
    for (let t = 0; t < 300_000; t += 40) {
      const p = at(r, T0 + t);
      const cursor = t % 5000 < 400 ? { win: "main", p: { x: p.x - 30, y: p.y - 30 } } : undefined;
      r = step(r, T0 + t, 40, ctx({ places: [place], cursor }));
      if (r.act.k === "stand" || r.act.k === "walk") expect(covers(r, place), `${r.act.k} at ${r.x},${r.y}`).toBe(false);
    }
  });

  it("moves off a control or words that come up under her, asleep too", () => {
    for (const mode of ["wander", "rest"] as const) {
      const { r, now } = run(start([main], T0), T0, 4000, ctx({ mode, roam: false }));
      const words = { x: r.x - 60, y: r.y - 20, w: 120, h: 16 }, place = placeWith([words]);
      const after = run(r, now, 6000, ctx({ mode, roam: false, places: [place] })).r;
      expect(covers(r, place)).toBe(true);
      expect(covers(after, place), mode).toBe(false);
      expect(place.ledges.some((l) => l.y === after.y && after.x >= l.x0 && after.x <= l.x1)).toBe(true);
    }
  });

  it("steps aside to a clear spot away from the pointer, not onto the next button", () => {
    // Buttons 190 px to either side of her, where she used to land.
    const place = placeWith([{ x: 420, y: 760, w: 40, h: 24 }, { x: 800, y: 760, w: 40, h: 24 }], [{ x0: 0, x1: 1280, y: 794 }]);
    const r0: Roam = { ...start([place], T0), x: 630, y: 794 };
    const cursor = { win: "main", p: { x: 620, y: 750 } };
    const r = step(r0, T0 + 40, 40, ctx({ places: [place], cursor }));
    expect(r.act.k).toBe("fly");
    const to = (r.act as Extract<Roam["act"], { k: "fly" }>).to;
    expect(covers(to, place)).toBe(false);
    expect(Math.hypot(to.x - cursor.p.x, to.y - SIZE.h / 2 - cursor.p.y)).toBeGreaterThan(DODGE);
  });

  it("gives way at once to the pointer while she covers something with nowhere to go, even just after stepping aside", () => {
    const full: Place = { ...main, ledges: [{ x0: 0, x1: 1280, y: 798 }], blocked: [{ x: 0, y: 0, w: 1280, h: 800 }] };
    expect(clearSpot(full, { x: 600, y: 798 })).toBeUndefined();
    const r0: Roam = { ...start([full], T0), x: 600, y: 798, dodged: T0 };
    const c = ctx({ places: [full], cursor: { win: "main", p: { x: 590, y: 770 } }, held: true });
    expect(step(r0, T0 + 40, 40, c).act.k).toBe("fly");
  });

  it("points at something from a side where she covers no words; from the usual side when every side has some", () => {
    const g = { x: 400, y: 300, w: 60, h: 30 }, right = { x: 465, y: 290, w: 200, h: 20 };
    const b = besideOf(g, placeWith([right]));
    expect(b.at.x).toBeLessThan(g.x);
    expect(b.face).toBe(1);
    expect(besideOf(g, placeWith([{ x: 0, y: 0, w: 1280, h: 800 }])).at).toEqual(besideOf(g, main).at);
  });

  it("finds the lowest clear stretch of a window whose bottom is full, or none", () => {
    const box = { x: 0, y: 40, w: 600, h: 760 };
    const [l] = clearLedges(box, [{ x: 0, y: 600, w: 600, h: 200 }]);
    expect(l!.y).toBeLessThanOrEqual(600);
    expect(l!.y).toBeGreaterThan(570);
    expect(clearLedges(box, [box])).toEqual([]);
  });
});

describe("she comes once the page holds still (batch 50)", () => {
  const page = (y: number, home?: { x: number; y: number }): Place[] => [{ id: "main", w: 1280, h: 800, screenX: 0, screenY: 0, ledges: [{ x0: 940, x1: 1260, y }], ...(home ? { home } : {}) }];
  it("not while windows come and the message box grows; each change starts the wait again", () => {
    let s = settling(undefined, page(704), 0);
    expect(s.settled).toBe(false);
    s = settling(s, page(704), 500);
    expect(s.settled).toBe(false);
    s = settling(s, page(684), 600); // the box is two lines now
    s = settling(s, page(684, { x: 845, y: 784 }), 900); // the schematic is there
    expect(settling(s, page(684, { x: 845, y: 784 }), 900 + SETTLE - 1).settled).toBe(false);
    expect(settling(s, page(684, { x: 845, y: 784 }), 900 + SETTLE).settled).toBe(true);
  });
  it("on a page that never holds still she comes anyway", () => {
    let s = settling(undefined, page(100), 0);
    for (let t = 100; t < SETTLE_MOST; t += 100) expect((s = settling(s, page(100 + t), t)).settled).toBe(false);
    expect(settling(s, page(9000), SETTLE_MOST).settled).toBe(true);
  });
});
