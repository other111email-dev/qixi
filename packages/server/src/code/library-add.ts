/**
 * Adding an Arduino library that isn't on this computer (D0540): looked up in Arduino's list, downloaded when a person asks
 * for it, and put in their own Arduino folder, where the Arduino IDE finds it too. Qixi keeps no copy.
 *
 *  - Everything comes from one address, Arduino's own; a redirect to another is an error.
 *  - Each download must have the size and the SHA-256 the list gives. All are checked and unpacked in memory before the first
 *    file is written, so a bad one leaves nothing behind.
 *  - A file in it can only go below the library's own new folder: no links, no "..", and nothing that is there is written over.
 *  - The list itself is taken as it comes over https; Arduino's signature of it isn't checked.
 * Its format: github.com/arduino/arduino-cli, docs/package_index_json-specification.md for the archives' fields; the list of
 * libraries has the same `url`, `size`, `checksum` ("SHA-256:…"), read from the list itself (FITTED).
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { Worker } from "node:worker_threads";
import { gunzip } from "node:zlib";
import { type Actor, type ArduinoLibraryRow, type ArduinoMethods, type ArduinoRelease, arduinoFacts } from "@zhinu/core";
import { readZip } from "../zip.ts";
import { ARDUINO, type Entry, plain } from "./library-list.ts";
import { librariesIn, sketchbooks } from "./libraries.ts";

/** Limits, chosen: the list was 6 MB packed and 41 MB unpacked in 2026, nearly all libraries are under 10 MB. */
const LIST_PACKED = 40 << 20;
const LIST_MAX = 250 << 20;
const LIBRARY_MAX = 64 << 20;
const UNPACKED_MAX = 256 << 20;
const FILES_MAX = 20_000;
const TOGETHER_MAX = 20;
const WAIT_MS = 120_000;


/** Reading the list takes seconds (41 MB of JSON): in a thread of its own, so the server goes on. */
const readApart = (file: string) => new Promise<Map<string, Entry>>((ok, fail) => {
  const w = new Worker(new URL("./library-list-worker.ts", import.meta.url), { name: "arduino-list", workerData: { file } });
  w.once("message", (m: { all?: Map<string, Entry>; error?: string }) => (m.all ? ok(m.all) : fail(new Error(m.error))));
  w.once("error", fail);
  w.once("exit", () => fail(new Error("the list wasn't read")));
});

const bare = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
/** Exactly what a yes was for. */
const exactly = (all: Entry[]) => all.map((x) => `${x.name} ${x.version} ${x.sha256}`).join("\n");

/** What the person is asked when an agent wants a download (D0540). */
export interface DownloadCard {
  title: string;
  detail: string;
  reason: string;
}
export interface ArduinoHost {
  /** Shows the card to the agent's person and waits; throws when they say no or nobody answers. At once when they chose "Go ahead". */
  ask(client: { actor: Actor }, card: DownloadCard): Promise<void>;
}

const release = (e: Entry): ArduinoRelease => ({ name: e.name, version: e.version, bytes: e.bytes, ...(e.author ? { author: e.author } : {}), ...(e.license ? { license: e.license } : {}) });

/** Best first; the list says nothing of how much each is used, so between equals Arduino's own go first, then short names. */
export function search(all: Map<string, Entry>, p: { query?: string | undefined; header?: string | undefined; name?: string | undefined }): Entry[] {
  if (p.name !== undefined) return [all.get(p.name)].filter((x) => x !== undefined);
  const header = p.header?.split("/").pop(), asked = (header?.replace(/\.\w+$/, "") ?? p.query ?? "").slice(0, 100), q = bare(asked), parts = asked.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (!q) return [];
  const rank = (e: Entry) => {
    const n = bare(e.name);
    if (n === q) return 6;
    if (header && e.name.toLowerCase().split(/[^a-z0-9]+/)[0] === q) return 4.5; // DHT.h: "DHT sensor library" before "DHTINT"
    if (header && e.headers.includes(p.header!)) return 5;
    if (n.startsWith(q)) return 4;
    if (n.includes(q)) return 3;
    if (header) return 0;
    const of = `${e.name} ${e.author ?? ""} ${e.text ?? ""}`.toLowerCase();
    return parts.every((w) => of.includes(w)) ? 1 : 0;
  };
  return [...all.values()].map((e) => ({ e, r: rank(e) })).filter((x) => x.r).sort((a, b) => b.r - a.r || b.e.kind - a.e.kind || a.e.name.length - b.e.name.length || a.e.name.localeCompare(b.e.name, "en")).slice(0, 12).map((x) => x.e);
}

/** The folder a library goes to, as Arduino names it. */
/** Not one of the names Windows keeps for a device, nor with a dot at its end, which Windows drops. */
const folderOf = (name: string) => name.replace(/[^\w.-]/g, "_").replace(/^(con|prn|aux|nul|com\d|lpt\d)(?=\.|$)/i, "$1_").replace(/\.$/, "_");

