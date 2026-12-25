/** Where a program's source is kept: read and written through the session (D0534). Apart from the window, for its test. */
import type { SessionClient, TextFile } from "@zhinu/core";
import type { TextPlace } from "./drafts.ts";

export function programPlace(client: Pick<SessionClient, "call">, at: { cell: string; cellName: string; program: string; file: string }): TextPlace {
  const { cell, cellName, program, file } = at;
  return {
    key: `${cell}\ncode\n${program}\n${file}`, name: file, cell, cellName, program,
    // What this write left, from its own answer. Read again, the file could be someone else's by then, and theirs would pass for saved.
    write: async (text, hash): Promise<TextFile> => {
      const w = (await client.call("code.write", { program, files: { [file]: text }, fileHashes: { [file]: hash }, cell })).wrote![file]!;
      return { text, ...w };
    },
  };
}
