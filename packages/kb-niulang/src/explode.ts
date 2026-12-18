/**
 * Exploded views of an assembly (batch 20 item D, Niulang D0172): `explode` reads, sets, adds a step to, makes for
 * you, or removes an assembly's exploded views, in `<assembly>/views/assembly/explode.json` (kind "exploded-view", v1).
 * Writes go through `write` with the caller's provenance (Zhinü D0016), so an agent's is marked as its own.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type AssemblyView, autoExplodeSteps, EXPLODE_SCHEMA_VERSION, ExplodedView, type ExplodeStep, type ExplodeStepDraft, explodeWords, type Methods } from "@niulang/core";
import { cellFileAt } from "./cell-files.ts";

export interface ExplodeContext {
  root: string;
  assemblyView(s: string): Promise<AssemblyView & { _dir: string }>;
  write(path: string, node: Record<string, unknown>, by: string): Promise<unknown>;
  /** Before writing a file outside `write` (undo keeps its bytes, Niulang D0107). */
  touch(rel: string, created?: boolean): void;
}

const pathOf = (root: string, dir: string) => cellFileAt(root, dir, "explode.json");

/** The exploded views stored for an assembly's folder (none when there's no file or it can't be read). */
export function readExploded(root: string, dir: string): ExplodedView[] {
  const abs = join(root, pathOf(root, dir));
  if (!existsSync(abs)) return [];
  try {
    const raw = JSON.parse(readFileSync(abs, "utf8")) as Record<string, { kind?: string }>;
    return Object.values(raw).filter((x) => x?.kind === "exploded-view").map((x) => ExplodedView.parse(x)).sort((a, b) => a.id.localeCompare(b.id));
  } catch {
    return [];
  }
}

export function explodeHandlers(ctx: ExplodeContext): { explode: (p: Methods["explode"]["params"]) => Promise<Methods["explode"]["result"]> } {
  return {
    async explode({ assembly, view, title, steps, addStep, auto, remove, by }) {
      const v = await ctx.assemblyView(assembly);
      const views = readExploded(ctx.root, v._dir);
      const alias = (id: string) => v.instances.find((i) => i.id === id)?.alias ?? id;
      const words = (xs: ExplodedView[]) => xs.length ? xs.map((x) => explodeWords(x, alias)).join("\n") : `${v.item.title} has no exploded view yet.`;
      const reading = steps === undefined && addStep === undefined && auto === undefined && !remove && title === undefined;
      if (reading) return { views, ...(views[0] ? { view: views[0] } : {}), text: words(views) };
      const instanceOf = (x: string) => {
        const low = x.toLowerCase();
        const i = v.instances.find((y) => y.id === x) ?? v.instances.find((y) => y.alias.toLowerCase() === low);
        if (!i) throw new Error(`no instance "${x}" in ${v.item.title} (its instances: ${v.instances.map((y) => y.alias).join(", ") || "none"})`);
        return i.id;
      };
      const step = (d: ExplodeStepDraft, k: number): ExplodeStep => {
        if (!Number.isFinite(d.distance)) throw new Error("a step's distance is in mm");
        if (!d.direction || Math.hypot(...d.direction) < 1e-12) throw new Error("a step needs a direction, e.g. [0, 0, 1] for up");
        if (!d.instances?.length) throw new Error("a step moves one or more instances");
        return { id: `s${k}`, ...(d.title ? { title: d.title } : {}), instances: [...new Set(d.instances.map(instanceOf))], direction: d.direction, distance: d.distance };
      };
      const id = view ? (views.find((x) => x.id === view || x.title.toLowerCase() === view.toLowerCase())?.id ?? view) : (views[0]?.id ?? `explode-${v.item.id}`);
      const old = views.find((x) => x.id === id);
      const path = pathOf(ctx.root, v._dir);
      const abs = join(ctx.root, path);
      if (remove) {
        if (!old) throw new Error(`no exploded view "${view ?? id}" in ${v.item.title}`);
        const raw = JSON.parse(readFileSync(abs, "utf8")) as Record<string, unknown>;
        delete raw[id];
        ctx.touch(path);
        writeFileSync(abs, `${JSON.stringify(raw, null, 2)}\n`);
        const left = views.filter((x) => x.id !== id);
        return { views: left, text: `Removed ${old.title} from ${v.item.title}. ${words(left)}` };
      }
      let next: ExplodeStep[] = old?.steps ?? [];
      if (auto !== undefined) {
        if (!(auto > 0)) throw new Error("auto: the distance (mm) to move the nearest part out, above 0");
        // From the parts' middles where known (their named faces' centres, by area: a part placed at the origin with its
        // shape elsewhere still moves out from where it is seen), else their places.
        const centre = (i: AssemblyView["instances"][number]) => {
          let a = 0;
          const m = [0, 0, 0];
          for (const b of i.view.bodies) for (const r of b.refs) for (const f of r.faces) { a += f.area; for (let k = 0; k < 3; k++) m[k] = m[k]! + f.centroid[k]! * f.area; }
          if (!(a > 0)) return undefined;
          const [x, y, z, w] = i.transform.rotate;
          const vx = m[0]! / a, vy = m[1]! / a, vz = m[2]! / a;
          // turned and moved with the instance (q v q*)
          const ix = w * vx + y * vz - z * vy, iy = w * vy + z * vx - x * vz, iz = w * vz + x * vy - y * vx, iw = -x * vx - y * vy - z * vz;
          const r = [ix * w + iw * -x + iy * -z - iz * -y, iy * w + iw * -y + iz * -x - ix * -z, iz * w + iw * -z + ix * -y - iy * -x];
          return [0, 1, 2].map((k) => r[k]! + i.transform.translate[k]!) as [number, number, number];
        };
        next = autoExplodeSteps(v.instances.map((i) => { const c = centre(i); return { id: i.id, transform: i.transform, ...(c ? { centre: c } : {}) }; }), auto);
        if (!next.length) throw new Error(`${v.item.title} has fewer than two instances: nothing to explode`);
      }
      if (steps !== undefined) next = steps.map((d, k) => step(d, k + 1));
      if (addStep !== undefined) next = [...next, step(addStep, next.length + 1)];
      next = next.map((s, k) => ({ ...s, id: `s${k + 1}` }));
      const node = ExplodedView.parse({ id, kind: "exploded-view", schemaVersion: EXPLODE_SCHEMA_VERSION, assembly: v.item.id, title: title?.trim() || old?.title || "Exploded", steps: next, about: [{ item: v.item.id }] });
      if (!existsSync(abs)) {
        ctx.touch(path, true);
        mkdirSync(join(abs, ".."), { recursive: true });
        writeFileSync(abs, "{}\n");
      }
      const { provenance: _p, ...plain } = node;
      await ctx.write(path, plain as unknown as Record<string, unknown>, by);
      const all = readExploded(ctx.root, v._dir);
      const mine = all.find((x) => x.id === id)!;
      return { views: all, view: mine, text: `${old ? "Changed" : "Made"} ${explodeWords(mine, alias)} Shown with Shift+E in the 3D view (steps with [ and ]); the parts' real places and mates are unchanged.` };
    },
  };
}
