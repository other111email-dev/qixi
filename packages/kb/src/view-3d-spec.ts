/**
 * The writing specs of the 3D and assembly views' files (e18, Niulang 0226; the shared rules are Qixi Q0011). Pure
 * data with no imports, so `jsonl.ts`'s `JSONL_FORMATS` can name them without an import cycle; the codec that folds
 * body trees and parameters into the header is `view-3d.ts`.
 */
import type { JsonlSpec } from "./jsonl.ts";

/** `views/3d/3d.jsonl`: header (unit, the part's parameters, each body with its feature order), then sketches, features, named faces. */
export const THREE_D_SPEC: JsonlSpec = {
  headerOrder: ["unit", "parameters", "bodies"],
  order: {
    feature: ["title", "typeName", "body", "feature", "sketch"],
    sketch: ["title", "plane"],
    "named-ref": ["name", "aliases", "body", "role", "geometry", "faces"],
  },
  // Only fields whose reader gives the same value back when they're missing (zod defaults in @niulang/core).
  defaults: { "named-ref": { aliases: [], role: "other" } },
  nested: { bodies: [], plane: ["origin", "normal", "xDir"] },
};

/** `views/assembly/assembly.jsonl`: header (unit, the assembly node's id and provenance), then instances (v4: own bodies, supplied with), mates, drive limits, routes (v3). */
export const ASSEMBLY_SPEC: JsonlSpec = {
  headerOrder: ["unit", "assembly", "title"],
  order: {
    instance: ["cell", "body", "name", "supplied", "order", "transform", "poses"],
    mate: ["title", "mate", "a", "a2", "b", "b2", "ratio", "lead", "phase", "state"],
    "drive-limits": ["joint", "min", "max"],
    // A cable route (format v3, Qixi Q0025): the cable cell, then its tree.
    // v2 lines (batch 33 n2) add `state` and `lengthProposal`; a v1 line (no schemaVersion written) reads as v2, kept.
    route: ["title", "ref", "cable", "state", "ends", "points", "branches", "bendRadius", "slack", "profile", "lengthProposal"],
  },
  defaults: { instance: { order: 0, transform: { translate: [0, 0, 0], rotate: [0, 0, 0, 1] } }, route: { schemaVersion: 1, state: "kept", points: [], about: [] } },
  nested: { transform: ["translate", "rotate"], a: ["instance", "ref"], b: ["instance", "ref"], a2: ["instance", "ref"], b2: ["instance", "ref"], on: ["instance", "ref", "offset"], at: ["instance", "ref"] },
};
