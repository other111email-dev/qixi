/**
 * Who has which role (D0069), from roles.json in ~/.config/zhinu (or
 * $ZHINU_CONFIG_DIR): { "default": "engineer", "people": { "Tia": "technician" } }.
 * No file = everyone is an engineer, so single-user use is unchanged. Read at
 * each connection, so edits apply without a restart. Not settable over the
 * session: this is a local workflow guard, not authentication.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type Role, roleFor, RolesConfig } from "@zhinu/core";

export class RolesStore {
  private file: string;

  constructor(configDir = process.env.ZHINU_CONFIG_DIR ?? join(homedir(), ".config", "zhinu")) {
    this.file = join(configDir, "roles.json");
  }

  roleFor(person: string | undefined): Role {
    let text: string;
    try {
      text = readFileSync(this.file, "utf8");
    } catch {
      return roleFor(undefined, person);
    }
    // A broken file must not hand out more rights than it meant to: refuse to guess.
    const parsed = RolesConfig.safeParse(JSON.parse(text));
    if (!parsed.success) throw new Error(`${this.file}: ${parsed.error.message}`);
    return roleFor(parsed.data, person);
  }
}
