/**
 * Which Niulang handlers write (batch 41 n1, Niulang 0237 amending D0142). The server keeps the opened knowledge base
 * while nothing under it changed (D0142); a handler that writes drops it before and after it runs, so its own writes
 * (perhaps inside one tick of the file system's clock) are never hidden by the kept copy. Everything else only reads
 * and leaves it kept.
 *
 * Read off each handler's code (the writers named, the rest read), not guessed from names. A handler that writes only
 * with some params (`drive` with `keep`, `measure` with `show`) is a writer for those params only. A handler in
 * neither list fails `kept.test.ts`, so a new one has to be put in one.
 *
 * A read that writes anyway is still safe, only slower to notice: the next open's tree signature sees the change.
 * Derived output rebuilt on open (`item.get` / `assembly.get`, e18) is such a write.
 */

type Params = Record<string, unknown> | undefined;

/** Handlers that write files (or may). `true`: always; a function: only for params it says yes to. */
export const NIULANG_WRITERS: Readonly<Record<string, true | ((p: Params) => boolean)>> = {
  // Parts and features (body.ts, handlers.ts).
  "feature.add": true, "feature.edit": true, "feature.rename": true, "feature.suppress": true, "feature.delete": true, "feature.move": true, "feature.decide": true,
  "body.rollback": true, "body.recompute": true, pad: true, direct: true, "body.import": true, "step.import": true, "body.exact": (p) => !p?.try,
  "ref.name": true, "ref.rename": true, "sketch.edit": true, "params.set": true, "colour.set": true, "tolerance.set": true,
  undo: true, redo: true,
  // Assemblies, mates, interfaces, library cells.
  "assembly.create": true, "assembly.add": true, "assembly.supplied": true, "assembly.mirror": true, "assembly.place": true, "assembly.shape": true, "assembly.remove": true,
  drive: (p) => !!p?.keep,
  "mate.add": true, "mate.edit": true, "mate.decide": true, "mate.remove": true,
  "interface.add": true, "library.place": true, "library.add": true,
  "intent.add": true, "clash.settings": true,
  explode: (p) => !(p?.steps === undefined && p?.addStep === undefined && p?.auto === undefined && !p?.remove && p?.title === undefined),
  "walkthrough.set": true,
  // Measurements: `measure` keeps one only with `show`.
  measure: (p) => !!p?.show, "measurements.clear": true, "measurements.set": true,
  // Cable routes: `route.get` with `sweep` writes the swept STEP; `route.length` with `apply` writes the length.
  "route.get": (p) => !!p?.sweep, "route.length": (p) => !!p?.apply,
  "route.set": true, "route.remove": true, "route.decide": true, "route.lengthDecide": true, "route.drive": true,
  // Drawings and draw-to-model.
  "drawing.create": true, "drawing.edit": true, "drawing.dimension": true, "drawing.view": true, "drawing.export": true, "draw.keep": true,
  // Files out (into the knowledge base's exports).
  "export.mesh": true, "slicer.save": true, "export.dxf": true, "export.parts": (p) => p?.write !== false, "sheet.flat": (p) => p?.write !== false,
  // Strength simulation (Niulang 0251): a run writes its answer beside the setup, after it has answered.
  "strength.set": true, "strength.run": true,
  // Motion (Niulang 0258): the same.
  "motion.set": true, "motion.run": true, "motion.export": true, "motion.import": true,
  // Natural frequencies and steady heat (Niulang 0261): the same.
  "vibration.set": true, "vibration.run": true, "heat.set": true, "heat.run": true,
};

/**
 * Handlers that only read. Each checked to write nothing under the knowledge base: `clash.check` / `clash.sweep`
 * remember an agent's answer in memory only (review.ts), `mass.get` keeps its masses in a local map, `item.get` and
 * `assembly.get` may rebuild missing derived files (seen by the signature, see above); `open` (batch 41 v1) runs only
 * `item.get`, `assembly.get` and `body.get`.
 */
export const NIULANG_READS: ReadonlySet<string> = new Set([
  "items.list", "projects.list", "item.get", "assembly.get", "open", "body.get", "body.faces", "mesh.look", "review.last", "review.before",
  "sketch.list", "sketch.get", "sketch.solve",
  "measurements.get", "mates.get", "mate.hit", "mate.propose", "mate.suggest",
  "fit.check", "interface.propose", "across", "clash.check", "clash.sweep", "walkthrough.get", "walkthrough.play",
  "params.get", "tolerance.get", "mass.get", "make.get", "make.check", "route.cables",
  "library.find", "library.uses",
  "drawing.get", "drawing.list", "draw.read", "draw.check", "intent.about",
  "strength.get", "strength.field", "strength.stop", "vibration.get", "vibration.field", "heat.get", "heat.field", "heat.time", "motion.get", "motion.frames", "motion.stop", "motion.scene", "motion.drive", "motion.steer", "motion.driving", "motion.park", "engine.get",
  // The person's slicer (Qixi Q0094): `slicer.set` writes Qixi's own settings folder, not the knowledge base.
  "slicer.get", "slicer.set", "slicer.slice", "slicer.open", "slicer.stop", "slicer.now",
]);

/** Does this call write (so the kept knowledge base is dropped around it)? Unknown names write, to be safe. */
export function writes(method: string, params: unknown): boolean {
  const w = NIULANG_WRITERS[method];
  if (w === true) return true;
  if (w) return w(params as Params);
  return !NIULANG_READS.has(method);
}
