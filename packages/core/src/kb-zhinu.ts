/**
 * Zhinü's plugin for the knowledge base engine (D0109 §2, PLAN Phase 8 step 3a):
 * tells the engine what Zhinü's own files mean, so the facts, groups,
 * simulation runs and debug trees of every design become graph nodes that are
 * `about` parts, pins, nets and the design, with the designators and net names
 * as their names.
 *
 *   part:<symbol uuid>        "U3"            (stable across re-annotation, D0003)
 *   pin:<symbol uuid>.<pin>   "U3.7"
 *   net:<design>/<net name>   "VIN"           (net names are only unique inside a design); a knowledge file names a
 *                             net by a pin on it, `net:<symbol uuid>.<pin>` (e19, Qixi Q0012), read as this one
 *   group:<uuid>              the group's name
 *   design:<design>           the design's folder (its schematic.jsonl, or project.json before v25, is the home)
 *
 * An `expected` fact becomes a claim (quantity + condition → value), so the
 * engine's contradiction check sees two facts expecting different values for
 * the same net (D0111). Retired facts claim nothing.
 *
 * Nothing on disk changes: the engine reads the files as they are.
 */
import type { KbNode, KbPlugin, PluginContribution } from "@zhinu/kb";
import { computeNetlist } from "./connectivity.ts";
import { pinKeys } from "./knowledge-jsonl.ts";
import type { FactTarget, Member } from "./knowledge.ts";
import type { Project } from "./model.ts";
import type { Provenance } from "./provenance.ts";

export interface DesignInKb {
  /** The design folder (has schematic.jsonl, or project.json before v25), relative to the knowledge base root. */
  designDir: string;
  /** Where its knowledge files are: `<designDir>/knowledge` today, the item's `knowledge/` beside `hardware/` with D0108. */
  knowledgeDir: string;
  /** Short name used in subject keys: the item folder ("projects/pb/pb", D0364), or the design folder. */
  key: string;
  project: Project;
}

/**
 * The cell a design belongs to: `projects/pb/pb/views/schematic` (Qixi Q0008) or `projects/pb/pb/hardware` (before)
 * → `projects/pb/pb`; a plain design folder is its own key.
 */
export function designKey(designDir: string): string {
  return designDir.replace(/\/views\/schematic$/, "").replace(/\/hardware$/, "") || designDir;
}

/** Where a design's knowledge lives (D0108): `knowledge/` beside `hardware/`, else inside the design folder (before migration). */
export function knowledgeDirFor(designDir: string, exists: (path: string) => boolean): string {
  const inside = designDir ? `${designDir}/knowledge` : "knowledge";
  // Qixi Q0037 (kbSchemaVersion 19): the cell's one knowledge home, `<cell>/knowledge/` (the schematic view's own
  // knowledge/ before, Q0008; still read while one is there, a knowledge base not migrated yet).
  if (designDir.endsWith("/views/schematic") || designDir === "views/schematic") {
    const cell = designDir.slice(0, -"views/schematic".length);
    // The cell's folder has its files by kind since kbSchemaVersion 20 (Qixi Q0042): any of them says it is the home.
    const cellHas = ["knowledge", "roles", "groups", "chains", "behaviour", "probes", "fmea", "answers", "talk", "notes"].some((f) => exists(`${cell}knowledge/${f}.jsonl`));
    return exists(inside) && !cellHas ? inside : `${cell}knowledge`;
  }
  if (exists(inside)) return inside;
  if (designDir.endsWith("/hardware")) return `${designDir.slice(0, -"/hardware".length)}/knowledge`;
  return inside;
}

function who(p: Provenance | undefined): KbNode["provenance"] {
  if (!p) return undefined;
  const actor = p.createdBy;
  return {
    by: actor.kind === "agent" ? actor.model : actor.id,
    date: p.modifiedAt ?? p.createdAt,
    origin: p.origin,
    verification: p.verification.level,
  };
}

interface DesignNames {
  refs: Map<string, string>;
  nets: string[];
  netOfPin: Map<string, string>;
}
/**
 * A design's names, kept per loaded project (batch 36 f4): the knowledge base is opened for every Knowledge panel
 * question and three times per write, and working out every design's netlist each time was most of it. A project
 * comes from the design cache (kb-zhinu's `cachedDesign`) and is the same object while its files are unchanged; a
 * changed design is a new object, so a new entry. Nothing here changes the project.
 */
const namesOf = new WeakMap<Project, DesignNames>();

