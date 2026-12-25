/**
 * Editing a cell's text files by hand (batch 46 item 15, D0534): the notes and the Verilog someone writes. A program's
 * sources go through `code.write` (live-run.ts), with the same rule: a file that is there is only written over by one
 * who says which text they read (its hash), so a later save never silently wins.
 *
 * Everything else in a cell is kept by Qixi itself and changed in its own window: `files.text` says so before an edit.
 */
import type { Actor } from "./provenance.ts";

/** Who wrote a file last, and why, where Qixi kept it. */
export interface Written {
  by: Actor;
  at: string;
  why?: string;
  /** The file isn't what they wrote any more: something else than Qixi changed it since. */
  since?: boolean;
}

/** A text file as it is now, for one who may want to change it. */
export interface TextFile {
  text: string;
  /** Of the text: `baseHash` of the write that changes it. */
  hash: string;
  /** Why this one can't be changed here, or not by the one asking, in plain words. */
  readOnly?: string;
  /** What a change brings with it: Verilog a person allowed asks again. */
  note?: string;
  written?: Written;
}

export interface TextEditMethods {
  /** A text file of the open cell and whether the one asking may change it. */
  "files.text": { params: { root: "design" | "kb" | "workspace"; path: string }; result: TextFile };
  /** Write one whole. `baseHash`: the hash it was read at; the write is refused when the file is another one by now. */
  "files.write": { params: { root: "design" | "kb" | "workspace"; path: string; text: string; baseHash: string; /** Refused when another cell is open by now. */ cell?: string; why?: string }; result: TextFile };
}
