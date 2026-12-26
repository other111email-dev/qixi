/** Looking at a heat run's steps over time (batch 49 item 5), apart from the worker, so that nobody has to load that for it. */

/** What is still to go, as a share of the largest rise, that counts as settled (a choice). */
export const SHORT = 0.005;

/** With a held face that jumps, the share of the other points that must have moved for the first step to count as too long (a choice). */
const MOVED = 0.1;
/**
 * What a run over time shows of its steps. `rows`: the temperatures of `n` points after each of `steps` steps, then settled.
 * `short`: what is still to go at the last step, as a share of the largest rise; `settled`: the first step after which
 * nowhere more than `SHORT` is still to go; `early`: what has happened in the first step, the same way, at the quickest
 * point. A face held at another temperature than the start (`held`: its points) is there at once, however short the step,
 * and so nearly are the points right beside it: sooner steps never end that. Then `early` is what a tenth of the other
 * points have at least gone, and a place beside the face is judged where it is asked for (`networkOf`).
 */
export function lookAt(rows: ArrayLike<number>, steps: number, n: number, held: (i: number) => boolean): { short: number; early: number; settled: number } {
  const gone: number[] = [];
  let most = 0, jumps = false;
  for (let i = 0; i < n; i++) {
    most = Math.max(most, Math.abs(rows[steps * n + i]!));
    // It may also have gone past its end, where a place is heated before the cold gets there.
    if (!held(i)) gone.push(Math.abs(rows[i]!));
    else if (rows[i] !== 0) jumps = true;
  }
  gone.sort((a, b) => b - a);
  const early = gone[jumps ? Math.floor(gone.length * MOVED) : 0] ?? 0;
  const left = (row: number) => { let x = 0; for (let i = 0; i < n; i++) x = Math.max(x, Math.abs(rows[steps * n + i]! - rows[row * n + i]!)); return most > 0 ? x / most : 0; };
  let settled = steps - 1;
  while (settled > 0 && left(settled - 1) <= SHORT) settled--;
  return { short: left(steps - 1), early: most > 0 ? early / most : 0, settled };
}
