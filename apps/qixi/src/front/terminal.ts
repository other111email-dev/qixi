/**
 * The knowledge bases of a server with several, for whoever runs the machine (Q0119): run by `sudo qixi-server kbs`, as Qixi's user.
 * They are named by their address and nothing says whose they are: names and people are their people's.
 *
 *   list          each with its size, its format and when it was used last
 *   check <id>    whether it may be removed for good: its people deleted it, or none of them is on this server any more
 *   delete <id>   removes it, with its settings. Only while Qixi is stopped: the front writes the same list
 */
import { existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { AccessStore } from "@zhinu/server/access";
import { folderBytes } from "@zhinu/server/limits";
import { type Found, found, type KbEntry, KbList, SHARED } from "./kbs.ts";

type State = "in use" | "deleted" | "nobody left";
export interface OnDisk {
  id: string;
  state: State;
  bytes: number;
  format?: number;
  used?: string;
}

/** `sizes`: each is a Linux user of its own (Q0144), and this is what root found in their folders, which are closed to this program. */
export function onServer(o: { config: string; shared: string; dir: string; settings?: string; sizes?: Map<string, Found> }) {
  const kbs = new KbList(o), here = new Set(new AccessStore(o.config).people().map((p) => p.id));
  const all = [...kbs.list(), ...kbs.deleted()];
  const state = (k: KbEntry): State => (k.deleted ? "deleted" : k.id === SHARED || k.people?.some((p) => here.has(p.id)) ? "in use" : "nobody left");
  const find = (id: string): KbEntry => {
    const k = all.find((x) => x.id === id && x.id !== SHARED);
    if (!k) throw new Error(`There is no knowledge base ${id} here`);
    if (state(k) === "in use") throw new Error(`${id} has people in it: they delete it in Your account, Your knowledge bases, or the server admin removes them from this server first`);
    return k;
  };
  return {
    async list(): Promise<OnDisk[]> {
      const out: OnDisk[] = [];
      for (const k of all) {
        // Its process writes a file there when it starts and takes it away when it ends.
        const used = existsSync(k.config) ? statSync(k.config).mtime.toISOString().slice(0, 10) : undefined;
        const f = o.sizes?.get(k.id);
        if (o.sizes) {
          out.push({ id: k.id, state: state(k), bytes: f?.bytes ?? 0, ...(f?.format !== undefined ? { format: f.format } : {}), ...(used ? { used } : {}) });
          continue;
        }
        let format: unknown;
        try {
          format = (JSON.parse(readFileSync(join(k.folder, "_kb/kb.json"), "utf8")) as { kbSchemaVersion?: unknown }).kbSchemaVersion;
        } catch {
          // never opened
        }
        out.push({ id: k.id, state: state(k), bytes: (await folderBytes(k.folder)) + (k.id === SHARED ? 0 : await folderBytes(k.config)), ...(typeof format === "number" ? { format } : {}), ...(used ? { used } : {}) });
      }
      return out;
    },
    check: (id: string): void => void find(id),
    delete(id: string): void {
      const k = find(id);
      // Off the list first: cut off after that, only files stay that nobody reaches.
      kbs.forget(id);
      if (!o.sizes) for (const d of [k.folder, k.config]) rmSync(d, { recursive: true, force: true });
    },
  };
}

if (import.meta.main) {
  const [what, id = ""] = process.argv.slice(2), shared = process.env["ZHINU_KB"]!, config = process.env["ZHINU_CONFIG_DIR"]!;
  try {
    const top = dirname(shared), apart = process.env["QIXI_KB_USERS"] === "1";
    const s = onServer({ ...(apart ? { settings: join(top, "settings"), sizes: found(process.env["QIXI_KBS_FOUND"] ?? "") } : {}), config, shared, dir: process.env["QIXI_KBS_DIR"] || join(dirname(shared), "kbs") });
    if (what === "list") for (const k of await s.list()) console.log(`qixi-server: ${k.id.padEnd(10)}  ${k.state.padEnd(11)}  ${(k.bytes / 1024 / 1024).toFixed(1).padStart(8)} MB  ${k.format === undefined ? "never opened" : `format ${k.format}`}${k.used ? `, last used ${k.used}` : ""}`);
    else if (what === "check") s.check(id);
    else if (what === "delete") (s.delete(id), console.log(`qixi-server: ${id} is removed from the disk`));
    else throw new Error("list, check <id> or delete <id>");
  } catch (e) {
    console.error(`qixi-server: ${(e as Error).message}`);
    process.exitCode = 1;
  }
}
