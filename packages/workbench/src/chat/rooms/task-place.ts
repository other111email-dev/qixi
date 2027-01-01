/**
 * Where a person is in the task list, and what they have half written there. Outside the chat's window, since that is
 * closed and drawn anew when the page changes between the computer's and the phone's layout (Q0126), as room-box.ts.
 */
import type { RoomAbout, TaskKind, TaskState } from "@zhinu/core";
import { useSyncExternalStore } from "react";
import { holder } from "../../reconnect.ts";

/** The kind a person says when adding: for whom, or what an agent does for it. */
export type For = TaskKind | "person" | undefined;
/** "Add a task". `link`: what was open when its place was taken over. `wish`: sent again after a lost answer, it is the same task. */
export interface TaskForm { title: string; where: string; until: string; kind?: For; link?: RoomAbout | undefined; wish: string }
export interface TaskPlace {
  tab: TaskState;
  /** The card that is open. */
  open?: string | undefined;
  adding: boolean;
  form: TaskForm;
  /** What is missing, for a task being sent back. */
  back?: { task: string; text: string } | undefined;
}
const newForm = (): TaskForm => ({ title: "", where: "", until: "", wish: Math.random().toString(36).slice(2) + Date.now().toString(36) });
let place: TaskPlace = { tab: "open", adding: false, form: newForm() };
const fns = new Set<() => void>();
/** Half a task holds the page back also while the window shows something else. */
const holds = holder(), any = (...t: (string | undefined)[]) => t.some((x) => x?.trim());
export const taskPlace = {
  get: (): TaskPlace => place,
  set(p: Partial<TaskPlace>): void {
    place = { ...place, ...p };
    holds(any(place.form.title, place.form.where, place.form.until, place.back?.text));
    for (const f of [...fns]) f();
  },
  write: (p: Partial<TaskForm>): void => taskPlace.set({ form: { ...place.form, ...p } }),
  /** Added, or given up: the next one starts empty. */
  closeForm: (): void => taskPlace.set({ adding: false, form: newForm() }),
  subscribe(f: () => void): () => void {
    fns.add(f);
    return () => void fns.delete(f);
  },
};
export const useTaskPlace = (): TaskPlace => useSyncExternalStore(taskPlace.subscribe, taskPlace.get);
