/**
 * Which STEPs have a mesh on the server, and the STEP hash it was made from (batch 41 m1, Niulang 0238): what `open`
 * answers. The 3D view (viewer.ts `loadStep`) fetches those meshes, never their STEPs; a STEP the server says has none
 * is read in the page (the fallback); one it doesn't mention is asked for as a mesh first (a built body's mesh is
 * written with its STEP). Kept apart from viewer.ts so the page's state can note it without loading the 3D view.
 *
 * Bounded by the STEPs the page's opens named (one entry each, a path and a hash); a page shows a knowledge base's
 * STEPs only, so it never grows past them.
 */
export const knownMeshes = new Map<string, string | false>();

/** What `open` says about its STEPs' meshes. */
export function noteMeshes(list: readonly { step: string; mesh: boolean; hash?: string }[] | undefined): void {
  for (const m of list ?? []) knownMeshes.set(m.step, m.mesh && m.hash ? m.hash : false);
}
