/**
 * Notes shown on the sheet and picked per export (Qixi Q0026, batch 33 m3). A note is a knowledge node with a place on
 * a page; these tools write one, edit, move or hide it, and pick which notes an export carries (KiCad, PDF, the fab
 * package), proposing a set from the export's purpose (plain code: proposeNotePick) and saying what it left out.
 * Exported text is derived from the nodes; a new note starts ticked for KiCad only (Q0028); an `internal` note is never proposed.
 */
import { EXPORT_TARGETS, NOTE_AUDIENCES, type NotePlace, notePickOf, proposeNotePick, type Project, sheetInstances, type ShownNote, shownNotes } from "@zhinu/core";
import { z } from "zod";
import { aboutOf } from "./knowledge-node-tools.ts";
import type { ToolContext, ToolDef } from "./tools.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

async function design(ctx: ToolContext): Promise<Project> {
  const p = await ctx.project();
  if (!p) throw new Error("No cell is open. Use list_cells and open_cell first.");
  return p;
}
const dispatch = (ctx: ToolContext, commands: unknown[], why: string) => ctx.call("dispatch", { commands: commands as never, why });

/** A page by its file key, its instance path, its name, or "1", "2" (page numbers in the order the cell lists them). */
function pageOf(p: Project, page: string | undefined): string {
  if (!page) return p.rootFile;
  if (p.sheets[page]) return page;
  const inst = sheetInstances(p);
  const byPath = inst.find((i) => i.path === page);
  if (byPath) return byPath.file;
  const n = Number(page);
  const files = [...new Set(inst.map((i) => i.file))];
  if (Number.isInteger(n) && n >= 1 && n <= files.length) return files[n - 1]!;
  const byName = Object.values(p.sheets).find((d) => d.pageName?.toLowerCase() === page.toLowerCase() || d.file.toLowerCase() === `${page.toLowerCase()}.kicad_sch`);
  if (byName) return byName.file;
  throw new Error(`No page "${page}" (pages: ${files.join(", ")})`);
}

const line = (n: ShownNote) => `${n.id.slice(0, 8)}  [${n.kind}${n.audience !== "everyone" ? `, ${n.audience}` : ""}] page ${n.place.page} at (${n.place.at.x}, ${n.place.at.y})${n.about.length ? ` about ${n.about.join(", ")}` : ""}: “${n.text.replace(/\n/g, " / ").slice(0, 80)}”`;

/** A note by its id or the first characters of it. */
function noteId(p: Project, id: string): string {
  const all = shownNotes(p, { retired: true });
  const hit = all.find((n) => n.id === id) ?? all.find((n) => n.id.startsWith(id));
  if (hit) return hit.id;
  if (p.knowledge[id] || p.knowledgeNodes?.[id]) return id;
  throw new Error(`No note ${id}: list them with sheet_notes`);
}

