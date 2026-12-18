/**
 * Asked the first time (D0144, D0145): before a person's own images or voice
 * go to a host off this computer, they say yes once for that host. Kept per
 * person in `cloud-consent.json` in Zhinü's config folder; a different host
 * asks again. Nothing secret in it.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export type ConsentWhat = "images" | "voice";

interface ConsentFile {
  schemaVersion: 1;
  /** person → what → host → when they said yes */
  people: Record<string, Partial<Record<ConsentWhat, Record<string, string>>>>;
}

export class ConsentStore {
  readonly file: string;
  private data: ConsentFile;

  constructor(configDir = process.env.ZHINU_CONFIG_DIR ?? join(homedir(), ".config", "zhinu")) {
    this.file = join(configDir, "cloud-consent.json");
    try {
      const raw = JSON.parse(readFileSync(this.file, "utf8")) as ConsentFile;
      this.data = raw?.schemaVersion === 1 && raw.people ? raw : { schemaVersion: 1, people: {} };
    } catch {
      this.data = { schemaVersion: 1, people: {} };
    }
  }

  allowed(person: string, what: ConsentWhat, host: string | undefined): boolean {
    return !host || !!this.data.people[person]?.[what]?.[host];
  }

  allow(person: string, what: ConsentWhat, host: string, at: string): void {
    const p = (this.data.people[person] ??= {});
    (p[what] ??= {})[host] = at;
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(this.data, null, 2)}\n`);
    renameSync(tmp, this.file);
  }
}

/** The error a server method throws when the person hasn't agreed yet; the page asks and retries. */
export const consentNeeded = (what: ConsentWhat, host: string, label: string) =>
  new Error(`CONSENT_NEEDED ${what} ${host}: your ${what === "images" ? "images" : "voice"} would go to ${label} (${host}, off this computer) for the first time. Allow it in the chat first.`);
