/**
 * The files of a cell's views in `kbChanged`'s paths (Niulang D0052). A view folder that came or went is named by its own
 * path (`…/views/assembly`), or by `…/views` where all of them did, since nothing says which files were in one that is gone.
 */

/** A cell's `views` folder, or the folder of one view. */
export const isViewFolder = (path: string): boolean => /(^|\/)views(\/[^/]+)?$/.test(path);

/** Whether a change at this path can be a change to that view: a file in it, its folder, or the folder of them all. */
export function inView(path: string, view: string): boolean {
  const m = /(?:^|\/)views(?:\/([^/]+)(?:\/.*)?)?$/.exec(path);
  return !!m && (m[1] === undefined || m[1] === view);
}
