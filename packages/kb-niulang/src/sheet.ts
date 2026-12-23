/**
 * Sheet metal's flat pattern over a knowledge base (batch 21 item G, Niulang D0186, D0187): `sheet.flat`. The sheet is
 * worked out from the body's features (body.ts `stepsOf`, sheet-metal.ts), laid flat, joined into one outline by the
 * engine (`flatPattern`) and written as a DXF (drawing-out.ts `writeDxf`) into the item's exports.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cellExportPath, dfmWords, drawingSvg, type Engine, type EngineMethods, flatDrawing, flatHoles, flatPieces, flatWords, isBodyOp, type Methods, sheetMetalDfm, sheetUs, writeDxf } from "@niulang/core";
import { sheetTechnologyOrWhy } from "./sheet-tech.ts";
import type { NiulangData } from "./kb.ts";
import { stepsOf } from "./body.ts";

type H<M extends keyof Methods> = (p: Methods[M]["params"]) => Promise<Methods[M]["result"]>;

export interface SheetContext {
  root: string;
  open(): Promise<{ data: NiulangData }>;
  engine(): Promise<Engine>;
  touch?(rel: string): void;
}

const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "x";

export function sheetCommands(ctx: SheetContext) {
  const flat: H<"sheet.flat"> = async ({ item, body, out, write, by }) => {
    const { data: d } = await ctx.open();
    const trees = [...d.trees.values()].filter((t) => (body ? t.value.body === body : !item || t.item === item || d.items.get(t.item ?? "")?.value.title.toLowerCase() === item.toLowerCase()));
    if (!trees.length) throw new Error(body ? `no body "${body}" with features` : `no part "${item ?? ""}" with features`);
    let found: { t: (typeof trees)[number]; sheet: NonNullable<ReturnType<typeof stepsOf>["sheet"]> } | undefined;
    const others: string[] = [];
    for (const t of trees) {
      const r = stepsOf(ctx.root, d, t.value.body, t.value);
      if (!r.sheet) continue;
      if (found) others.push(t.value.body);
      else found = { t, sheet: r.sheet };
    }
    if (!found) throw new Error(`${body ?? item ?? "that part"} has no sheet metal: a sheet body starts with a base flange`);
    const { t, sheet } = found;
    const pieces = flatPieces(sheet);
    const e = await ctx.engine();
    // The finished body (Niulang D0207): built (the engine's cache makes this cheap) and each panel and bend read from it,
    // so cut-outs made after the sheet features are in the flat pattern and it is what was made; a body that won't build
    // falls back to the stored STEP, then to the sheet's own description.
    let shape: string | undefined;
    let cutouts = false;
    {
      const { steps: all } = stepsOf(ctx.root, d, t.value.body, t.value);
      // The part before anything moved or scaled it whole (Niulang 0240): that is where its sheet is worked out.
      const moves = sheet.moved ? all.findIndex((s) => !s.skip && s.op === "direct" && isBodyOp(s.kind)) : -1;
      const steps = moves >= 0 ? all.slice(0, moves) : all;
      const b = await e.call("build", { steps }, { by, label: `${t.value.body} for its flat pattern` }).catch(() => undefined);
      if (b?.shape && b.steps.every((s) => s.status !== "failed" && s.status !== "waiting" && s.status !== "not-built")) shape = b.shape;
      else {
        if (b?.shape) await e.call("release", { shapes: [b.shape] }).catch(() => undefined);
        const stored = d.bodies.get(t.value.body)?.step;
        if (stored && !sheet.moved && existsSync(join(ctx.root, stored))) shape = (await e.call("load", { step: readFileSync(join(ctx.root, stored), "utf8") }, { by, label: `load ${stored}` }).catch(() => undefined))?.shape;
      }
    }
    let r: EngineMethods["flatPattern"]["result"];
    try {
      r = await e.call("flatPattern", { add: pieces.add, cut: pieces.cut, ...(shape ? { body: shape, sections: pieces.sections } : {}) }, { by, label: `flat pattern of ${t.value.body}` });
      cutouts = !!shape;
    } finally {
      if (shape) await e.call("release", { shapes: [shape] }).catch(() => undefined);
    }
    const size: [number, number] = [r.bbox[1][0] - r.bbox[0][0], r.bbox[1][1] - r.bbox[0][1]];
    const itemId = t.item ?? item ?? t.value.body;
    const note = `${itemId} flat pattern, ${sheet.thickness} mm, mm`;
    const drawing = flatDrawing(r.wires, pieces.bends, note);
    const svg = drawingSvg(drawing, { color: "currentColor", paper: "none" });
    const words = flatWords(size, r.area, pieces.bends, sheet, cutouts);
    // The first DFM check (Qixi Q0010, Niulang D0225): the flat pattern against the base flange's technology.
    const tech = sheetTechnologyOrWhy(ctx.root, sheet.technology);
    const dfm = tech.technology ? sheetMetalDfm(tech.technology, { thickness: sheet.thickness, material: sheet.material, holes: flatHoles(r.wires), flatSize: size, us: sheetUs(sheet) }) : undefined;
    const dfmText = sheet.technology ? (tech.technology ? ` DFM against ${tech.technology.id}: ${dfm!.length ? `${dfm!.length} finding${dfm!.length === 1 ? "" : "s"}: ${dfm!.map(dfmWords).join("; ")}.` : "no findings."}` : ` DFM not checked: ${tech.why}.`) : "";
    let file: string | undefined;
    let dxfBytes: number | undefined;
    if (write !== false) {
      const it = d.items.get(itemId);
      if (out && (out.startsWith("/") || out.includes(".."))) throw new Error("out is a path inside the knowledge base (no leading / or ..)");
      file = out ? (out.endsWith(".dxf") ? out : `${out}.dxf`) : cellExportPath(it?.dir ?? "", "3d", `${slug(`${itemId}-flat`)}.dxf`);
      const text = writeDxf(drawing);
      ctx.touch?.(file);
      mkdirSync(join(ctx.root, file, ".."), { recursive: true });
      writeFileSync(join(ctx.root, file), text);
      dxfBytes = text.length;
    }
    return { item: itemId, body: t.value.body, size, area: r.area, thickness: sheet.thickness, bends: pieces.bends, outside: sheet.outside, ...(cutouts ? { cutouts } : {}), ...(file ? { file, dxfBytes } : {}), ...(sheet.technology ? { technology: sheet.technology } : {}), ...(dfm ? { dfm } : {}), svg, text: `${others.length ? `Body ${t.value.body} (the part's other sheet bodies: ${others.join(", ")}; give body for one of them). ` : ""}${words}${sheet.moved ? ` It is the part as it was before ${sheet.moved}.` : ""}${file ? ` Wrote ${file} (DXF R12: outline on VISIBLE, bend lines on THIN, notes on TEXT).` : ""}${dfmText}` };
  };
  return { "sheet.flat": flat } satisfies { [M in keyof Methods]?: H<M> };
}