export const NOTE_TOOLS: ToolDef[] = [
  tool(
    "sheet_notes",
    "Notes shown on the sheet (Qixi Q0026): knowledge nodes with a place on a page, drawn on the sheet (the Sheet notes chip shows or hides them, Q0028). List them (no action), or `add` one (text, page, x, y in mm; about: parts, pins or nets it concerns; audience: everyone, fab, assembly, review or internal), `edit` its words or audience, `move` it, `show` an existing knowledge node (a fact's id) at a place, `hide` it from the sheet (it stays knowledge), `remove` a note you wrote (retired, Qixi Q0032: off the sheet and every export, kept in the knowledge with who, when and why; never deleted), or `restore` a removed one (ticked again for the exports it left). `list` with retired: true lists removed notes too. Notes are knowledge: write one statement per note, in the original words when porting (a translation beside it in the text). Mark anything not for other people `internal`.",
    {
      action: z.enum(["list", "add", "edit", "move", "show", "hide", "remove", "restore"]).default("list"),
      id: z.string().optional().describe("The note (edit, move, show, hide, remove, restore): its id or first 8 characters"),
      retired: z.boolean().optional().describe("list: include removed (retired) notes"),
      why: z.string().optional().describe("remove: why, kept in the note's history"),
      text: z.string().optional(),
      page: z.string().optional().describe("Page: file, instance path, page name or number (default the first page)"),
      x: z.number().optional(),
      y: z.number().optional(),
      size: z.number().positive().optional().describe("Letter height in mm (default 1.27)"),
      about: z.array(z.string()).optional().describe('What it concerns: "R4", "U1.3", "VIN"'),
      audience: z.enum(NOTE_AUDIENCES).optional(),
    },
    async (a, ctx) => {
      const p = await design(ctx);
      const place = (): NotePlace => {
        if (a.x === undefined || a.y === undefined) throw new Error("Give x and y (mm on the page)");
        return { page: pageOf(p, a.page), at: { x: a.x, y: a.y }, ...(a.size ? { style: { size: a.size } } : {}) };
      };
      switch (a.action) {
        case "list": {
          const all = shownNotes(p, { retired: !!a.retired });
          return all.length ? [`${all.length} note${all.length === 1 ? "" : "s"} on the sheet${a.retired ? " (removed ones marked)" : ""}:`, ...all.map((n) => `${line(n)}${n.retired ? " (removed)" : ""}`)].join("\n") : "No notes are shown on the sheet. Add one with action add, or show a knowledge node with action show.";
        }
        case "add": {
          if (!a.text) throw new Error("Give the text");
          const about = (a.about ?? []).map((s) => aboutOf(p, s)).filter((x) => x.subject);
          const members = about.map((x) => (x.subject!.startsWith("net:") && x.alias ? { type: "net" as const, name: x.alias } : subjectMember(x.subject!))).filter((m): m is NonNullable<typeof m> => !!m);
          await dispatch(ctx, [{ type: "note.add", args: { text: a.text, place: place(), about: members, ...(a.audience ? { audience: a.audience } : {}) } }], "a note on the sheet");
          return `Added the note on page ${pageOf(p, a.page)} at (${a.x}, ${a.y}). It's knowledge (unverified until the person verifies it) and shows on the sheet. New notes start ticked for the KiCad export (not PDF or fab); notes_for_export changes the picks, and a note marked internal is never exported (Q0028).`;
        }
        case "edit": {
          if (!a.id) throw new Error("Which note? Give its id");
          if (!a.text && !a.audience) throw new Error("Give the new text or audience");
          await dispatch(ctx, [{ type: "note.edit", args: { id: noteId(p, a.id), ...(a.text ? { text: a.text } : {}), ...(a.audience ? { audience: a.audience } : {}) } }], "edit a note");
          return "Edited the note (the knowledge node itself).";
        }
        case "move":
        case "show": {
          if (!a.id) throw new Error("Which note? Give its id");
          await dispatch(ctx, [{ type: "note.place", args: { id: noteId(p, a.id), place: place() } }], a.action === "move" ? "move a note" : "show a note on the sheet");
          return a.action === "move" ? "Moved the note." : "The node now shows on the sheet.";
        }
        case "hide": {
          if (!a.id) throw new Error("Which note? Give its id");
          await dispatch(ctx, [{ type: "note.place", args: { id: noteId(p, a.id), place: null } }], "hide a note from the sheet");
          return "Hidden from the sheet; it stays in the knowledge.";
        }
        case "remove": {
          if (!a.id) throw new Error("Which note? Give its id");
          await dispatch(ctx, [{ type: "note.remove", args: { id: noteId(p, a.id), ...(a.why ? { why: a.why } : {}) } }], "remove a note from the sheet");
          return "Removed from the sheet and every export pick. It stays in the knowledge, retired (who, when, why kept); action restore brings it back.";
        }
        case "restore": {
          if (!a.id) throw new Error("Which note? Give its id");
          await dispatch(ctx, [{ type: "note.restore", args: { id: noteId(p, a.id) } }], "restore a removed note");
          return "Restored: on the sheet again, ticked again for the exports it left.";
        }
      }
    },
  ),

  tool(
    "notes_for_export",
    "Which notes on the sheet an export carries (Qixi Q0026): KiCad (as sheet text), pdf (on the printed pages), fab (the fab package's notes file). A new note starts ticked for KiCad and unticked for PDF and fab (Q0028); a note marked internal is never proposed. Without `pick` it lists the notes, the pick remembered for the target, and a proposed set from `purpose` (\"fab PDF: assembly notes only\") with what it left out and why. With `pick` (note ids; [] for none) it remembers that set for the target; the next export of that kind writes exactly those. Tell the person how many notes go out and which, and what you left out.",
    {
      target: z.enum(EXPORT_TARGETS),
      purpose: z.string().optional().describe('What the export is for, e.g. "for the assembler", "review copy for Ann"'),
      pick: z.array(z.string()).optional().describe("Note ids (or first 8 characters) to remember for this target"),
      proposed: z.boolean().optional().describe("Remember the proposed set as the pick"),
    },
    async ({ target, purpose, pick, proposed }, ctx) => {
      const p = await design(ctx);
      const all = shownNotes(p);
      const prop = proposeNotePick(p, target, purpose ?? "");
      if (pick || proposed) {
        const ids = pick ? pick.map((id) => noteId(p, id)) : prop.notes.map((n) => n.id);
        await dispatch(ctx, [{ type: "note.pick", args: { target, notes: ids, ...(purpose ? { purpose } : {}) } }], `notes for the ${target} export`);
        const chosen = all.filter((n) => ids.includes(n.id));
        const left = all.filter((n) => !ids.includes(n.id));
        return [`The ${target} export will carry ${chosen.length} note${chosen.length === 1 ? "" : "s"}${chosen.length ? ":" : "."}`, ...chosen.map(line), ...(left.length ? [`Left out (${left.length}):`, ...left.map((n) => `${line(n)}${prop.leftOut.find((l) => l.note.id === n.id) ? ` (${prop.leftOut.find((l) => l.note.id === n.id)!.why})` : ""}`)] : [])].join("\n");
      }
      const was = notePickOf(p, target);
      return [
        all.length ? `${all.length} note${all.length === 1 ? "" : "s"} shown on the sheet:` : "No notes are shown on the sheet.",
        ...all.map(line),
        was ? `Remembered for ${target}: ${was.notes.length ? was.notes.map((id) => id.slice(0, 8)).join(", ") : "none"}${was.purpose ? ` (${was.purpose})` : ""}.` : `Nothing picked for ${target} yet: its export carries no notes.`,
        `Proposed for ${target}${purpose ? ` (${purpose})` : ""}: ${prop.notes.length ? prop.notes.map((n) => n.id.slice(0, 8)).join(", ") : "none"}.`,
        ...(prop.leftOut.length ? ["Left out:", ...prop.leftOut.map((l) => `${line(l.note)} (${l.why})`)] : []),
        "Pick with notes_for_export { target, pick: [ids] } or { proposed: true }.",
      ].join("\n");
    },
  ),

  tool(
    "export_pdf",
    "Write the open cell's schematic as PDF, one file per page, with the notes picked for the PDF export (notes_for_export target pdf; none unless picked). Tell the person where the files are and how many notes went out.",
    {},
    async (_a, ctx) => {
      await design(ctx);
      const r = await ctx.call("cell.exportPdf", {});
      return `Wrote ${r.files.length} PDF page${r.files.length === 1 ? "" : "s"} to ${r.dir}: ${r.files.join(", ")}. Notes: ${r.notes}.`;
    },
  ),
];

/** `part:<id>` / `pin:<id>.<n>` / `net:<id>.<n>` / `net-name:<name>` → the member note.add takes. */
function subjectMember(s: string): { type: "symbol"; id: string } | { type: "pin"; id: string; pin: string } | { type: "net"; name: string; anchor?: string } | undefined {
  const i = s.indexOf(":");
  const k = s.slice(0, i), v = s.slice(i + 1);
  if (k === "part") return { type: "symbol", id: v };
  if (k === "pin") {
    const j = v.lastIndexOf(".");
    return j > 0 ? { type: "pin", id: v.slice(0, j), pin: v.slice(j + 1) } : undefined;
  }
  if (k === "net-name") return { type: "net", name: v };
  return undefined;
}
