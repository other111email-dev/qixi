/**
 * "Keep this" (Zhinü D0460): a quote from a chat, or ink or a whiteboard, becomes a knowledge item with the cell,
 * so the raw conversation can go. Asked for in the chat only (no button); the agent calls `kb.keep`.
 *
 *   projects/<p>/<cell>/knowledge/kept/<slug>.md              the item (kind "kept"): caption, what it is about,
 *                                                             where it came from (provenance back to the source)
 *   projects/<p>/<cell>/knowledge/kept/<slug>-snapshot.json   what the source held when it was kept (strokes, shapes, the quote)
 *
 * Both are written through the knowledge base engine (`writeNode`: checks, ownership, provenance from the caller,
 * D0108, D0111), so recall (kb_about, kb search) finds the item after the board, ink or chat is deleted.
 */
import { cellNameOf } from "@zhinu/kb";
import { existsSync } from "node:fs";
import { join, relative, sep } from "node:path";
import type { Actor, KeepSource } from "@zhinu/core";
import { isAgentRules, openKb, writeNode } from "@zhinu/kb-host";
import { writerOf } from "./units.ts";

const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "kept";

export async function keepThis(workspace: string, itemDir: string, req: { caption: string; source: KeepSource; snapshot?: unknown }, actor: Actor, now = new Date().toISOString()): Promise<{ id: string; path: string; message: string }> {
  const caption = req.caption.trim();
  if (!caption) throw new Error("Keeping something needs a caption: what it is, in a few words");
  const item = relative(workspace, itemDir).split(sep).join("/");
  if (!item || item.startsWith("..")) throw new Error("That cell isn't in this knowledge base");
  // A note captioned "Claude" isn't claude.md, which agents would read as rules (on a Mac's or Windows' disk).
  const s = slug(caption), base = isAgentRules(`${s}.md`) ? `note-${s}` : s;
  let name = base;
  for (let n = 2; existsSync(join(itemDir, "knowledge", "kept", `${name}.md`)); n++) name = `${base}-${n}`;
  const dir = `${item}/knowledge/kept`;
  const id = `kept-${slug(cellNameOf(item))}-${name}`;
  const writer = writerOf(actor);
  const src = req.source;
  const from = src.kind === "chat" ? `chat ${src.title ? `"${src.title}" ` : ""}(${src.id})` : src.kind === "whiteboard" ? `whiteboard ${src.title ? `"${src.title}" ` : ""}(${src.id})` : `ink on ${src.title ?? src.id}`;
  const snapshotPath = `${dir}/${name}-snapshot.json`;
  const snap = await writeNode(workspace, {
    path: snapshotPath,
    node: { id: `${id}-snapshot`, kind: "kept-snapshot", schemaVersion: 1, of: id, source: src, at: now, ...(req.snapshot !== undefined ? { snapshot: req.snapshot } : {}), ...(src.quote ? { quote: src.quote } : {}) },
  }, writer);
  if (!snap.written) throw new Error(snap.message);
  const body = [
    caption,
    "",
    ...(src.quote ? [...src.quote.split("\n").map((l) => `> ${l}`), ""] : []),
    `Kept from the ${from} on ${now.slice(0, 10)}; what it held then is in [${name}-snapshot.json](${name}-snapshot.json).`,
  ].join("\n");
  const r = await writeNode(workspace, {
    path: `${dir}/${name}.md`,
    node: { id, kind: "kept", title: caption, about: [{ design: item }], source: { kind: src.kind, id: src.id, ...(src.title ? { title: src.title } : {}) }, snapshot: `${name}-snapshot.json`, kept: now },
    body,
  }, writer);
  if (!r.written) throw new Error(r.message);
  await openKb(workspace); // the index has it, so recall finds it now
  return { id, path: `${dir}/${name}.md`, message: `Kept "${caption}" with ${cellNameOf(item)} (${dir}/${name}.md)${r.message ? `: ${r.message}` : ""}` };
}
