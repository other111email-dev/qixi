/**
 * Somebody's account is deleted (Qixi Q0400): what one knowledge base keeps for them alone goes for good, by its own process (session.ts,
 * `leaveForGood`). Beside this file's chats: each store of the settings folder has its own `forget`.
 *
 * Everything may be done twice: cut off in the middle, or with something it couldn't do, it is asked for again. What somebody else has, also an
 * earlier or later person of the same name, stays, wherever what is kept says whose it is (access/store.ts, `isOf`).
 */
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ChatExchange } from "@zhinu/core";
import { CHAT_DIR, KB_BACKUPS_DIR, KB_TRASH_DIR } from "@zhinu/kb";
import type { Named } from "./access/store.ts";
import { type ChatMeta, LEGACY_CHAT_ID, readIndex, shownIn, theirs, titleOf, writeIndex } from "./chat-folder.ts";

/** Whose account it was, as the list of people had them. */
export type LeftForGood = Pick<Named, "name" | "before" | "all"> & { id: string };

/** A file of a chat folder as its index names it, or an attachment as an exchange does: never anything outside. */
const CHAT_FILE = /^(?:(?:chats|trash)\/)?[\w-]+\.jsonl$/, ATTACHMENT = /^attachments\/[\w-][\w.-]*$/;
/** Where copies of the chat folder were made: the knowledge base's own backups and its trash. */
const COPIES = new Set([CHAT_DIR, "chat-index-v4"]);

const put = (file: string, text: string) => {
  writeFileSync(`${file}.tmp`, text);
  renameSync(`${file}.tmp`, file);
};
const attached = (x: ChatExchange): string[] => shownIn(x).flatMap((a) => [a.image, a.video]).filter((f): f is string => typeof f === "string" && ATTACHMENT.test(f));
const parsed = (line: string): ChatExchange | undefined => {
  try {
    return JSON.parse(line) as ChatExchange;
  } catch {
    return undefined;
  }
};
const lines = (file: string) => readFileSync(file, "utf8").split("\n").filter(Boolean).map((text) => ({ text, x: parsed(text) }));
/** Whether a file of a chat folder holds a chat, or a copy of one. */
export const hasLines = (name: string) => name.includes(".jsonl");
/** The attachments that a chat's file shows. */
export const attachmentsIn = (file: string): string[] => lines(file).flatMap((l) => (l.x ? attached(l.x) : []));
/** From before each chat was one person's: several people's lines are in it. */
const several = (c: ChatMeta) => c.id === LEGACY_CHAT_ID || !!c.legacy;

/** The chats in one folder, or in a copy of one. `also`: chats of theirs by the id, where a copy has no list of its own. */
function chatsIn(dir: string, who: LeftForGood, also: ReadonlySet<string>, copy: boolean): void {
  const listed = existsSync(join(dir, "index.json")) || !copy, idx = listed ? readIndex(dir) : undefined, chats = idx?.chats ?? [];
  const byFile = new Map(chats.map((c) => [c.file, c])), files = ["", "chats", "trash"].flatMap((sub) => {
    try {
      return readdirSync(join(dir, sub)).filter(hasLines).map((n) => (sub ? `${sub}/${n}` : n));
    } catch {
      return [];
    }
  });
  const goes = new Map<string, string[]>(), pictures = new Set<string>(), kept = new Set<string>();
  for (const file of files) {
    // `<chat>.jsonl`, or a copy beside it (`<chat>.jsonl.before-untangle-…`)
    const plain = file.replace(/\.jsonl.*$/, ".jsonl"), id = plain.replace(/^.*\/|\.jsonl$/g, ""), c = byFile.get(plain) ?? chats.find((x) => x.id === id);
    const all = lines(join(dir, file)), mixed = c ? several(c) : id === LEGACY_CHAT_ID;
    const whole = !mixed && (c ? theirs(c, who) : also.has(id)), one = (x: ChatExchange | undefined) => mixed && !!x && theirs({ by: x.by, person: c?.person }, who);
    const rest = whole ? [] : all.filter(({ x }) => !one(x));
    if (whole || rest.length < all.length) goes.set(file, rest.map((l) => l.text));
    const stay = new Set(rest);
    for (const l of all) if (l.x) for (const a of attached(l.x)) (stay.has(l) ? kept : pictures).add(a);
  }
  // Pictures first: afterwards nothing says any more that they were theirs.
  for (const a of pictures) if (!kept.has(a)) rmSync(join(dir, a), { force: true });
  for (const [file, rest] of goes) {
    if (rest.length) put(join(dir, file), rest.map((l) => `${l}\n`).join(""));
    else rmSync(join(dir, file), { force: true });
  }
  if (!idx || !existsSync(join(dir, "index.json"))) return;
  const next = chats.flatMap((c): ChatMeta[] => {
    if (!several(c)) return theirs(c, who) ? [] : [c];
    if (!CHAT_FILE.test(c.file) || !existsSync(join(dir, c.file))) return theirs(c, who) ? [] : [c];
    const left = lines(join(dir, c.file)).flatMap((l) => (l.x ? [l.x] : []));
    if (!left.length) return [];
    if (!theirs(c, who)) return left.length === c.exchanges ? [c] : [{ ...c, exchanges: left.length, last: left.at(-1)!.at, model: left.findLast((x) => x.note === undefined)?.model ?? "" }];
    // It was called after their first question.
    const { person: _, ...others } = c;
    return [{ ...others, by: left[0]!.by, title: titleOf(left), titleBy: "question", created: left[0]!.at, last: left.at(-1)!.at, model: left.findLast((x) => x.note === undefined)?.model ?? "", exchanges: left.length }];
  });
  if (JSON.stringify(next) !== JSON.stringify(chats)) writeIndex(dir, { ...idx, chats: next });
}

/** Folders of a kind anywhere under `dir`. */
function* copiesIn(dir: string): Generator<string> {
  let within;
  try {
    within = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of within) {
    if (!e.isDirectory() || e.name === ".git" || e.name === "node_modules") continue;
    if (COPIES.has(e.name)) yield join(dir, e.name);
    else yield* copiesIn(join(dir, e.name));
  }
}

/** Every chat of theirs in a knowledge base, in the chats' trash too, with its pictures and videos; and in the copies Qixi keeps inside the knowledge base. */
export function chatsLeave(kb: string, who: LeftForGood): void {
  const dir = join(kb, CHAT_DIR), copies = () => [KB_BACKUPS_DIR, KB_TRASH_DIR].flatMap((d) => [...copiesIn(join(kb, d))]);
  // The copies first: only the list of the folder itself says whose a copy's files are.
  const ids = new Set(existsSync(join(dir, "index.json")) ? readIndex(dir).chats.filter((c) => !several(c) && theirs(c, who)).map((c) => c.id) : []);
  for (const c of copies()) chatsIn(c, who, ids, true);
  if (!existsSync(dir)) return;
  chatsIn(dir, who, ids, false);
  // Writing the list of an old format keeps the one before it as a copy: that one again.
  for (const c of copies()) if (c.endsWith("chat-index-v4")) chatsIn(c, who, ids, true);
}
