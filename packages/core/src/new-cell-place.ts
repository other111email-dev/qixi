/**
 * The project a form puts a new cell in (Qixi Q0101). It decides whether a name is taken, so it is settled once: every
 * request waits for it and gets the same one. A form that sent its first request before the list of projects had come was
 * refused among the cells without a project, and its second one made a cell in the open cell's project.
 */
export interface NewCellPlace {
  /** Where it goes unless somebody picks: found out by asking the server. Undefined, or no answer: a project of its own (""). */
  look(found: Promise<string | undefined>): void;
  /** Somebody chose it. */
  pick(project: string): void;
  /** The project, once it is known. */
  get(): Promise<string>;
}

export function newCellPlace(): NewCellPlace {
  let settled: string | undefined, looked: Promise<string | undefined> = Promise.resolve(undefined);
  return {
    look: (found) => void (looked = found.catch(() => undefined)),
    pick: (project) => void (settled = project),
    get: async () => settled ?? (await looked.then((p) => (settled ??= p ?? ""))),
  };
}
