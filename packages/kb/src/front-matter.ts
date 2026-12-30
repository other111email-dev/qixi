/**
 * Where a page's first part (its front matter, YAML) begins and ends: `---`, then everything up to the next line that
 * starts with `---` or `...` and has nothing after it. The one rule: every reader takes it from here, and so does what
 * limits its size before it is read (server project-copy/files.ts, Qixi Q0063). Group 1 is the YAML.
 */
export const FRONT_MATTER = /^---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;
