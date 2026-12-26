/**
 * Long work on the server's own thread, a little at a time (Q0054): `steps` does a small piece between two `yield`s,
 * and before each `ms` of it others are served. `straight` does the same work at once, for a caller that can't wait.
 */
export async function inTurns<T>(steps: Generator<void, T>, ms = 8): Promise<T> {
  for (;;) {
    await new Promise<void>((next) => setImmediate(next));
    const until = performance.now() + ms;
    do {
      const r = steps.next();
      if (r.done) return r.value;
    } while (performance.now() < until);
  }
}

export function straight<T>(steps: Generator<void, T>): T {
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}
