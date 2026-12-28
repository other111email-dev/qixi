/**
 * What whoever owns a knowledge base on a server may do inside it, beyond an editor (Qixi Q0140): the methods of
 * METHOD_ACCESS that say "owner" and reach nothing but the knowledge base. "owner" there is the server admin: the machine,
 * its settings, keys, terminals, Python, instruments and other folders.
 *
 *  - A method that isn't here is the server admin's. When unsure, leave it out.
 *  - An owner's call is held to all that an editor's is (checkEditorParams, a full disk, limits), then to the guard here, to
 *    `staysInside` (no parameter is a path that leads out) and to `linksOut` (nothing in the knowledge base is a link that leads out).
 *    The handlers hold their paths themselves too: a mistake in one of them isn't enough.
 *  - It is a right of the person's own browser and what works for it, never of a program's key (behind-front.ts).
 */
import { readdirSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import { AccessRefusal } from "@zhinu/core";
import { type GuardContext, sharedKbPath } from "./methods.ts";

type P = Record<string, unknown>;
type Guard = (p: P, c: GuardContext) => void;
const refuse = (what: string): never => {
  throw new AccessRefusal(`${what} is for the server admin only`);
};
const without = (keys: string[], what: string): Guard => (p) => {
  if (keys.some((k) => p[k] !== undefined)) refuse(what);
};
const fine: Guard = () => undefined;
const DISK = "Reading a file from the server's disk", NET = "Fetching something from the network";

export const KEEPER: Record<string, Guard> = {
  // Deleting: to the knowledge base's trash, and back. What is in projects, libraries and technologies; not its records or chats.
  "files.delete": (p, c) => {
    const root = p["root"] ?? "kb", paths = p["paths"];
    if (!Array.isArray(paths)) refuse("That");
    for (const x of paths as unknown[]) {
      const rel = c.kbPath(String(root), String(x));
      if (rel === undefined || !sharedKbPath(rel)) refuse("Deleting that");
    }
  },
  "files.trash": fine, "files.restore": fine, "files.decideDelete": fine, "layout.remove": fine, "schematic.remove": fine,
  "sim.runs.remove": fine, "sim.runs.clean": fine,
  "cell.move": fine,
  // Which add-ons are on: what an add-on does on the machine stays the server admin's, method by method.
  "features.set": fine, "features.decide": fine,
  "kb.conflicts.resolve": fine,

  // Its libraries, by the editors that check what they write. Not `libraries.putCell`, which takes a cell as it comes, models included.
  "libraries.create": fine, "libraries.decide": fine, "libraries.addPart": fine, "libraries.saveSymbol": fine, "libraries.editCell": fine, "libraries.inferSources": fine,
  "partsPolicy.set": fine,
  "masks.set": fine, "masks.none": fine, "masks.put": fine, "masks.inventory.set": fine, "masks.inventory.import": fine,
  "models3d.add": without(["path"], DISK), "models3d.check": fine, "models3d.choose": fine, "models3d.generate": fine, "models3d.verify": fine,
  "sim.model.review": fine, // a verdict; what a model says and whether it is run by itself are the server admin's
  "datasheet.read": (p) => {
    if (p["path"] !== undefined || p["fileId"] !== undefined) refuse(DISK);
    if (p["url"] !== undefined) refuse(NET);
  },
  "datasheet.family.propose": fine, "datasheet.edit": fine, "datasheet.symbol.propose": fine, "datasheet.symbol.make": fine, "datasheet.symbol.decide": fine, "datasheet.footprint.propose": fine, "datasheet.footprint.crossCheck": fine, "datasheet.footprint.decide": fine,
  "datasheet.claim.add": fine, "datasheet.claim.edit": fine, "datasheet.figure.add": fine, "datasheet.issue.raise": fine, "datasheet.groups.set": fine, "datasheet.source.add": fine,
  "layout.technology.save": fine, "layout.technology.propose": fine, "layout.technology.decide": fine, "layout.technology.review": fine, "layout.technology.update": fine,
  "layout.technology.importKicad": (p) => {
    for (const k of ["dru", "pro"]) if ((p[k] as P | undefined)?.["path"] !== undefined) refuse(DISK);
  },
  "layout.technology.refresh": (p) => {
    if (typeof p["text"] !== "string") refuse(NET);
  },

  // Boards that were built: records only. What reaches an instrument (bringup.run.read, bringup.supply, diagnosis.measure, lab.*) isn't here.
  "units.create": without(["dut"], "Setting a unit's serial port"),
  "units.log": fine, "units.install": fine, "units.remove": fine, "units.applyRework": fine, "units.scan": fine, "units.traveler": fine, "units.config": fine,
  "units.photo": without(["id"], "A picture out of somebody's chat"),
  "bringup.run.start": fine, "bringup.run.record": fine,
  "diagnosis.start": fine, "diagnosis.observe": fine, "diagnosis.rank": fine, "diagnosis.next": fine, "diagnosis.ruleOut": fine, "diagnosis.confirm": fine,
};

/** Niulang's, whose table is with it (packages/kb-niulang/src/session-addon.ts): a part saved into one of the knowledge base's libraries. */
KEEPER["niulang.library.add"] = without(["out", "path"], "Choosing a file on the server's disk");

export const keeperMay = (method: string): boolean => Object.hasOwn(KEEPER, method);

/** Events about what an owner of a knowledge base decides. */
export const KEEPER_EVENTS: ReadonlySet<string> = new Set(["deleteProposals", "featuresPending"]);

/** Words for people, not places: "either/../or" there is only odd. */
const WORDS = new Set(["why", "quote", "note", "notes", "title", "description", "caption", "reason"]);
/** A file's own bytes, for which "/9j/4AAQ…" is how a JPEG starts. */
const bytes = (k: string, v: string) => (k === "data" || k === "base64") && /^[A-Za-z0-9+/=\s]*$/.test(v);
/** Whether a text could name a place outside: up, home, a drive, another computer, an address of a file, from the top of the disk ("/RESET" is a pin). */
const leadsOut = (s: string) => /(^|[\\/])\.\.([\\/]|$)/.test(s) || /^\s*(~[\\/]|\\\\|[A-Za-z]:[\\/]|file:|\/\/|\/[^/\s]+[/.])/i.test(s) || s.includes("\0");
/** Parameters that name something: a text of several lines there is no content. */
const PLACE = /(path|file|folder|dir|root|cell|library|lib|name|id|to|from|at|part|config|project|technology|tech|symbol|footprint|model|view)s?$/i;
/** Refuses a parameter that is a path out of the knowledge base, however deep it is. A text of several lines is content, unless its name says a place; checkEditorParams reads it. */
export function staysInside(params: unknown): void {
  const walk = (x: unknown, depth: number, key = ""): void => {
    if (depth > 60) refuse("Something nested this deep");
    if (typeof x === "string") return void ((!/[\r\n]/.test(x) || PLACE.test(key)) && leadsOut(x) && refuse("A place outside the knowledge base"));
    if (Array.isArray(x)) return x.forEach((y) => walk(y, depth + 1, key));
    if (x && typeof x === "object") for (const [k, v] of Object.entries(x)) if (!(typeof v === "string" && (WORDS.has(k) || bytes(k, v)))) walk(v, depth + 1, k);
  };
  walk(params, 0);
}

/**
 * A link in the knowledge base that leads out of it, or nowhere; undefined: none. Nobody makes one through Qixi: whoever runs
 * the machine did, for themselves. A handler that reads or writes through it would do so for the owner with Qixi's rights.
 * Looked for at every such call: one there is a person's click, not a stream.
 */
export function linksOut(kb: string): string | undefined {
  const root = realpathSync(kb);
  const look = (dir: string): string | undefined => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const at = join(dir, e.name);
      if (e.isSymbolicLink()) {
        try {
          const to = relative(root, realpathSync(at));
          if (to !== ".." && !/^\.\.[\\/]/.test(to) && !isAbsolute(to)) continue;
        } catch {
          /* to nothing: writing would make it */
        }
        return relative(root, at);
      }
      const found = e.isDirectory() ? look(at) : undefined;
      if (found !== undefined) return found;
    }
    return undefined;
  };
  return look(root);
}

/** For an owner's call of one of these, before its handler; throws when it reaches further than the knowledge base. */
export function checkKeeper(method: string, params: P, c: GuardContext, kb: string | undefined): void {
  KEEPER[method]!(params, c);
  staysInside(params);
  if (!kb) return refuse("That");
  const link = linksOut(kb);
  if (link !== undefined) refuse(`Changing a knowledge base with a link in it that leads out of it (${link})`);
}
