import { expect, it } from "vitest";
import { newCellPlace } from "./new-cell-place.ts";

const later = <T,>() => { let ok!: (x: T) => void, no!: (e: Error) => void; const p = new Promise<T>((a, b) => ((ok = a), (no = b))); return { p, ok, no }; };

it("a request before the projects have come waits, and the next one goes to the same project", async () => {
  const place = newCellPlace(), list = later<string | undefined>(), sent: string[] = [];
  place.look(list.p);
  const first = place.get().then((p) => sent.push(p));
  for (let i = 0; i < 20; i++) await Promise.resolve(); // whatever could go on has
  expect(sent).toEqual([]);
  list.ok("rig");
  await first;
  sent.push(await place.get());
  place.look(Promise.resolve("another")); // asked again after a lost connection
  sent.push(await place.get());
  expect(sent).toEqual(["rig", "rig", "rig"]);
});

it("what somebody picks stands, also a project of its own, and also while the list is on its way", async () => {
  const place = newCellPlace(), list = later<string | undefined>();
  place.look(list.p);
  const waiting = place.get();
  place.pick("");
  list.ok("rig");
  expect([await waiting, await place.get()]).toEqual(["", ""]);
  place.pick("mine");
  expect(await place.get()).toBe("mine");
});

it("no list: a project of its own", async () => {
  const place = newCellPlace(), list = later<string | undefined>();
  place.look(list.p);
  list.no(new Error("Connection closed"));
  expect(await place.get()).toBe("");
});
