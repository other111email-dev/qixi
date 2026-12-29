/** The release version these tests run on: the public copy has RELEASE-NOTES.md at its top, a source checkout has none. */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const notes = join(import.meta.dirname, "../../../RELEASE-NOTES.md");
export const RELEASE: string | undefined = existsSync(notes) ? /^## ([0-9]\S*)/m.exec(readFileSync(notes, "utf8"))![1]! : undefined;
