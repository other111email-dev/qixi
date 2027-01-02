/** Where a part's example circuit is copied to (Qixi Q0596). */
import { expect, it } from "vitest";
import { projectOf } from "./circuit-open.ts";

it("the page's project, else the one worked in last; a part's own circuit is in none", () => {
  const radio = { folder: "radio", title: "Radio" }, lamp = { folder: "lamp", title: "Lamp" };
  const designs = [{ id: "amp", project: radio }, { id: "driver", project: lamp }, { id: "qx-gain-example" }];
  expect(projectOf(designs, "amp", [{ id: "driver" }])).toEqual(radio);
  expect(projectOf(designs, "qx-gain-example", [{ id: "qx-gain-example" }, { id: "driver" }, { id: "amp" }])).toEqual(lamp);
  expect(projectOf(designs, undefined)).toBeUndefined();
});
