/**
 * Distributor API keys (D0101): the person's own, never in design files,
 * logs, provenance or chat. Kept in `part-keys.json` in Zhinü's config folder
 * (~/.config/zhinu or $ZHINU_CONFIG_DIR), readable only by this user (0600).
 * In the desktop app the credentials inside are encrypted with the OS
 * keychain (Electron safeStorage: Keychain on macOS, DPAPI on Windows,
 * libsecret/KWallet on Linux), so the file alone is useless elsewhere.
 * Nothing here is ever sent to a client: callers get "configured" or not.
 */
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { OnlineProviderId } from "@zhinu/core";

/** Encryption by the OS keychain, given by the desktop app (Electron safeStorage). */
export interface SecretBox {
  encrypt(plain: string): string;
  decrypt(sealed: string): string;
}

export type Credentials = Record<string, string>;

interface StoredKey {
  addedAt: string;
  /** "keychain": `data` is sealed by the OS keychain; "plain": `data` is the credentials' JSON. */
  sealed: "keychain" | "plain";
  data: string;
  lastError?: string;
}

interface KeyFile<Id extends string> {
  schemaVersion: 1;
  keys: Partial<Record<Id, StoredKey>>;
}

export const KEY_FILE = "part-keys.json";

/** Also used for speech-to-text keys (D0145, `speech-keys.json`): the same rules, another file. */
export class PartKeyStore<Id extends string = OnlineProviderId> {
  readonly file: string;
  private box: SecretBox | undefined;
  private data: KeyFile<Id>;

  constructor(configDir = process.env.ZHINU_CONFIG_DIR ?? join(homedir(), ".config", "zhinu"), box?: SecretBox, fileName = KEY_FILE) {
    this.file = join(configDir, fileName);
    this.box = box;
    try {
      const raw = JSON.parse(readFileSync(this.file, "utf8")) as KeyFile<Id>;
      this.data = raw && raw.schemaVersion === 1 && raw.keys ? raw : { schemaVersion: 1, keys: {} };
    } catch {
      this.data = { schemaVersion: 1, keys: {} };
    }
  }

  /** Where keys are kept: the OS keychain when the desktop app gives one, else the config file. */
  get storage(): "keychain" | "config-file" {
    return this.box ? "keychain" : "config-file";
  }

  has(id: Id): boolean {
    return !!this.data.keys[id];
  }

  info(id: Id): { addedAt?: string; lastError?: string } {
    const k = this.data.keys[id];
    return k ? { addedAt: k.addedAt, ...(k.lastError ? { lastError: k.lastError } : {}) } : {};
  }

  /** The credentials, for an adapter's request only. */
  get(id: Id): Credentials | undefined {
    const k = this.data.keys[id];
    if (!k) return undefined;
    try {
      if (k.sealed === "keychain") {
        if (!this.box) return undefined; // sealed by the desktop app's keychain: not readable by a plain server
        return JSON.parse(this.box.decrypt(k.data)) as Credentials;
      }
      return JSON.parse(k.data) as Credentials;
    } catch {
      return undefined;
    }
  }

  set(id: Id, creds: Credentials, now: string): void {
    const json = JSON.stringify(creds);
    this.data.keys[id] = this.box ? { addedAt: now, sealed: "keychain", data: this.box.encrypt(json) } : { addedAt: now, sealed: "plain", data: json };
    this.save();
  }

  remove(id: Id): void {
    delete this.data.keys[id];
    this.save();
  }

  /** Remember the last problem (a plain message, never containing the key) so the settings can show it. */
  setError(id: Id, message: string | undefined): void {
    const k = this.data.keys[id];
    if (!k || k.lastError === message) return;
    if (message) k.lastError = message;
    else delete k.lastError;
    this.save();
  }

  private save() {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 2) + "\n", { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, this.file);
  }
}

/** Take every credential value out of a message, in case a distributor echoes one back. */
export function scrub(message: string, creds: Credentials | undefined): string {
  let m = message;
  for (const v of Object.values(creds ?? {})) if (v && v.length >= 4) m = m.split(v).join("•••");
  return m.replace(/apiKey=[^&\s]+/gi, "apiKey=•••").replace(/(client_secret|client_id)=[^&\s]+/gi, "$1=•••").slice(0, 300);
}
