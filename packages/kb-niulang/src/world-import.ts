/**
 * A world from another program's file as an ordinary assembly (Niulang 0270). A thread of its own (@niulang/engine
 * scene.ts) reads the file and says which parts it takes (@niulang/core scene-parts.ts); here they are made, with the
 * commands a person has.
 */
import { basename, dirname, isAbsolute, resolve } from "node:path";
import { cellFilePath, colourOf, type Methods, MOTION_FILE, motionId, MotionSetup, motionVersion } from "@niulang/core";
import { readWorld, type WorldIn } from "@niulang/engine";
import type { NiulangData } from "./kb.ts";
import { projectOfItemDir } from "./project.ts";

export interface WorldImportContext {
  root: string;
  open(): Promise<{ data: NiulangData }>;
  write(path: string, node: Record<string, unknown>, by: string): Promise<unknown>;
  ensureCollection(path: string): void;
  call<M extends keyof Methods>(m: M, p: Methods[M]["params"]): Promise<Methods[M]["result"]>;
}
const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "world";
const r = (x: number) => Number(x.toFixed(6)) || 0;

export function worldImport(ctx: WorldImportContext): { "motion.import": (p: Methods["motion.import"]["params"]) => Promise<Methods["motion.import"]["result"]> } {
  return {
    async "motion.import"({ title, project, main, files, path, by }) {
      let scene: WorldIn;
      if (path) {
        const abs = isAbsolute(path) ? path : resolve(ctx.root, path);
        scene = await readWorld({ dir: dirname(abs), main: basename(abs) });
      } else {
        if (!files?.length) throw new Error("give the file (files, with all it names), or its path on this computer");
        const name = main ?? (files.length === 1 ? files[0]!.name : undefined);
        if (!name) throw new Error(`which of these is the world? (main: ${files.map((f) => f.name).slice(0, 10).join(", ")})`);
        scene = await readWorld({ main: name, files: files.map((f) => ({ name: f.name.replace(/\\/g, "/").replace(/^\.\//, ""), bytes: new Uint8Array(Buffer.from(f.data, "base64")) })) });
      }
      const { kinds } = scene, used = new Set<string>(), things = scene.things.map((x) => {
        let id = slug(x.title);
        for (let k = 2; used.has(id); k++) id = `${slug(x.title)}-${k}`;
        used.add(id);
        return { ...x, id };
      });
      // What the file says of each: on the world's own Motion, with where it is from. Looked at as any setup is read,
      // before anything is made: what can't be read back is refused here.
      const said = {
        ...(scene.floor ? { floor: scene.floor } : {}), gravity: scene.gravity ? (scene.up.map((x) => r(-x)) as [number, number, number]) : null,
        held: things.filter((x) => !x.loose).map((x) => x.id),
        masses: things.flatMap((x) => (x.grams === undefined ? [] : [{ part: x.id, grams: x.grams, ...(x.massFrom ? { from: x.massFrom } : {}) }])),
        surfaces: things.map((x) => ({ part: x.id, ...(x.friction !== undefined ? { friction: x.friction, ...(x.from ? { from: x.from } : {}) } : {}) })),
      };
      const motionOf = (id: string) => ({ id: motionId(id), kind: "motion", schemaVersion: motionVersion(said), assembly: id, ...said, about: [{ subject: `cell:${id}` }] });
      const fits = MotionSetup.safeParse(motionOf("world"));
      if (!fits.success) { const i = fits.error.issues[0]!; throw new Error(`it says something Motion can't take: ${i.path.join(" ")}: ${i.message}`); }
      const name = title?.trim() || scene.title, made = await ctx.call("assembly.create", { title: name, parts: [], ...(project ? { project } : {}), by }), id = made.item.id;
      const cell = (await ctx.open()).data.items.get(id)!, folder = projectOfItemDir(cell.dir);
      const cells: string[] = [], taken = new Set((await ctx.open()).data.items.keys());
      for (const k of kinds) {
        let item = `${id}-${slug(k.title)}`;
        for (let n = 2; taken.has(item); n++) item = `${id}-${slug(k.title)}-${n}`;
        taken.add(item);
        if (k.pad) await ctx.call("feature.add", { item, itemTitle: k.title, named: true, ...(folder ? { project: folder } : {}), feature: { feature: "pad", title: k.pad.title, sketch: k.pad.sketch, length: k.pad.length }, by } as never);
        else await ctx.call("step.import", { item, title: k.title, another: true, ...(folder ? { project: folder } : {}), file: `${slug(k.title)}.obj`, data: k.data!, unit: "mm", by } as never);
        if (k.colour && colourOf({ colour: k.colour })) await ctx.call("colour.set", { item, colour: k.colour, by });
        cells.push(item);
      }
      const asm = (await ctx.open()).data.assemblies.get(id)!;
      const { provenance: _p, ...node } = asm.value;
      await ctx.write(asm.file, { ...node, instances: things.map((x) => ({ id: x.id, item: cells[x.kind]!, alias: x.title, transform: x.at })) } as unknown as Record<string, unknown>, by);
      const file = cellFilePath(cell.dir, MOTION_FILE);
      ctx.ensureCollection(file);
      await ctx.write(file, motionOf(id), by);
      const notes = [...scene.notes, ...(things.some((x) => x.shapes > 1) ? ["A thing of several shapes is one part here, with the least of their frictions"] : []), ...(scene.gravity && Math.abs(scene.gravity - 9806.65) > 20 ? [`Its gravity is ${r(scene.gravity / 1000)} m/s²; here it is always the Earth's`] : [])];
      const loose = things.filter((x) => x.loose).length;
      return { item: id, title: name, parts: things.length, notes, text: [`Brought in ${name} (\`${id}\`): ${things.length} thing${things.length === 1 ? "" : "s"} of ${kinds.length} kind${kinds.length === 1 ? "" : "s"}, ${loose} loose${scene.floor ? ", with a floor" : ", without a floor"}. An assembly's Motion can name it as its world.`, ...notes.map((x) => `${x}.`)].join("\n") };
    },
  };
}
