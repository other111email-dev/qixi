import { expect, it } from "vitest";
import { genericLibrary, loadLibrary, saveLibrary } from "./index.ts";

const R = genericLibrary().cells["R"]!;

it("a cell with a part kind this Qixi doesn't know is left out with why, and the rest of its library loads", () => {
  const files = saveLibrary({ name: "fam", title: "", description: "", cells: { TC: { ...R, name: "TC" }, TD: { ...R, name: "TD" } } });
  const odd = Object.keys(files).find((f) => f === "TD/README.md")!;
  const l = loadLibrary({ ...files, [odd]: files[odd]!.replace(/^partKind: .*$/m, "partKind: tvs-diode") });
  expect(Object.keys(l.cells)).toEqual(["TC"]);
  expect(l.leftOut).toEqual({ TD: expect.stringMatching(/^its part kind "tvs-diode" isn't one this Qixi knows \(resistor, /) });
  expect(loadLibrary(files).leftOut).toBeUndefined();
  // Anything else that can't be read still says so for the whole library.
  expect(() => loadLibrary({ ...files, [odd]: files[odd]!.replace(/^role: .*$/m, "role: nonsense") })).toThrow(/TD\//);
});
