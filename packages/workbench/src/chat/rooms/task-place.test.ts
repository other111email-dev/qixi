/** The task list's place and half-written words outlive its window (Q0125, Q0126). */
import { expect, it } from "vitest";
import { taskPlace } from "./task-place.ts";

it("the tab, the open card and what is half written stay; a form that was sent or given up starts empty, as another task", () => {
  taskPlace.set({ tab: "work", open: "t1", adding: true, back: { task: "t1", text: "Which curr" } });
  taskPlace.write({ title: "Print the st" });
  taskPlace.write({ kind: "person" });
  const { wish } = taskPlace.get().form;
  expect(taskPlace.get()).toMatchObject({ tab: "work", open: "t1", adding: true, back: { text: "Which curr" }, form: { title: "Print the st", kind: "person" } });
  taskPlace.closeForm();
  expect(taskPlace.get()).toMatchObject({ tab: "work", open: "t1", adding: false, form: { title: "", where: "", until: "" } });
  expect(taskPlace.get().form.kind).toBeUndefined();
  expect(taskPlace.get().form.wish).not.toBe(wish);
});
