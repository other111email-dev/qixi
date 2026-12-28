/**
 * A chat is its person's own in Qixi, from owners too (Q0079). The chat's own methods see to that; this is for every
 * other way to a file: Files, a plot, `/kb-file/`. Only where people sign in; whoever runs the machine can read the disk.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { FolderListing } from "@zhinu/core";
import type { Named } from "./access/store.ts";
import { type ChatMeta, readIndex, theirs } from "./chat-folder.ts";

/** Where a path of the knowledge base (with "/") is in a folder of chats, and in which; undefined: not in one. */
function placeIn(kb: string, rel: string): { dir: string; rest: string } | undefined {
  const parts = rel.split("/").filter((p) => p && p !== "."), low = parts.map((p) => p.toLowerCase());
  // Copies a migration kept of the chats, or of their list.
  if (low[0] === "_kb" && low.some((p) => p === "chat" || p.startsWith("chat-") || p.startsWith("untangle-"))) return { dir: join(kb, "chat"), rest: "a copy" };
  // Older layouts have one in a cell's view. A project or cell that is only called "chat" holds no chats.
  const i = low.findIndex((p, n) => p === "chat" && (n === 0 || ["index.json", "transcript.jsonl", "chats"].some((f) => existsSync(join(kb, ...parts.slice(0, n + 1), f)))));
  return i < 0 ? undefined : { dir: join(kb, ...parts.slice(0, i + 1)), rest: parts.slice(i + 1).join("/") };
}

/** Whether `person` may not read this file of the knowledge base, because it holds what someone else wrote in a chat. */
export function chatFilesOf(kb: string, person: Named): (rel: string) => boolean {
  const lists = new Map<string, ChatMeta[] | undefined>();
  const chatsIn = (dir: string) => {
    if (!lists.has(dir)) {
      try {
        lists.set(dir, readIndex(dir).chats);
      } catch {
        lists.set(dir, undefined); // whose they are can't be read
      }
    }
    return lists.get(dir);
  };
  return (rel) => {
    const at = placeIn(kb, rel);
    if (!at || !at.rest || at.rest === "README.md") return false;
    // Shared rooms are read through their own methods only: those keep from an agent what waits for its person (Q0122). So is the task list (Q0125).
    if (/^(rooms|tasks)(\/|$)/i.test(at.rest)) return true;
    const all = chatsIn(at.dir);
    if (!all) return true;
    if (all.every((c) => theirs(c, person))) return false;
    // Boards and drawings are everyone's; the list has every title, and a picture's name doesn't say whose it is.
    if (/^(ink|whiteboards)(\/|$)/i.test(at.rest)) return false;
    const c = all.find((x) => x.file.toLowerCase() === at.rest.toLowerCase());
    return !(c && theirs(c, person)) && !["chats", "trash", "attachments"].includes(at.rest.toLowerCase());
  };
}

export const NOT_YOUR_CHAT = "Chats are private to each person: that file has someone else's";

/** A files.list answer without what is in other people's chats. */
export function withoutChats(all: FolderListing, not: (root: "design" | "kb", path: string) => boolean): FolderListing {
  const of = <T extends { files: { path: string }[] }>(root: "design" | "kb", x: T): T => ({ ...x, files: x.files.filter((f) => !not(root, f.path)) });
  return { ...all, ...(all.kb ? { kb: of("kb", all.kb) } : {}), ...(all.design ? { design: of("design", all.design) } : {}) };
}