/** A library's archive as files below its one top folder. Refuses anything that could land elsewhere. */
export function unpackLibrary(zip: Uint8Array): { path: string; data: Uint8Array }[] {
  const out: { path: string; data: Uint8Array }[] = [], seen = new Set<string>();
  let top: string | undefined;
  for (const e of readZip(zip, { entries: FILES_MAX, bytes: UNPACKED_MAX })) {
    const dir = e.name.endsWith("/"), parts = (dir ? e.name.slice(0, -1) : e.name).split("/");
    if (e.link) throw new Error("it has a link in it");
    if (parts.some((x) => /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(x))) throw new Error("it has a file with a name Windows keeps for a device");
    // Windows takes "\\", ":" and names ending in a dot or space in its own way.
    if (parts.some((x) => !x || x === "." || x === ".." || /[\u0000-\u001f\\:*?"<>|]|[. ]$/.test(x)) || e.name.length > 400) throw new Error("it has a file with a name that could go somewhere else");
    if ((top ??= parts[0]) !== parts[0]) throw new Error("it has more than one folder at its top");
    if (dir || parts.length < 2) {
      if (!dir) throw new Error("it has a file beside its folder");
      continue;
    }
    const path = parts.slice(1).join("/"), key = path.toLowerCase();
    if (seen.has(key)) throw new Error("it has a file twice");
    seen.add(key);
    out.push({ path, data: e.data });
  }
  if (!out.some((f) => f.path === "library.properties" || /^(src\/)?[^/]+\.h(pp)?$/i.test(f.path))) throw new Error("it isn't an Arduino library");
  return out;
}

export interface ArduinoPlaces {
  /** Where the list and libraries come from, instead of Arduino's address (tests). */
  base?: string;
  /** The Arduino folder (sketchbook) libraries go into. */
  book?: string;
  /** The list the Arduino IDE keeps, and Qixi's own newer one. */
  lists?: string[];
}

export class ArduinoLibraries {
  private readonly given: ArduinoPlaces;
  private read: { key: string; at: string; all: Map<string, Entry> } | undefined;
  private busy: string | undefined;

  constructor(places: ArduinoPlaces = {}) {
    this.given = places;
  }

  private base = () => this.given.base ?? process.env["QIXI_ARDUINO_DOWNLOADS"] ?? ARDUINO;
  private lists(): string[] {
    const cache = process.env["ZHINU_CACHE_DIR"] ?? join(process.env["XDG_CACHE_HOME"] ?? join(homedir(), ".cache"), "zhinu"), home = homedir();
    // Another address has a list of its own, never mixed with Arduino's.
    if (this.given.lists) return this.given.lists;
    if (this.base() !== ARDUINO) return [join(cache, "arduino", new URL(this.base()).host.replace(/[^\w.-]/g, "_"), "library_index.json")];
    return [
      join(cache, "arduino", "library_index.json"),
      ...[process.env["ARDUINO_DIRECTORIES_DATA"], join(home, ".arduino15"), join(home, "Library", "Arduino15"), process.env["LOCALAPPDATA"] && join(process.env["LOCALAPPDATA"], "Arduino15"), join(home, "snap", "arduino", "current", ".arduino15")].filter((x): x is string => !!x).map((d) => join(d, "library_index.json")),
    ];
  }
  /** The person's Arduino folder: one that is there, else where the IDE would make it. */
  private book(): string {
    const all = this.given.book ? [this.given.book] : sketchbooks();
    return all.find((b) => existsSync(b)) ?? (process.platform === "linux" || all.length < 2 ? all[0]! : all[all.length - 1]!);
  }

  /** The newest list on this computer, read once for as long as it is the same file. */
  private async list(): Promise<{ at: string; all: Map<string, Entry> } | undefined> {
    const found = this.lists().flatMap((f) => {
      const s = statSync(f, { throwIfNoEntry: false });
      return s?.isFile() && s.size <= LIST_MAX ? [{ f, s }] : [];
    }).sort((a, b) => b.s.mtimeMs - a.s.mtimeMs);
    for (const { f, s } of found) {
      const key = `${f} ${s.mtimeMs} ${s.size}`;
      if (this.read?.key === key) return this.read;
      try {
        const read = { key, at: s.mtime.toISOString(), all: await readApart(f) };
        this.read = read;
        return read;
      } catch {
        // damaged: the next one
      }
    }
    return undefined;
  }

  private installed(): Map<string, string> {
    return new Map(librariesIn([join(this.book(), "libraries")]).map((l) => [l.name, l.version ?? ""]));
  }

  /** What comes with a library: everything it needs, in turn, that isn't here yet. */
  private with(all: Map<string, Entry>, e: Entry, have: Map<string, string>): { needs: Entry[]; unknown: string[] } {
    const needs = new Map<string, Entry>(), unknown = new Set<string>(), queue = [...e.needs];
    for (let n = queue.shift(); n !== undefined; n = queue.shift()) {
      if (n === e.name || needs.has(n) || have.has(n)) continue;
      const x = all.get(n);
      if (!x) unknown.add(n);
      else (needs.set(n, x), queue.push(...x.needs));
    }
    return { needs: [...needs.values()], unknown: [...unknown] };
  }

  async find(p: ArduinoMethods["arduino.find"]["params"]): Promise<ArduinoMethods["arduino.find"]["result"]> {
    const list = await this.list(), base = { into: join(this.book(), "libraries"), from: new URL(this.base()).host };
    if (!list) return { ...base, rows: [] };
    const have = this.installed();
    const rows = search(list.all, p).map((e): ArduinoLibraryRow => {
      const w = this.with(list.all, e, have), got = have.get(e.name);
      return { ...release(e), ...(e.text ? { text: e.text } : {}), ...(e.website ? { website: e.website } : {}), needs: w.needs.map(release), unknown: w.unknown, ...(got !== undefined ? { have: got || "no version given" } : {}) };
    });
    return { ...base, list: { at: list.at, count: list.all.size }, rows };
  }

  /** `unpacked`: the most it may be when the server says it packed it for the way (Content-Encoding), which fetch undoes. */
  private async download(path: string, max: number, unpacked = max): Promise<Buffer> {
    const base = this.base(), host = new URL(base).host, chunks: Uint8Array[] = [];
    const tooBig = new Error(`What ${host} sent is bigger than it should be. Nothing was kept`);
    let r: Response, size = 0;
    try {
      r = await fetch(`${base}${path}`, { redirect: "error", signal: AbortSignal.timeout(WAIT_MS), headers: { "user-agent": "Qixi" } });
      if (r.ok && r.body) for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) {
        if ((size += c.length) > (r.headers.get("content-encoding") ? unpacked : max)) throw tooBig;
        chunks.push(c);
      }
    } catch (e) {
      if (e === tooBig) throw e;
      throw new Error(`Couldn't get it from ${host}. Are you online? Everything else works without it, and nothing was changed`);
    }
    if (!r.ok) throw new Error(`${host} answered ${r.status}, so nothing was downloaded. Try again later`);
    return Buffer.concat(chunks);
  }

  private async one<T>(what: string, f: () => Promise<T>): Promise<T> {
    if (this.busy) throw new Error(`Already busy with ${this.busy}: try again when that is done`);
    this.busy = what;
    try {
      return await f();
    } finally {
      this.busy = undefined;
    }
  }

  getList(): Promise<ArduinoMethods["arduino.getList"]["result"]> {
    return this.one("Arduino's list", async () => {
      const text = await this.download("/libraries/library_index.json.gz", LIST_PACKED, LIST_MAX).then(
        // Unpacked already where the server says it is gzip as it sends it (Content-Encoding): fetch undoes that.
        (b) => (b[0] === 0x1f && b[1] === 0x8b ? promisify(gunzip)(b, { maxOutputLength: LIST_MAX }) : b),
      ).catch((e: NodeJS.ErrnoException) => {
        throw e.code?.startsWith("Z_") || e.code === "ERR_BUFFER_TOO_LARGE" ? new Error("What came isn't Arduino's list of libraries. Nothing was changed") : e;
      });
      const file = this.lists()[0]!, tmp = `${file}.${randomBytes(6).toString("hex")}`;
      mkdirSync(dirname(file), { recursive: true });
      try {
        writeFileSync(tmp, text, { flag: "wx" });
        const { size } = await readApart(tmp).catch(() => {
          throw new Error("What came isn't Arduino's list of libraries. Nothing was changed");
        });
        renameSync(tmp, file);
        return { at: statSync(file).mtime.toISOString(), count: size };
      } finally {
        rmSync(tmp, { force: true });
      }
    });
  }

  /** All that adding one library would download, itself first; every reason not to that is known beforehand is said here. */
  private async plan(p: { name: string; version: string }): Promise<{ all: Entry[]; unknown: string[]; into: string }> {
    const list = await this.list(), e = list?.all.get(p.name);
    if (!list || !e) throw new Error(`Arduino's list on this computer has no library "${String(p.name).slice(0, 100)}"`);
    // What the person saw is what they get.
    if (e.version !== p.version) throw new Error(`The list now has ${e.name} ${e.version}, not ${String(p.version).slice(0, 40)}: look it up again`);
    const have = this.installed(), into = join(this.book(), "libraries");
    if (have.has(e.name)) throw new Error(`${e.name} is in the Arduino folder already (${have.get(e.name) || "no version given"}). It is left as it is; the Arduino IDE can update it`);
    const w = this.with(list.all, e, have), all = [e, ...w.needs];
    if (all.length > TOGETHER_MAX) throw new Error(`${e.name} needs ${all.length - 1} other libraries, more than are added at once: use the Arduino IDE`);
    const folders = all.map((x) => folderOf(x.name).toLowerCase()), twice = folders.findIndex((f, i) => folders.indexOf(f) !== i);
    if (twice >= 0) throw new Error(`${all[twice]!.name} would go into the same folder as another library it comes with. Nothing was downloaded`);
    for (const x of all) {
      if (x.bytes > LIBRARY_MAX) throw new Error(`${x.name} is ${Math.round(x.bytes / 1e6)} MB, more than is added here: use the Arduino IDE`);
      const to = join(into, folderOf(x.name));
      if (lstatSync(to, { throwIfNoEntry: false })) throw new Error(`There is something else at ${to}, where ${x.name} would go. It is left as it is, and nothing was downloaded`);
    }
    return { all, unknown: w.unknown, into };
  }

  /** `seen`: what the person said yes to, as `exactly` puts it. */
  add(p: ArduinoMethods["arduino.add"]["params"], seen?: string): Promise<ArduinoMethods["arduino.add"]["result"]> {
    return this.one(String(p.name).slice(0, 100), async () => {
      const { all, into } = await this.plan(p);
      if (seen !== undefined && exactly(all) !== seen) throw new Error(`${all[0]!.name}, or what it brings with it, changed since the person was asked. Nothing was downloaded; look it up again`);
      const got: { x: Entry; files: ReturnType<typeof unpackLibrary> }[] = [];
      for (const x of all) {
        const zip = await this.download(x.url.slice(ARDUINO.length), x.bytes);
        if (zip.length !== x.bytes || createHash("sha256").update(zip).digest("hex") !== x.sha256) throw new Error(`${x.name} isn't what Arduino's list says it should be (its size or checksum differs). Nothing was added; try again, or get the newest list first`);
        try {
          got.push({ x, files: unpackLibrary(zip) });
        } catch (err) {
          throw new Error(`${x.name} can't be unpacked safely: ${(err as Error).message}. Nothing was added`);
        }
      }
      mkdirSync(into, { recursive: true });
      // What it needs first: a stop in between leaves no library without what it needs.
      const added: { name: string; version: string }[] = [];
      for (const { x, files } of got.reverse()) {
        const tmp = join(into, `.qixi-${randomBytes(6).toString("hex")}`), to = join(into, folderOf(x.name));
        try {
          for (const f of files) {
            const at = resolve(tmp, f.path);
            mkdirSync(dirname(at), { recursive: true });
            writeFileSync(at, f.data, { flag: "wx", mode: 0o644 });
          }
          if (existsSync(to)) throw new Error(`There is something else at ${to} by now: ${x.name} wasn't added`);
          renameSync(tmp, to);
        } finally {
          rmSync(tmp, { recursive: true, force: true });
        }
        added.unshift({ name: x.name, version: x.version });
      }
      return { added, into };
    });
  }

  handlers(host: ArduinoHost): { [M in keyof ArduinoMethods]: (p: ArduinoMethods[M]["params"], client: { actor: Actor }) => ArduinoMethods[M]["result"] | Promise<ArduinoMethods[M]["result"]> } {
    const reasonOf = (why: string | undefined) => {
      const reason = why === undefined ? "" : plain(why).slice(0, 500);
      if (!reason) throw new Error("Say why: your person reads it on the card that asks them");
      return reason;
    };
    const from = () => new URL(this.base()).host;
    return {
      "arduino.find": (p) => this.find(p),
      "arduino.getList": async (p, c) => {
        if (c.actor.kind !== "human") await host.ask(c, { title: "Get Arduino's list of libraries", detail: `From ${from()}, about 6 MB. It says which libraries there are; none is added by it.`, reason: reasonOf(p.why) });
        return this.getList();
      },
      "arduino.add": async (p, c) => {
        if (c.actor.kind === "human") return this.add(p);
        const reason = reasonOf(p.why), { all, unknown, into } = await this.plan(p), x = all[0]!;
        await host.ask(c, {
          title: `Add the Arduino library ${plain(x.name)} ${x.version}`,
          detail: [...arduinoFacts(x), ...all.slice(1).flatMap((n) => ["", `Brings with it, because it needs it: ${plain(n.name)} ${n.version}`, ...arduinoFacts(n)]), "", ...(unknown.length ? [`It also names ${unknown.map(plain).join(", ")}, which isn't in the list`] : []), `From: ${from()}, checked against Arduino's list`, `Into: ${into}`].join("\n"),
          reason,
        });
        return this.add(p, exactly(all));
      },
    };
  }
}
