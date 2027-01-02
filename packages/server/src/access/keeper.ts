/**
 * What whoever owns a knowledge base on a server may do inside it, beyond an editor (Qixi Q0140): the methods of
 * METHOD_ACCESS that say "owner" and reach nothing but the knowledge base. "owner" there is the server admin: the machine,
 * its settings, keys, terminals, Python, instruments and other folders.
 *
 *  - A method that isn't here is the server admin's. When unsure, leave it out.
 *  - An owner's call is held to all that an editor's is (checkEditorParams, a full disk, limits), then to the guard here, to
 *    `staysInside` (no parameter is a path that leads out) and to `linksOut` (nothing in the knowledge base is a link that leads out).
 *    The handlers hold their paths themselves too: a mistake in one of them isn't enough.
 *  - It is a right of the person at their own page: never of a program's key (behind-front.ts), nor of an agent, the one that
 *    answers in their chat included (session.ts, standing). What an agent wants beyond an editor's rights, the person does.
 */
import { readdirSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import { AccessRefusal, type Methods, moduleById, withDependencies } from "@zhinu/core";
import { INSTALLED_FEATURES } from "../features.ts";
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

/**
 * The add-ons that whoever owns a knowledge base may turn on. By default those that are on from the start (INSTALLED_FEATURES) and
 * those that only keep and read records. Not on it: what starts a program of the machine's that no sandbox holds (`parasitics`:
 * FasterCap; `fab`: kicad-cli) and what nobody looked at for this. `QIXI_OWNERS_ADDONS` (ids with commas) is the server admin's own list.
 */
const OWNERS_ADDONS = [...INSTALLED_FEATURES, "system", "units", "faults", "answers", "bringup", "companion"];
export const ownersAddons = (env: Record<string, string | undefined> = process.env): ReadonlySet<string> => new Set(env["QIXI_OWNERS_ADDONS"] === undefined ? OWNERS_ADDONS : env["QIXI_OWNERS_ADDONS"].split(",").map((x) => x.trim()).filter(Boolean));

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
  "files.trash": fine, "files.restore": fine, "layout.remove": fine, "schematic.remove": fine,
  // Not `sim.runs.remove` and `sim.runs.clean`: they delete for good. A run is a folder, and files.delete puts it in the trash.
  // Nor `files.decideDelete` and `features.decide`: what waits there was asked by an agent of the server admin's.
  "cell.move": fine,
  // Which add-ons are on, of those that the server admin leaves to them. Off is always theirs.
  "features.set": (p) => {
    if (p["on"] === false) return;
    const mine = ownersAddons(), id = String(p["id"]);
    if (id === "all" || !moduleById(id) || withDependencies([id]).some((x) => !mine.has(x))) refuse("Turning that add-on on");
  },
  "kb.conflicts.resolve": fine,

  // Its libraries, by the editors that check what they write. Not `libraries.putCell`, which takes a cell as it comes, models included.
  "libraries.create": fine, "libraries.decide": fine, "libraries.addPart": fine, "libraries.saveSymbol": fine, "libraries.editCell": fine, "libraries.inferSources": fine,
  "partsPolicy.set": fine,
  "masks.set": fine, "masks.none": fine, "masks.put": fine, "masks.inventory.set": fine, "masks.inventory.import": fine,
  "models3d.add": without(["path"], DISK), "models3d.check": fine, "models3d.choose": fine, "models3d.generate": fine, "models3d.verify": fine, "models3d.place": fine,
  "sim.model.review": fine, // a verdict; what a model says and whether it is run by itself are the server admin's
  "datasheet.read": (p) => {
    if (p["path"] !== undefined || p["fileId"] !== undefined) refuse(DISK);
    if (p["url"] !== undefined) refuse(NET);
  },
  "datasheet.family.propose": fine, "datasheet.edit": fine, "datasheet.symbol.propose": fine, "datasheet.symbol.make": fine, "datasheet.symbol.decide": fine, "datasheet.footprint.propose": fine, "datasheet.footprint.crossCheck": fine, "datasheet.footprint.decide": fine,
  "datasheet.claim.add": fine, "datasheet.claim.edit": fine, "datasheet.figure.add": fine, "datasheet.table.add": fine, "datasheet.misfit.add": fine, "datasheet.reading.second": fine, "datasheet.inventory.set": fine, "datasheet.issue.raise": fine, "datasheet.groups.set": fine, "datasheet.source.add": fine,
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

/**
 * What somebody who only looks may do elsewhere and not in a knowledge base that is paused (Q0141): what starts an agent, answers one
 * or writes to others. Everything else that a viewer may do reads, or is their own settings.
 */
export const NOT_WHILE_PAUSED: ReadonlySet<string> = new Set<keyof Methods>([
  "chat.send", "chat.rename", "chat.delete", "chat.reset", "chat.attachment", "chat.permission", "chat.agent", "addons.tool.run", "ai.ask", "ai.program.add",
  "rooms.write", "rooms.remove", "rooms.react", "rooms.answer", "rooms.mine", "rooms.hint", "rooms.watch", "rooms.own.back", "rooms.own.picture", "rooms.own.answer", "tasks.hint",
]);
export const PAUSED = "The server admin paused this knowledge base: you can look at it, and nothing in it changes or runs until they resume it";

/** Words for people that no handler makes a place of: "either/../or" there is only odd. */
const WORDS = new Set(["why", "quote", "note", "notes", "caption", "reason"]);
/** A file's own bytes, for which "/9j/4AAQ…" is how a JPEG starts. */
const bytes = (k: string, v: string) => (k === "data" || k === "base64") && /^[A-Za-z0-9+/=\s]*$/.test(v);
/** Whether a text could name a place outside: up, from the top of the disk, home, a drive, another computer, a variable of the system, an address of a file. */
const leadsOut = (s: string) => /(^|[\\/])\s*\.\.\s*([\\/]|$)/.test(s) || /^\s*([\\/]|~[\\/]|[A-Za-z]:[\\/]|file:)/i.test(s) || /\$[{(]|\$\w+[\\/]|%\w+%/.test(s) || s.includes("\0");
/** "/RESET" is a pin, and only there: the name, number or net of something in a list of pins or of changes to a datasheet's table. */
const PINS = /^(pins|nets|ops)$/, PIN_WORD = /^(name|number|pin|net|text|value)$/, pinName = (s: string) => /^\/[^\s\\/.$%]{1,40}$/.test(s);
/** Parameters that name something: a text of several lines there is no content. */
const PLACE = /(path|file|folder|dir|root|cell|library|lib|name|title|id|to|from|at|part|config|project|technology|tech|symbol|footprint|model|view)s?$/i;
/** Refuses a parameter that is a path out of the knowledge base, however deep it is, a key too. A text of several lines is content, unless its name says a place; checkEditorParams reads it. */
export function staysInside(params: unknown): void {
  const no = () => refuse("A place outside the knowledge base");
  const walk = (x: unknown, depth: number, key = "", pins = false): void => {
    if (depth > 60) refuse("Something nested this deep");
    if (typeof x === "string") return void ((!/[\r\n]/.test(x) || PLACE.test(key)) && leadsOut(x) && !(pins && PIN_WORD.test(key) && pinName(x)) && no());
    if (Array.isArray(x)) return x.forEach((y) => walk(y, depth + 1, key, pins));
    if (x && typeof x === "object") for (const [k, v] of Object.entries(x)) {
      if (leadsOut(k)) no();
      if (!(typeof v === "string" && (WORDS.has(k) || bytes(k, v)))) walk(v, depth + 1, k, pins || PINS.test(k));
    }
  };
  walk(params, 0);
}

/**
 * A link in the knowledge base that leads out of it, or nowhere; undefined: none. Nobody makes one through Qixi: whoever runs
 * the machine did, for themselves. A handler that reads or writes through it would do so for the owner with Qixi's rights.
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

/** The same, looked for once a minute at most: it goes through every folder. One that was found counts until it is gone. */
const LINKS_MS = 60_000, linksSeen = new Map<string, { at: number; link: string | undefined }>();
export const forgetLinks = (): void => linksSeen.clear();
function linkSeen(kb: string): string | undefined {
  const known = linksSeen.get(kb), now = Date.now();
  if (known && now - known.at < LINKS_MS && known.link === undefined) return undefined;
  const link = linksOut(kb);
  linksSeen.set(kb, { at: now, link });
  return link;
}

/** For an owner's call of one of these, before its handler; throws when it reaches further than the knowledge base. */
export function checkKeeper(method: string, params: P, c: GuardContext, kb: string | undefined): void {
  KEEPER[method]!(params, c);
  staysInside(params);
  if (!kb) return refuse("That");
  const link = linkSeen(kb);
  if (link !== undefined) refuse(`Changing a knowledge base with a link in it that leads out of it (${link})`);
}
