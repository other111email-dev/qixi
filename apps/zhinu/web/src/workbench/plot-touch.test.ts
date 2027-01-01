import { expect, it } from "vitest";
import { touchMove } from "./plot-touch.ts";

it("one finger moves, two zoom along the way they spread", () => {
  expect(touchMove([{ x: 10, y: 20 }], [{ x: 40, y: 15 }])).toEqual({ f: { x: 1, y: 1 }, at: { x: 10, y: 20 }, by: { x: 30, y: -5 } });
  const wide = touchMove([{ x: 100, y: 50 }, { x: 200, y: 60 }], [{ x: 50, y: 50 }, { x: 250, y: 60 }]);
  expect(wide).toEqual({ f: { x: 0.5, y: 1 }, at: { x: 150, y: 55 }, by: { x: 0, y: 0 } });
  expect(touchMove([{ x: 100, y: 0 }, { x: 100, y: 100 }], [{ x: 100, y: 25 }, { x: 100, y: 75 }]).f).toEqual({ x: 1, y: 2 });
  const both = touchMove([{ x: 0, y: 0 }, { x: 100, y: 100 }], [{ x: 0, y: 0 }, { x: 200, y: 200 }]);
  expect(both.f).toEqual({ x: 0.5, y: 0.5 });
  expect(both.by).toEqual({ x: 50, y: 50 });
});
it("fingers that meet don't blow the range up", () => {
  expect(touchMove([{ x: 0, y: 0 }, { x: 300, y: 0 }], [{ x: 150, y: 0 }, { x: 150, y: 0 }]).f.x).toBe(20);
});