function designNames(project: Project): DesignNames {
  const hit = namesOf.get(project);
  if (hit) return hit;
  const names = workOutNames(project);
  namesOf.set(project, names);
  return names;
}

function workOutNames(project: Project): DesignNames {
  const d = { project };
  {
    const refs = new Map<string, string>();
    for (const sheet of Object.values(d.project.sheets)) {
      for (const s of sheet.symbols) {
        const ref = s.annotations[0]?.reference;
        if (ref) refs.set(s.uuid, ref);
      }
    }
    let nets: string[] = [];
    /** `<symbol uuid>.<pin>` → net name (e19: a net subject in a knowledge file names a pin on it). */
    const netOfPin = new Map<string, string>();
    try {
      const nl = computeNetlist(d.project);
      nets = nl.nets.map((n) => n.name).filter((n) => !n.startsWith("unconnected-"));
      // The same pin keys as knowledge.jsonl (an instance's own in a repeated sheet).
      for (const [k, net] of pinKeys(nl).netOfPin) netOfPin.set(k, net);
    } catch {
      // A design whose netlist can't be computed still gets its parts.
    }
    return { refs, nets, netOfPin };
  }
}

export function zhinuKbPlugin(designs: DesignInKb[]): KbPlugin {
  // Names are worked out once per design (and kept while the design is unchanged), when the plugin is made.
  const prepared = designs.map((d) => ({ ...d, ...designNames(d.project) }));

  return {
    name: "zhinu",
    contribute({ nodes, files }): PluginContribution {
      const patches: NonNullable<PluginContribution["patches"]> = {};
      const subjects: NonNullable<PluginContribution["subjects"]> = [];
      // Looked up once for all designs (batch 36 f4), not by scanning every node for each design: the first node
      // standing for a whole file (not an entry in it) by its path, with its place in the nodes' order; the nodes that
      // name a net; the files' paths. Same order, same answers as the scans they replace.
      const all = Object.values(nodes);
      const fileNodeAt = new Map<string, { id: string; at: number }>();
      all.forEach((n, at) => {
        if (!n.pointer && !fileNodeAt.has(n.path)) fileNodeAt.set(n.path, { id: n.id, at });
      });
      const fileNode = (path: string) => fileNodeAt.get(path)?.id;
      const naming = all.filter((n) => n.about.some((a) => a.subject?.startsWith("net:")));
      const filePaths = Object.keys(files);
      for (const d of prepared) {
        // The design's top file: schematic.jsonl since v25 (D0482), project.json before.
        const designFiles = ["schematic.jsonl", "project.json"].map((f) => `${d.designDir ? `${d.designDir}/` : ""}${f}`);
        const designNode = designFiles.map((p) => fileNodeAt.get(p)).filter((x) => x !== undefined).sort((a, b) => a.at - b.at)[0]?.id;
        const design = `design:${d.key}`;
        if (designNode) patches[designNode] = { kind: "design", title: d.project.name, is: [design] };
        const homes = designNode ? [designNode] : [];
        const part = (id: string) => `part:${id}`;
        const net = (name: string) => `net:${d.key}/${name}`;
        for (const [uuid, ref] of d.refs) subjects.push({ key: part(uuid), aliases: [ref], homes });
        for (const n of d.nets) subjects.push({ key: net(n), aliases: n.startsWith("/") ? [n, n.slice(1)] : [n], homes });
        subjects.push({ key: design, aliases: [d.project.name], homes });

        const memberAbout = (m: Member | FactTarget): KbNode["about"] => {
          if (m.type === "symbol") return [{ subject: part(m.id), alias: d.refs.get(m.id) ?? m.id.slice(0, 8) }];
          if (m.type === "pin") {
            const ref = d.refs.get(m.id) ?? m.id.slice(0, 8);
            return [{ subject: `pin:${m.id}.${m.pin}`, alias: `${ref}.${m.pin}` }, { subject: part(m.id), alias: ref }];
          }
          if (m.type === "net") {
            // Follow the anchor pin (e19): the net it is on now, whatever its name.
            const name = (m.anchor ? d.netOfPin.get(m.anchor) : undefined) ?? m.name;
            return [{ subject: net(name), alias: name }];
          }
          return [{ subject: `group:${m.id}`, ...(d.project.groups?.[m.id]?.name ? { alias: d.project.groups[m.id]!.name } : {}) }];
        };
        const onDesign = { subject: design, alias: d.project.name, context: true };

        for (const f of Object.values(d.project.knowledge ?? {})) {
          if (!nodes[f.uuid]) continue;
          const claims: Record<string, unknown> = {};
          if (f.expected && !f.retired) {
            const e = f.expected;
            const prop = f.topic ?? `${e.quantity}${e.condition ? ` (${e.condition})` : ""}`;
            claims[prop] = { unit: e.unit, ...(e.nominal !== undefined ? { nominal: e.nominal } : {}), ...(e.min !== undefined ? { min: e.min } : {}), ...(e.max !== undefined ? { max: e.max } : {}) };
          }
          const prov = who(d.project.provenance[f.uuid]);
          patches[f.uuid] = {
            kind: f.kind,
            title: f.text.length > 80 ? `${f.text.slice(0, 77)}…` : f.text,
            about: [...memberAbout(f.target), onDesign],
            ...(Object.keys(claims).length ? { claims } : {}),
            ...(prov ? { provenance: prov } : {}),
            ...(f.retired ? { generated: true } : {}),
          };
        }
        for (const g of Object.values(d.project.groups ?? {})) {
          if (!nodes[g.uuid]) continue;
          const prov = who(d.project.provenance[g.uuid]);
          patches[g.uuid] = {
            kind: "group",
            title: `${g.name} (${g.kind})`,
            is: [`group:${g.uuid}`],
            aliases: [g.name],
            about: [...g.members.flatMap(memberAbout), ...(g.parent ? [{ subject: `group:${g.parent}` }] : []), onDesign],
            ...(prov ? { provenance: prov } : {}),
          };
          subjects.push({ key: `group:${g.uuid}`, aliases: [g.name], homes: [g.uuid] });
        }

        // Other nodes in this cell's files (observations, doubts, attempts, …; e19) name a net by a pin on it,
        // `net:<symbol uuid>.<pin>`: read it as this design's net, so it meets the facts about the same net.
        const cellDir = `${d.key}/`;
        for (const node of naming) {
          if (patches[node.id] || !node.path.startsWith(cellDir)) continue;
          let changed = false;
          const about = node.about.map((a) => {
            const pin = a.subject?.startsWith("net:") ? a.subject.slice(4) : undefined;
            const name = pin !== undefined ? d.netOfPin.get(pin) : undefined;
            if (name === undefined) return a;
            changed = true;
            return { ...a, subject: net(name), alias: a.alias ?? name };
          });
          if (changed) patches[node.id] = { about };
        }

        // Simulation runs and debug trees: whole files about the design (and the nets a run solved).
        const under = (dir: string, re: RegExp) => filePaths.filter((p) => p.startsWith(`${dir}/`) && re.test(p.slice(dir.length + 1)));
        const simDirs = [d.knowledgeDir, d.designDir ? `${d.designDir}/sim` : "sim", `${d.knowledgeDir}/sim`];
        for (const p of new Set(simDirs.flatMap((dir) => under(dir, /^(sim\/)?runs\/[^/]+\.json$/)))) {
          const run = Object.values(d.project.simulation?.runs ?? {}).find((r) => p.endsWith(`/${r.uuid}.json`));
          const n = fileNode(p);
          if (!n || !run) continue;
          const solved = Object.keys(run.op?.voltages ?? {}).filter((name) => d.nets.includes(name)).map((name) => ({ subject: net(name), alias: name }));
          patches[n] = { kind: "sim-result", title: `${run.analysis.kind} simulation, ${run.at.slice(0, 10)}`, about: [onDesign, ...solved], provenance: { by: run.by, date: run.at } };
        }
        for (const p of under(d.knowledgeDir, /^debug\/[^/]+\.json$/)) {
          const n = fileNode(p);
          if (!n) continue;
          patches[n] = { kind: p.endsWith("/runs.json") ? "debug-runs" : "debug-tree", about: [onDesign] };
        }
        for (const [rel, kind] of [["facts.json", "facts"], ["groups.json", "groups"], ["release.json", "release-rules"], ["knowledge.jsonl", "knowledge"], ...["roles", "groups", "chains", "behaviour", "probes", "fmea", "answers", "talk", "notes"].map((f) => [`${f}.jsonl`, "knowledge"] as const)] as const) {
          const n = fileNode(`${d.knowledgeDir}/${rel}`);
          if (n) patches[n] = { kind, about: [onDesign], generated: false };
        }
      }
      return { patches, subjects };
    },
  };
}
