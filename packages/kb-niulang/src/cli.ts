#!/usr/bin/env node
/**
 * `pnpm niulang …`: Niulang's command API from the command line (Niulang
 * D0008; the same handlers as the server and the MCP server). Prints words a
 * person can read; `--json` prints the result as JSON.
 */
import { execFileSync } from "node:child_process";
import { type Dirent, existsSync, readdirSync, readFileSync } from "node:fs";
import { isMeshPath } from "@zhinu/server/mesh-source";
import { dirname, join, resolve } from "node:path";
import { ASSEMBLY_VIEW_SCHEMA_VERSION, upgradeAssemblyText } from "@zhinu/core";
import { directionOf, formatFit, formatSolve, type MateEndInput, type MateType, MODULES, rectangleSketch, type SketchDraft, type SketchSupport, type HeatView, type StrengthView, type Vec3, type VibrationView } from "@niulang/core";
import { niulangFeaturesFor } from "./features.ts";

export { formatFit };
import { formatCheck, formatSearch, refuseInNewerKb } from "@zhinu/kb-host";
import { call, makeHandlers } from "./handlers.ts";
import { loadNiulang, openNiulangKb } from "./kb.ts";
import { upgradeAssemblyFiles } from "./routes.ts";
import { formatBody, formatSketch } from "./tools.ts";
import { formatDrive } from "./assembly-tools.ts";
import { formatMerge, mergeIntoWorkspace, mergesOf, trashMerged } from "./merge.ts";
import { keepWasmCode } from "../../../apps/qixi/src/keep-wasm-code.ts";

export const usage = `usage: pnpm niulang <command> <kb> …
  items     <kb>                                 the items in the knowledge base
  show      <kb> <item>                          an item: bodies, refs, board holes and heights
  native build | status | package <dir> [--no-build]
                                                 the native engine worker (Linux): build it (native/build.sh), say what the
                                                 server would use (it does when built; NIULANG_ENGINE=wasm turns it off), package it
  meshes    <kb> [--dry-run]                     a mesh for every STEP a view may show (<step>.mesh, made once; the page reads only meshes)
  fit       <kb> <assembly>                      does the board fit? (add-on zhinu-link)
  across    <kb> <assembly> <subject>            what's on the other side of P5 / Standoff 2 / ref:<id>
  ref name  <kb> <body> <name> <face,face,…> [--role mount|clearance-face|cutout|datum|other]
  ref rename <kb> <ref> <new name>
  interface propose <kb> <assembly>              pair board holes with the nearest standoffs (a dry run)
  interface add     <kb> <assembly> --json-file <file> | --interface '<json>'
                                                 keep one (the "interface" param of interface.add)
  interface accept  <kb> <assembly>              keep every proposal (prints what it wrote)
  pad       <kb> <item> --length <mm> (--rect <w>x<h> [--hole <x>,<y>,<d>] | --sketch-file <file>)
            [--title <name>] [--feature <id>] [--side one-side|two-sides|symmetric] [--length2 <mm>] [--reversed]
                                                 pad a sketch into a solid (Niulang D0029; the engine runs in a worker)
  body      <kb> <body | item>                    a body's feature tree, in order, with what each built (Niulang D0031)
  feature add <kb> <item> --feature '<json>' [--body <id>] [--after <id>] [--new-body]
                                                 add a pad, pocket, fillet or chamfer ('{"feature":"fillet","radius":2,"edges":[{"between":["ref-a","ref-b"]}]}')
  feature edit <kb> <feature> --set '<json>'     change its parameters ('{"length":8}') and rebuild
  feature suppress|unsuppress|delete <kb> <feature> [--with-dependents]
  feature move <kb> <feature> --after <feature | ->   (- : first)
  feature keep|drop <kb> <feature>               decide an agent's proposal
  rollback  <kb> <body> [<feature>]              the rollback mark after <feature>; none: the end
  recompute <kb> <body>
  mates     <kb> <assembly>                      the mates and how they solve (placed / what's free / what misses)
  mate propose <kb> <assembly> <from> <to> [--type coincident|distance|concentric|insert|angle|tangent|width|slot|gear|belt|rack|screw] [--flip] [--offset <mm>] [--angle <deg>]
                                                 [--ratio 20:40 (gear, belt: teeth)] [--lead <mm per turn> (rack, screw)] [--from2 <end>] [--to2 <end>] (width, slot)
                                                 a dry run: the type from the geometry, readings, question, fit after
            an end is <instance>/<ref> (board/hole:P5, enclosure/Standoff 2, enclosure/Standoff 2#end, board/face:bottom)
            or a point x,y,z[@instance] in assembly mm (hit-tested to a named end, as an arrow's end is)
  mate add  <kb> <assembly> <from> <to> […same]  add it (an agent's --by is kept at once; a proposal with ZHINU_AGENT_EDITS=propose)
  mate edit <kb> <assembly> <mate> [--flip|--no-flip] [--offset <mm>] [--angle <deg>] [--ratio 20:40] [--lead <mm>] [--phase <0–1>] [--type <t>] [--suppress|--unsuppress]
  mate keep|drop <kb> <assembly> <mate>          a person keeps or drops an agent's proposed mate
  mate remove  <kb> <assembly> <mate>
  mate suggest <kb> <assembly>                   mates for what's still free, with reasons (a dry run)
  routes    <kb> <assembly> [route] [--sweep]    cable routes: length (route + slack), bundles, bends, findings; --sweep builds
                                                 the solid on the engine (its STEP in views/assembly/derived/routes/)
  assembly upgrade <kb> [--dry-run]              every assembly view file to the current format (v4, Niulang 0229), each backed up first
  assembly create <kb> <title> <part[:qty]>… [--id <id>]   an assembly from parts, each beside the others (Niulang D0086)
  assembly add    <kb> <assembly> [<part>] [--qty <n>] [--body <body>] [--supplied]   --body: one of the assembly cell's own bodies (Niulang 0229)
  assembly supplied <kb> <assembly> <instance | part> [yes|no]   supplied with the cell: no line of the parts list (Niulang 0229)
  assembly remove <kb> <assembly> <instance | part>        and the mates that used it
  drive     <kb> <assembly> (--mate <mate> | --instance <inst> [--motion <n>]) [--value <v> [--keep] | --from <a> --to <b> [--steps <n>]] [--min <a>] [--max <b>]
                                                 move a joint and say what happens; --keep stores the value (Niulang D0088)
  make      <kb> <item> [--process fdm|milling] [--technology <id>] [--up +Z] [--sides +Z,-Z] [--list]
                                                 can the part be made? (Niulang 0250); --process keeps how on the part; exit 2: something found
  clash     <kb> <assembly> [--sweep <mate> <from>..<to>[:<steps>]] [--tolerance <mm>]
                                                 where bodies overlap (touching is not a clash); over a driven mate too (Niulang D0090)
  strength  <kb> <part> [--body <id>] [--run]     its strength simulation: setup and last answer; --run solves it first (Niulang 0251)
  motion    <kb> <assembly> [--run]               how it moves by itself: setup and last answer; --run moves it first (Niulang 0258)
  motion    <kb> <assembly> --drive <forward>,<turn>,<seconds>[/…]   driven by hand in its world (−1 to 1 each), one leg after another (Niulang 0270)
  motion    <kb> <assembly> --export              it and its world as MJCF, for MuJoCo (Niulang 0270)
  world     <kb> <file.xml> [--title <t>] [--project <p>]   a world from an MJCF file, as an assembly
  shape     <kb> <assembly> box|ramp|wall|cylinder <sizes, mm: 100,50,20> [--create] [--title <t>] [--at x,y,z] [--turn x,y,z] [--grams <n>] [--friction <n>] [--from <source>]   a simple part put into an assembly
  vibration <kb> <part> [--body <id>] [--run]     its natural frequencies, the same way (Niulang 0261)
  heat <kb> <part> [--body <id>] [--run]          its steady temperatures, the same way (Niulang 0261)
  clash tolerance <kb> <assembly> [<mm>]         read or set the assembly's clash tolerance
  flat      <kb> <item> [--out path] [--no-write]  a sheet metal part's flat pattern (add-on sheet-metal, Niulang D0186):
                                                 size, bends, and its DXF written to <cell>/views/3d/derived/exports/<cell>-flat.dxf
  drawing   <kb> <drawing> [--dim '<json>' | --view '<json>' | --note '<text>'] [--export svg|pdf|dxf]   a part's drawing (add-on drawings, Niulang D0174; --note adds a general note, D0201):
                                                 its views and dimensions; --dim adds one ({view, type, a, b} as
                                                 niulang_drawing_dimension); --view adds or changes a section, detail or
                                                 broken-out section (as niulang_drawing_view, Niulang 0245); --export writes <cell>/views/drawing/derived/<id>.<ext>
  drawing   <kb> <item> --new [--views front,top,right,iso] [--sheet A3] [--projection first] [--scale 2]
  draw read <kb> <item> --file <drawing.json>   read strokes on a part's 3D view by code: face, shapes, arrow, readings (Niulang D0043)
  draw keep <kb> <item> --file <drawing.json> [--reading n] [--length <mm>] [--through]
                                                 add a reading's feature (arrow out pads, into pockets)
  measure   <kb> <item> <a> [<b>] [--show] [--label <t>]
                                                 a hole's Ø, an edge, a body's size, or between two (Niulang D0101): a thing is a
                                                 ref (name or id), edge:<refA>|<refB>, x,y,z (mm), body:<id>; --show keeps it on the 3D view
  sketch list <kb> <item>                        an item's sketches, each fully / under / over constrained
  sketch show <kb> <sketch>                      one sketch solved: what's free, conflicts, geometry, constraints
  sketch edit <kb> <sketch> --ops '<json>' | --ops-file <file> [--item <id>] [--title <t>] [--on XY|XZ|YZ|<face ref>] [--no-repad]
                                                 draw and constrain (Niulang D0037; ops as niulang_sketch_edit), then solve;
                                                 a new id makes a sketch; its pads are redone
  sketch solve <kb> --sketch-file <file> [--ops '<json>']   a dry run: solve without writing
  import    <kb> <body>                          start a tree on a body that came as a STEP: "Imported STEP" first (Niulang D0049)
  direct    <kb> push-pull|move|rotate|delete-faces <ref…> [--body <id>] [--distance <mm>] [--move x,y,z]
            [--axis ox,oy,oz,dx,dy,dz --angle <deg>] [--title <name>]
  direct    <kb> move-body|rotate-body|scale-body|mirror-body (--item <cell> | --body <id>) [--move x,y,z] [--angle <deg> (--axis … | --axis-ref <face>)]
            [--factor <n> [--about x,y,z]] [--plane ox,oy,oz,nx,ny,nz | --plane-ref <face>] [--copy]   the whole body (Niulang 0240)
  direct    <kb> mend-body --body <id> --hole <mm> [--join <mm>] | thin-body --body <id> --within <mm>   a mesh (Niulang 0249)
  mesh-look <kb> <body> [--hole <mm>] [--join <mm>]   what is wrong with a mesh, and what that mend would do
                                                 a direct edit of named faces, an imported STEP too (D0049)
  why       <kb> <feature | ref | sketch | body | item>   what it is for: intent and decision facts, its reasons (Niulang D0098, D0099)
  note      <kb> intent|decision "<text>" --about <a>[,<b>…] [--words "<their words>"]
                                                 record design intent in the knowledge base (unverified until checked)
            feature add / edit / delete take --reason "<why>": added to the feature's reasons, never replacing them
  kb check  <kb> [--all]                         the engine's check with Zhinü's and Niulang's plugins
  kb search <kb> <text>
  call      <kb> <method> '<params json>'        any method of the command API
  features  [<kb>]                               which add-ons are on (NIULANG_FEATURES, else the kb's _kb/features.json; all from source)
  merge-into-workspace <old-kb> [<workspace>] [--dry-run] [--trash-old]
                                                 copy a Niulang knowledge base into the shared workspace
                                                 (Zhinü D0251, D0253; default: Zhinü's); copies only, never
                                                 deletes; --trash-old afterwards puts the old folder in the trash
Writes need --by <handle or model id> (or git config user.name).`;

function gitUser(): string | undefined {
  try {
    return execFileSync("git", ["config", "user.name"], { encoding: "utf8" }).trim() || undefined;
  } catch {
    return undefined;
  }
}

function parse(argv: string[]) {
  const pos: string[] = [];
  const flags: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("--")) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--") && !["json", "all", "dry-run", "trash-old", "reversed", "flip", "no-flip", "suppress", "unsuppress", "no-repad", "keep", "supplied", "copy"].includes(k)) {
        flags[k] = next;
        i++;
      } else flags[k] = true;
    } else pos.push(a);
  }
  return { pos, flags };
}

export async function main(argv: string[]): Promise<number> {
  const { pos, flags } = parse(argv);
  const [cmd, ...rest] = pos;
  const by = typeof flags.by === "string" ? flags.by : (process.env.NIULANG_BY ?? gitUser() ?? "");
  const out = (v: unknown, text: string) => console.log(flags.json ? JSON.stringify(v, null, 2) : text);
  if (!cmd || cmd === "help" || flags.help) {
    console.log(usage);
    return cmd ? 0 : 1;
  }
  // A knowledge base newer than this Qixi is left alone (Q0111). `features` only says what is on.
  try {
    if (cmd !== "features") for (const p of rest) if (existsSync(p)) refuseInNewerKb(p);
  } catch (e) {
    console.error((e as Error).message);
    return 1;
  }
  if (cmd === "features") {
    // The knowledge base's one _kb/features.json (Niulang D0048), unless NIULANG_FEATURES says otherwise.
    const kbDir = rest[0] ?? process.env.NIULANG_KB ?? (process.env.ZHINU_KB || process.env.ZHINU_WORKSPACE);
    const { on, source } = niulangFeaturesFor(kbDir);
    console.log(source === "env" ? "From NIULANG_FEATURES:" : source === "kb" ? `From ${kbDir}/_kb/features.json (turn them on and off in Settings → Add-ons; \`zhinu features on all\` turns on every add-on of both tools):` : "No setting: every add-on on (a source checkout):");
    for (const m of MODULES) console.log(`${m.core ? "core" : on.has(m.id) ? "on  " : "off "} ${m.id.padEnd(14)} ${m.title}${m.methods.length ? ` (${m.methods.join(", ")})` : ""}`);
    return 0;
  }
  if (cmd === "merge-into-workspace") {
    const [from, to0] = rest;
    if (!from) {
      console.log(usage);
      return 1;
    }
    try {
      const to = to0 ?? (process.env.ZHINU_KB || process.env.ZHINU_WORKSPACE) ?? (await import("@zhinu/server/workspace")).defaultKb();
      if (flags["trash-old"]) {
        const r = trashMerged(from, to);
        out(r, `Moved ${r.trashed} to the trash (everything in it is in ${to}).`);
        return 0;
      }
      const earlier = mergesOf(from, to);
      if (earlier.length && !flags["dry-run"]) console.log(`Merged before (${earlier[0]!.at}); merging again copies only what's new.`);
      const r = mergeIntoWorkspace(from, to, { by: by || "unknown", dryRun: !!flags["dry-run"] });
      out(r, `${flags["dry-run"] ? `Into ${to} (dry run, nothing written):` : `Into ${to}:`}\n${formatMerge(r.steps, { dryRun: !!flags["dry-run"], ...(r.record ? { record: r.record } : {}) })}`);
      return 0;
    } catch (e) {
      console.error((e as Error).message);
      return 1;
    }
  }
  if (cmd === "native") {
    // The native engine worker (batch 41 o3, Niulang 0239): build it in a checkout, say what the server would use,
    // package it as an installed Qixi carries it. The server uses it when it's there (NIULANG_ENGINE=auto, the default
    // since o5); NIULANG_ENGINE=wasm turns it off.
    const { NATIVE_WORKER_BUILT, NATIVE_WORKER_BUILT_CONDA, nativeWorkerPath, routedEngine } = await import("@niulang/engine");
    const native = dirname(dirname(NATIVE_WORKER_BUILT)); // packages/niulang-engine/native
    const sub = rest[0];
    if (sub === "build" || sub === "package") {
      if (sub === "package" && !rest[1]) {
        console.log(usage);
        return 1;
      }
      try {
        const out = execFileSync(join(native, sub === "build" ? "build.sh" : "package.sh"), sub === "package" ? [rest[1]!, ...(flags["no-build"] ? ["--no-build"] : [])] : [], { stdio: ["ignore", "pipe", "inherit"], encoding: "utf8" }).trim();
        console.log(sub === "build" ? `Built ${out}. The server uses it (NIULANG_ENGINE=auto, the default; NIULANG_ENGINE=wasm turns it off).` : `Packaged in ${out} (MANIFEST.txt lists every file).`);
        return 0;
      } catch (e) {
        console.error(`native ${sub} failed${(e as { status?: number }).status ? ` (exit ${(e as { status?: number }).status})` : ""}`);
        return 1;
      }
    }
    if (sub === "status" || !sub) {
      const mode = process.env.NIULANG_ENGINE || "auto";
      const path = nativeWorkerPath(), named = process.env.NIULANG_ENGINE_NATIVE;
      const v = { mode, built: [NATIVE_WORKER_BUILT, NATIVE_WORKER_BUILT_CONDA].find((p) => existsSync(p)) ?? null, using: mode === "wasm" ? null : (path ?? null), problem: null as null | { kind: string; text: string; fix: string; detail: string } };
      if (v.using) {
        // Started and asked, as the server does: being there doesn't mean it can be used (batch 44 E).
        const e = routedEngine({ mode: mode === "native" ? "native" : "auto", nativePath: v.using });
        const p = await e.checkNative();
        if (p) v.problem = { ...p, detail: e.nativeDetail() ?? "" };
        e.close();
      }
      out(v, [
        `NIULANG_ENGINE=${mode}${process.env.NIULANG_ENGINE ? "" : " (the default)"}`,
        // The engine NIULANG_ENGINE_NATIVE names is the one meant: "not built" beside it would be about another (batch 44 fx3).
        named ? (existsSync(named) ? `native worker from NIULANG_ENGINE_NATIVE: ${named}` : `NIULANG_ENGINE_NATIVE names ${named}, which isn't there`)
          : v.built ? `native worker built: ${v.built}` : "native worker not built (pnpm niulang native build; Linux only so far)",
        ...(v.problem ? [`${v.problem.text} ${v.problem.fix}`, `details: ${v.problem.detail}`] : []),
        v.problem && mode === "native" ? "the server would refuse to work out shapes" : v.using && !v.problem ? `the server would use the native worker (${v.using}) for what it answers, WebAssembly for the rest` : "the server would use the WebAssembly worker for everything",
      ].join("\n"));
      return 0;
    }
    console.log(usage);
    return 1;
  }
  if (cmd === "meshes") {
    // A mesh for every STEP a page may show (batch 41 m1, Niulang 0238), made in the mesh thread, one at a time.
    const kbDir = rest[0];
    if (!kbDir) {
      console.log(usage);
      return 1;
    }
    const { ensureStepMesh } = await import("@zhinu/server/step-mesh");
    const steps = stepsToMesh(kbDir);
    const done = { made: 0, there: 0, failed: 0 };
    for (const rel of steps) {
      if (flags["dry-run"]) {
        console.log(rel);
        continue;
      }
      const t0 = performance.now();
      try {
        const r = await ensureStepMesh(join(kbDir, rel), { kbRoot: kbDir });
        done[r.made ? "made" : "there"]++;
        if (r.made) console.log(`made ${rel}.mesh (${Math.round(performance.now() - t0)} ms)`);
      } catch (e) {
        done.failed++;
        console.error(`couldn't mesh ${rel}: ${(e as Error).message}`);
      }
    }
    out({ steps: steps.length, ...done }, `${steps.length} STEP files: ${done.made} meshes made, ${done.there} already there${done.failed ? `, ${done.failed} couldn't be read` : ""}.`);
    return done.failed ? 1 : 0;
  }
  const sub = cmd === "ref" || cmd === "interface" || cmd === "kb" || cmd === "feature" || cmd === "mate" || cmd === "sketch" || cmd === "draw" || cmd === "assembly" || (cmd === "clash" && rest[0] === "tolerance") ? rest.shift() : undefined;
  const [kb, ...args] = rest;
  if (!kb) {
    console.log(usage);
    return 1;
  }
  // The engine worker only starts if a command needs it; closed at the end so the CLI exits.
  const engine = (cmd === "routes" && flags.sweep) || ["pad", "feature", "rollback", "recompute", "import", "direct", "clash", "params", "mass", "export", "drawing", "flat"].includes(cmd ?? "") || (cmd === "sketch" && sub === "edit") || (cmd === "draw" && sub === "keep") ? (await import("@niulang/engine")).routedEngine({ name: "engine:wasm (cli)", nativeName: "engine:native (cli)" }) : undefined;
  const h = makeHandlers(kb, engine ? { engine } : {});
  const needBy = () => {
    if (!by) throw new Error("who is writing? pass --by <handle or model id> (Zhinü D0016)");
    return by;
  };
  try {
    const json = (k: string) => {
      const v = flags[k];
      if (typeof v !== "string") throw new Error(`give --${k} '<json>'`);
      return JSON.parse(v) as Record<string, unknown>;
    };
    const reason = () => (typeof flags.reason === "string" ? { reason: flags.reason } : {});
    const tree = (r: Awaited<ReturnType<typeof h["body.get"]>>) => out(r, formatBody({ ...r, refChanges: "refChanges" in r ? (r as { refChanges: [] }).refChanges : [], changed: "changed" in r ? (r as { changed: [] }).changed : [] }));
    switch (cmd === "ref" || cmd === "interface" || cmd === "kb" || cmd === "feature" || cmd === "mate" || cmd === "sketch" || cmd === "draw" || cmd === "assembly" || (cmd === "clash" && sub) ? `${cmd} ${sub}` : cmd) {
      case "body": {
        const [x] = args;
        const items = await h["items.list"]({});
        tree(await h["body.get"](items.some((i) => i.id === x) ? { item: x! } : { body: x ?? "" }));
        return 0;
      }
      case "feature add": {
        tree(await h["feature.add"]({ item: args[0] ?? "", feature: json("feature") as never, by: needBy(), ...reason(), ...(typeof flags.body === "string" ? { body: flags.body } : {}), ...(typeof flags.after === "string" ? { after: flags.after } : {}), ...(flags["new-body"] ? { newBody: true } : {}) }));
        return 0;
      }
      case "feature edit": tree(await h["feature.edit"]({ feature: args[0] ?? "", set: json("set"), by: needBy(), ...reason() })); return 0;
      case "feature suppress": tree(await h["feature.suppress"]({ feature: args[0] ?? "", suppressed: true, by: needBy() })); return 0;
      case "feature unsuppress": tree(await h["feature.suppress"]({ feature: args[0] ?? "", suppressed: false, by: needBy() })); return 0;
      case "feature delete": tree(await h["feature.delete"]({ feature: args[0] ?? "", by: needBy(), ...reason(), ...(flags["with-dependents"] ? { withDependents: true } : {}) })); return 0;
      case "feature move": {
        const after = typeof flags.after === "string" ? flags.after : undefined;
        if (!after) throw new Error("feature move <kb> <feature> --after <feature | ->");
        tree(await h["feature.move"]({ feature: args[0] ?? "", after: after === "-" ? null : after, by: needBy() }));
        return 0;
      }
      case "feature keep":
      case "feature drop": tree(await h["feature.decide"]({ feature: args[0] ?? "", keep: sub === "keep", by: needBy() })); return 0;
      case "why": {
        const r = await h["intent.about"]({ about: args.join(" ") });
        out(r, r.text);
        return 0;
      }
      case "note": {
        const [kind, ...words] = args;
        if (kind !== "intent" && kind !== "decision") throw new Error('note <kb> intent|decision "<text>" --about <a>[,<b>…]');
        if (typeof flags.about !== "string") throw new Error("say what it is about: --about <feature>[,<feature>…]");
        const r = await h["intent.add"]({ kind, text: words.join(" "), about: flags.about.split(",").map((x) => x.trim()).filter(Boolean), ...(typeof flags.words === "string" ? { words: flags.words } : {}), by: needBy() });
        out(r, r.text);
        return 0;
      }
      case "params": {
        // params <kb> <item> [name=expr …] [--remove a,b] [--config <name> [--config-values '<json>']] [--active <name>|-] [--material PLA] [--density g/cm³] (Niulang D0164, D0165)
        const [item, ...sets] = args;
        if (!item) throw new Error("params <kb> <item> [name=expr …] [--remove a,b] [--config name --config-values '{\"wall\":\"3 mm\"}'] [--active name|-] [--material PLA]");
        const set = Object.fromEntries(sets.map((x) => { const i = x.indexOf("="); if (i < 1) throw new Error(`"${x}" isn't name=expression`); return [x.slice(0, i).trim(), x.slice(i + 1).trim()]; }));
        const changes = { ...(sets.length ? { set } : {}), ...(typeof flags.remove === "string" ? { remove: flags.remove.split(",") } : {}), ...(typeof flags.config === "string" ? { configuration: { name: flags.config, ...(typeof flags["config-values"] === "string" ? { values: JSON.parse(flags["config-values"]) as Record<string, string> } : {}), ...(flags["config-remove"] ? { remove: true } : {}) } } : {}), ...(typeof flags.active === "string" ? { active: flags.active === "-" ? null : flags.active } : {}), ...(typeof flags.material === "string" ? { material: flags.material } : {}), ...(typeof flags.density === "string" ? { density: Number(flags.density) } : {}) };
        const r = Object.keys(changes).length ? await h["params.set"]({ item, ...changes, by: needBy() }) : await h["params.get"]({ item });
        out(r, r.text);
        return 0;
      }
      case "make": {
        // make <kb> <item> [--process fdm|milling [--technology <id>] [--up +Z] [--sides +Z,-Z]] [--list] (Niulang 0250)
        const item = args[0] ?? "", dir = (x: string) => directionOf(x);
        if (flags.list) { const r = await h["make.get"]({ item }); out(r, r.text); return 0; }
        const p = flags.process;
        if (p !== undefined && p !== "fdm" && p !== "milling") throw new Error("--process fdm or --process milling");
        if (p) await h["params.set"]({ item, by: needBy(), making: { process: p, ...(typeof flags.technology === "string" ? { technology: flags.technology } : {}), ...(typeof flags.up === "string" ? { up: dir(flags.up) } : {}), ...(typeof flags.sides === "string" ? { sides: flags.sides.split(",").map(dir) } : {}) } });
        const r = await h["make.check"]({ item });
        out(r, r.text);
        return r.bodies.some((b) => b.findings.length || b.error) ? 2 : 0;
      }
      case "mass": {
        const [x] = args;
        const items = await h["items.list"]({});
        const r = await h["mass.get"]({ ...(items.some((i) => i.id === x) ? { item: x! } : { body: x ?? "" }), ...(typeof flags.material === "string" ? { material: flags.material } : {}), ...(typeof flags.density === "string" ? { density: Number(flags.density) } : {}) });
        out(r, r.text);
        return 0;
      }
      case "export": {
        // export <kb> stl|3mf <item> [--out path] | export <kb> csv <item> (parts list, Niulang 0254) | export <kb> dxf <face ref> [--out path] (Niulang D0167)
        const [format, what] = args;
        const o = typeof flags.out === "string" ? { out: flags.out } : {};
        if (format === "dxf") { const r = await h["export.dxf"]({ ref: args.slice(1).join(" "), ...o, by: needBy() }); out(r, r.text); return 0; }
        if (format === "csv") { const r = await h["export.parts"]({ item: what ?? "", ...o, by: needBy() }); out(r, r.text); return 0; }
        if (format !== "stl" && format !== "3mf" && format !== "step") throw new Error("export <kb> stl|3mf|step <item> | export <kb> csv <item> (its parts list) | export <kb> dxf <face ref>");
        const r = await h["export.mesh"]({ item: what ?? "", format, ...o, by: needBy() });
        out(r, r.text);
        return 0;
      }
      case "flat": {
        // flat <kb> <item> [--out path] [--no-write]: a sheet metal part's flat pattern and its DXF (Niulang D0186, D0187)
        const r = await h["sheet.flat"]({ item: args[0] ?? "", ...(typeof flags.out === "string" ? { out: flags.out } : {}), ...(flags["no-write"] ? { write: false } : {}), by: needBy() });
        out(r, r.text);
        return 0;
      }
      case "strength":
      case "vibration":
      case "heat": {
        // strength|vibration|heat <kb> <item> [--body id] [--run]: the setup and the last answer; --run solves first and waits (Niulang 0251, 0261)
        const at = { item: args[0] ?? "", ...(typeof flags.body === "string" ? { body: flags.body } : {}) };
        const study = cmd as "strength" | "vibration" | "heat";
        const read = (): Promise<StrengthView | VibrationView | HeatView> => h[`${study}.get`](at);
        let r = flags.run ? await h[`${study}.run`]({ ...at, by: needBy() }) : await read();
        while (r.job?.state === "running") {
          await new Promise((ok) => setTimeout(ok, 500));
          const now = await read();
          if (now.job && now.job.state === "running" && now.job.text !== r.job.text) process.stderr.write(`${now.job.text}\n`);
          r = now;
        }
        out(r, r.text);
        return r.job?.state === "failed" ? 1 : 0;
      }
      case "world": {
        const r = await h["motion.import"]({ path: resolve(args[0] ?? ""), ...(typeof flags.title === "string" ? { title: flags.title } : {}), ...(typeof flags.project === "string" ? { project: flags.project } : {}), by: needBy() });
        out(r, r.text);
        return 0;
      }
      case "shape": {
        const n = (k: string) => (typeof flags[k] === "string" ? { [k]: Number(flags[k]) } : {}), three = (k: string) => (typeof flags[k] === "string" ? { [k]: String(flags[k]).split(",").map(Number) as [number, number, number] } : {});
        const [a = 0, b = 0, c = 0] = (args[2] ?? "").split(",").map(Number), type = args[1];
        const shape = type === "cylinder" ? { type, radius: a, height: b } as const : type === "wall" ? { type, length: a, height: b, thick: c } as const : type === "box" || type === "ramp" ? { type, size: [a, b, c] as [number, number, number] } as const : undefined;
        if (!shape) throw new Error("the shape is box, ramp (length,width,height), wall (length,height,thickness) or cylinder (radius,height)");
        const r = await h["assembly.shape"]({ assembly: args[0] ?? "", shape, ...(flags.create ? { create: true } : {}), ...(typeof flags.title === "string" ? { title: flags.title } : {}), ...(typeof flags.from === "string" ? { from: flags.from } : {}), ...three("at"), ...three("turn"), ...n("grams"), ...n("friction"), by: needBy() });
        out(r, r.text);
        return 0;
      }
      case "motion": {
        // motion <kb> <assembly> [--run]: what moves, what is set, the last answer; --run moves it first and waits (Niulang 0258)
        const at = { item: args[0] ?? "" };
        if (flags.export) { const r = await h["motion.export"]({ ...at, by: needBy() }); out(r, r.text); return 0; }
        if (typeof flags.drive === "string") {
          const legs = flags.drive.split("/").map((l) => l.split(",").map(Number));
          if (legs.some((l) => l.length !== 3 || l.some((x) => !Number.isFinite(x)))) throw new Error("--drive is forward,turn,seconds, such as 1,0,2/0.5,1,1");
          await h["motion.drive"]({ ...at, by: needBy() });
          try { for (const [forward, turn, seconds] of legs) { const r = await h["motion.steer"]({ ...at, forward: forward!, turn: turn!, seconds: seconds!, wait: true, by: needBy() }); out(r, r.text); } } finally { await h["motion.park"]({}); }
          return 0;
        }
        let r = flags.run ? await h["motion.run"]({ ...at, by: needBy() }) : await h["motion.get"](at);
        while (r.job?.state === "running") {
          await new Promise((ok) => setTimeout(ok, 300));
          r = await h["motion.get"](at);
        }
        out(r, r.text);
        return r.job?.state === "failed" ? 1 : 0;
      }
      case "rollback": tree(await h["body.rollback"]({ body: args[0] ?? "", ...(args[1] ? { to: args[1] } : {}), by: needBy() })); return 0;
      case "recompute": tree(await h["body.recompute"]({ body: args[0] ?? "", by: needBy() })); return 0;
      case "import": tree(await h["body.import"]({ body: args[0] ?? "", by: needBy() })); return 0;
      case "measure": {
        const [item, a, b] = args;
        if (!item || !a) throw new Error("measure <kb> <item> <a> [<b>]");
        const at = (x: string) => (x.startsWith("edge:") ? { edge: x.slice(5).split("|") as [string, string] } : x.startsWith("body:") ? { body: x.slice(5) } : /^-?[\d.]+,-?[\d.]+,-?[\d.]+$/.test(x) ? { point: x.split(",").map(Number) as [number, number, number] } : { ref: x });
        const r = await h.measure({ item, a: at(a), ...(b ? { b: at(b) } : {}), ...(flags.show ? { show: true } : {}), ...(typeof flags.label === "string" ? { label: flags.label } : {}), by: flags.show ? needBy() : (by ?? "cli") });
        out(r, r.text + (r.kept ? ` (kept on the 3D view: ${r.kept.id})` : ""));
        return 0;
      }
      case "direct": {
        // direct <kb> <op> <face ref…> [--body b] [--distance mm] [--move x,y,z] [--axis ox,oy,oz,dx,dy,dz --angle deg] (D0049)
        const [op, ...faces] = args;
        const nums = (k: string) => (typeof flags[k] === "string" ? String(flags[k]).split(",").map(Number) : undefined);
        const ax = nums("axis");
        tree(await h.direct({
          op: (op ?? "") as never, faces, by: needBy(),
          ...(typeof flags.body === "string" ? { body: flags.body } : {}),
          ...(typeof flags.distance === "string" ? { distance: Number(flags.distance) } : {}),
          ...(nums("move") ? { move: nums("move") as [number, number, number] } : {}),
          ...(ax ? { axis: { origin: ax.slice(0, 3) as [number, number, number], dir: ax.slice(3, 6) as [number, number, number] } } : {}),
          ...(typeof flags.angle === "string" ? { angle: Number(flags.angle) } : {}),
          ...(typeof flags.item === "string" ? { item: flags.item } : {}),
          ...(typeof flags["axis-ref"] === "string" ? { axisRef: flags["axis-ref"] } : {}),
          ...(typeof flags.factor === "string" ? { factor: Number(flags.factor) } : {}),
          ...(nums("about") ? { about: nums("about") as [number, number, number] } : {}),
          ...(nums("plane") ? { plane: { origin: nums("plane")!.slice(0, 3) as [number, number, number], normal: nums("plane")!.slice(3, 6) as [number, number, number] } } : {}),
          ...(typeof flags["plane-ref"] === "string" ? { planeRef: flags["plane-ref"] } : {}),
          ...(typeof flags.hole === "string" ? { hole: Number(flags.hole) } : {}),
          ...(typeof flags.join === "string" ? { join: Number(flags.join) } : {}),
          ...(typeof flags.within === "string" ? { within: Number(flags.within) } : {}),
          ...(flags.copy ? { copy: true } : {}),
          ...(typeof flags.title === "string" ? { title: flags.title } : {}),
        }));
        return 0;
      }
      case "mesh-look": {
        const r = await h["mesh.look"]({ body: args[0] ?? "", ...(typeof flags.hole === "string" ? { hole: Number(flags.hole) } : {}), ...(typeof flags.join === "string" ? { join: Number(flags.join) } : {}) });
        out(r, r.text);
        return 0;
      }
      case "items": {
        const r = await h["items.list"]({});
        out(r, r.length ? r.map((i) => `${i.cellKind.padEnd(10)} ${i.id.padEnd(24)} ${i.title}  (${i.dir})`).join("\n") : "No cells (no cell README.md with kind: cell, nor an old cell.json).");
        return 0;
      }
      case "show": {
        const r = await h["item.get"]({ item: args[0] ?? "" });
        const lines = [`${r.item.title} (${r.item.cellKind}, ${r.item.id}) in ${r.dir}`];
        for (const b of r.bodies) {
          lines.push(`  body ${b.body.id}: ${b.body.title} (${b.step})`);
          for (const ref of b.refs) lines.push(`    ref ${ref.name.padEnd(18)} ${ref.role.padEnd(15)} ${ref.geometry.type}${ref.lost ? "  LOST: its faces weren't found in the changed STEP" : ""}  (${ref.id})`);
        }
        if (r.board) {
          lines.push(`  board: ${r.board.thickness} mm thick, outline ${r.board.outline.map((l) => `${l.length} points`).join(", ")}`);
          lines.push(`  holes: ${r.board.holes.map((x) => `${x.ref} ⌀${x.diameter}`).join(", ")}`);
          const tall = [...r.board.heights].sort((a, b) => b.height - a.height).slice(0, 5);
          lines.push(`  tallest: ${tall.map((t) => `${t.ref} ${t.height} mm (${t.source})`).join(", ")}`);
        }
        out(r, lines.join("\n"));
        return 0;
      }
      case "fit": {
        const r = await h["fit.check"]({ assembly: args[0] ?? "" });
        out(r, formatFit(r));
        return r.ok ? 0 : 2;
      }
      case "across": {
        const r = await h.across({ assembly: args[0] ?? "", subject: args.slice(1).join(" ") });
        out(r, r.text);
        return r.matches.length ? 0 : 2;
      }
      case "ref name": {
        const [body, name, faces] = args;
        if (!body || !name || !faces) throw new Error("ref name <kb> <body> <name> <face,face,…>");
        const role = typeof flags.role === "string" ? (flags.role as "mount") : undefined;
        const r = await h["ref.name"]({ body, name, faces: faces.split(",").map(Number), by: needBy(), ...(role ? { role } : {}) });
        out(r, `Named ${r.name} (${r.id}): ${r.geometry.type} from ${r.faces.length} face(s).`);
        return 0;
      }
      case "ref rename": {
        const [ref, ...name] = args;
        const r = await h["ref.rename"]({ ref: ref ?? "", name: name.join(" "), by: needBy() });
        out(r, `Renamed to ${r.name} (${r.id}); old names stay aliases: ${r.aliases.join(", ") || "none"}.`);
        return 0;
      }
      case "interface propose": {
        const r = await h["interface.propose"]({ assembly: args[0] ?? "" });
        out(r, r.length ? [`${r.length} proposal(s) (nothing written; keep them with \`interface accept\` or one by one with \`interface add\`):`, ...r.map((p) => `  ${p.title}  (${p.provenance.note ?? ""})`)].join("\n") : "Nothing to propose: every hole has an interface, or no mount ref is near one.");
        return 0;
      }
      case "interface accept": {
        const ps = await h["interface.propose"]({ assembly: args[0] ?? "" });
        const done = [];
        for (const { kind: _k, about: _a, provenance: _p, ...p } of ps) done.push(await h["interface.add"]({ assembly: args[0] ?? "", interface: p, by: needBy() }));
        out(done, done.length ? done.map((d) => `Kept ${d.title} (${d.id}).`).join("\n") : "Nothing to keep.");
        return 0;
      }
      case "interface add": {
        const text = typeof flags["json-file"] === "string" ? readFileSync(flags["json-file"], "utf8") : typeof flags.interface === "string" ? flags.interface : "";
        if (!text) throw new Error("interface add <kb> <assembly> --interface '<json>' (or --json-file <file>)");
        const r = await h["interface.add"]({ assembly: args[0] ?? "", interface: JSON.parse(text), by: needBy() });
        out(r, `Kept ${r.title} (${r.id}).`);
        return 0;
      }
      case "pad": {
        const [item] = args;
        const length = Number(flags.length);
        if (!item || !Number.isFinite(length)) throw new Error("pad <kb> <item> --length <mm> (--rect <w>x<h> | --sketch-file <file>)");
        let sketch: SketchDraft;
        if (typeof flags["sketch-file"] === "string") sketch = JSON.parse(readFileSync(flags["sketch-file"], "utf8"));
        else if (typeof flags.rect === "string") {
          const [w, hh] = flags.rect.split("x").map(Number);
          const holes = typeof flags.hole === "string" ? [flags.hole.split(",").map(Number)].map(([x, y, d]) => ({ center: [x!, y!] as [number, number], diameter: d! })) : [];
          const { id: _id, ...r } = rectangleSketch({ id: "x", width: w!, height: hh!, holes });
          sketch = r;
        } else throw new Error("give --rect <w>x<h> or --sketch-file <file>");
        const r = await h.pad({
          item, sketch, length, by: needBy(),
          ...(typeof flags.title === "string" ? { title: flags.title } : {}), ...(typeof flags.feature === "string" ? { feature: flags.feature } : {}),
          ...(typeof flags.side === "string" ? { sideType: flags.side as "symmetric" } : {}), ...(typeof flags.length2 === "string" ? { length2: Number(flags.length2) } : {}),
          ...(flags.reversed ? { reversed: true } : {}),
        });
        const p = r.props;
        out(r, [`${r.feature.title} (${r.feature.id}) → ${r.step}`, `  volume ${p.volume.toFixed(3)} mm³, area ${p.area.toFixed(3)} mm², ${p.faces} faces, ${p.edges} edges, ${p.vertices} vertices`, ...r.refs.map((x) => `  ref ${x.name}  (${x.id}, ${x.geometry.type})`), ...(r.lost.length ? [`  lost: ${r.lost.join(", ")}`] : [])].join("\n"));
        return 0;
      }
      case "clash tolerance": {
        const r = await h["clash.settings"]({ assembly: args[0] ?? "", ...(args[1] !== undefined ? { tolerance: Number(args[1]), by: needBy() } : { by: by || "cli" }) });
        out(r, r.text);
        return 0;
      }
      case "clash": {
        const tol = typeof flags.tolerance === "string" ? { tolerance: Number(flags.tolerance) } : {};
        if (typeof flags.sweep === "string") {
          // --sweep <mate> <from>..<to>[:<steps>]: the mate is the flag's value, the range the next word
          const m = /^(-?[\d.]+)\.\.(-?[\d.]+)(?::(\d+))?$/.exec(args[1] ?? "");
          if (!m) throw new Error("clash <kb> <assembly> --sweep <mate> <from>..<to>[:<steps>], e.g. --sweep hinge-angle 0..60:31");
          const r = await h["clash.sweep"]({ assembly: args[0] ?? "", mate: flags.sweep, from: Number(m[1]), to: Number(m[2]), ...(m[3] ? { count: Number(m[3]) } : {}), ...tol });
          out(r, r.text);
          return r.pairs.length ? 2 : 0;
        }
        const r = await h["clash.check"]({ assembly: args[0] ?? "", mesh: false, ...tol });
        out(r, r.text);
        return r.clashes.length ? 2 : 0;
      }
      case "drawing": {
        const [x] = args;
        if (!x) throw new Error("drawing <kb> <drawing> | drawing <kb> <item> --new");
        let r;
        if (flags.new) r = await h["drawing.create"]({ item: x, ...(typeof flags.views === "string" ? { views: flags.views.split(",") as never } : {}), ...(typeof flags.sheet === "string" ? { sheet: flags.sheet as never } : {}), ...(typeof flags.projection === "string" ? { projection: flags.projection as never } : {}), ...(typeof flags.scale === "string" ? { scale: Number(flags.scale) } : {}), by: needBy() });
        else if (typeof flags.dim === "string") r = await h["drawing.dimension"]({ drawing: x, ...json("dim"), by: needBy() } as never);
        else if (typeof flags.view === "string") r = await h["drawing.view"]({ drawing: x, ...json("view"), by: needBy() } as never);
        else if (typeof flags.note === "string") r = (await h["drawing.edit"]({ drawing: x, addNote: flags.note, by: needBy() })) as Awaited<ReturnType<(typeof h)["drawing.get"]>>;
        else r = await h["drawing.get"]({ drawing: x });
        if (typeof flags.export === "string") {
          const e = await h["drawing.export"]({ drawing: r.drawing.id, format: flags.export as never, by: needBy() });
          out(e, e.text);
          return 0;
        }
        out(r, r.text);
        return r.dims.some((d) => d.state !== "ok") ? 2 : 0;
      }
      case "routes": {
        const r = await h["route.get"]({ assembly: args[0] ?? "", ...(args[1] ? { route: args[1] } : {}), ...(flags.sweep ? { sweep: true, by: by || "niulang (cli)" } : {}) });
        const swept = r.routes.filter((x) => x.sweep).map((x) => `${x.route.title}: swept, ${x.sweep!.volume.toFixed(1)} mm³, STEP in ${x.sweep!.step} (${x.sweep!.ms} ms)`);
        out(r, [r.text, ...swept].join("\n"));
        return r.routes.some((x) => x.geometry.findings.some((f) => f.level === "warn")) ? 2 : 0;
      }
      case "assembly upgrade": {
        const files = [...loadNiulang(kb).assemblies.values()].map((a) => a.file);
        if (flags["dry-run"]) {
          const old = files.filter((f) => f.endsWith("assembly.jsonl")).filter((f) => upgradeAssemblyText(readFileSync(join(kb, f), "utf8")).changed);
          out(old, old.length ? `Would upgrade to assembly format v${ASSEMBLY_VIEW_SCHEMA_VERSION} (dry run, nothing written):\n${old.join("\n")}` : `Every assembly view is at format v${ASSEMBLY_VIEW_SCHEMA_VERSION} already.`);
          return 0;
        }
        const done = upgradeAssemblyFiles(kb, files);
        out(done, done.length ? `Upgraded to assembly format v${ASSEMBLY_VIEW_SCHEMA_VERSION} (each backed up first):\n${done.map((d) => `${d.file} (was v${d.from}; old file in ${d.backup})`).join("\n")}` : `Every assembly view is at format v${ASSEMBLY_VIEW_SCHEMA_VERSION} already.`);
        return 0;
      }
      case "mates": {
        const r = await h["mates.get"]({ assembly: args[0] ?? "" });
        out(r, r.text);
        return r.solve.status === "over" ? 2 : 0;
      }
      case "mate propose":
      case "mate add": {
        const [assembly, from, to] = args;
        if (!assembly || !from || !to) throw new Error(`mate ${sub} <kb> <assembly> <from> <to>`);
        const p = await h["mate.propose"]({ assembly, from: endArg(from), to: endArg(to), ...(typeof flags.type === "string" ? { mate: flags.type as MateType } : {}), ...(flags.flip ? { flip: true } : flags["no-flip"] ? { flip: false } : {}), ...(typeof flags.offset === "string" ? { offset: Number(flags.offset) } : {}), ...(typeof flags.angle === "string" ? { angle: Number(flags.angle) } : {}), ...ratioFlag(flags), ...(typeof flags.from2 === "string" ? { from2: endArg(flags.from2) } : {}), ...(typeof flags.to2 === "string" ? { to2: endArg(flags.to2) } : {}) });
        if (sub === "propose") {
          out(p, [p.text, ...p.readings.map((r, i) => `  reading ${i + 1}: ${r.mate.mate}${r.mate.flip ? " (flipped)" : ""}: ${r.why}`)].join("\n"));
          return 0;
        }
        const r = await h["mate.add"]({ assembly, mate: p.mate, by: needBy() });
        out(r, `${r.mate.state === "proposed" ? "Proposed" : "Kept"} ${r.mate.title} (${r.mate.id}).\n${r.text}`);
        return 0;
      }
      case "mate edit": {
        const [assembly, mate] = args;
        const r = await h["mate.edit"]({ assembly: assembly ?? "", mate: mate ?? "", by: needBy(), ...(flags.flip ? { flip: true } : flags["no-flip"] ? { flip: false } : {}), ...(typeof flags.offset === "string" ? { offset: Number(flags.offset) } : {}), ...(typeof flags.angle === "string" ? { angle: Number(flags.angle) } : {}), ...ratioFlag(flags), ...(typeof flags.phase === "string" ? { phase: Number(flags.phase) } : {}), ...(typeof flags.type === "string" ? { type: flags.type as MateType } : {}), ...(flags.suppress ? { suppressed: true } : flags.unsuppress ? { suppressed: false } : {}) });
        out(r, r.text);
        return 0;
      }
      case "mate keep":
      case "mate drop": {
        const r = await h["mate.decide"]({ assembly: args[0] ?? "", mate: args[1] ?? "", keep: sub === "keep", by: needBy() });
        out(r, r.text);
        return 0;
      }
      case "mate remove": {
        const r = await h["mate.remove"]({ assembly: args[0] ?? "", mate: args[1] ?? "", by: needBy() });
        out(r, formatSolve(r.solve, r.mates));
        return 0;
      }
      case "assembly create": {
        const [title, ...parts] = args;
        if (!title) throw new Error("assembly create <kb> <title> <part[:qty]>…");
        const r = await h["assembly.create"]({ title, ...(typeof flags.id === "string" ? { id: flags.id } : {}), parts: parts.map((p) => { const [item, q] = p.split(":"); return { item: item!, ...(q ? { qty: Number(q) } : {}) }; }), by: needBy() });
        out(r, r.text);
        return 0;
      }
      case "assembly add": {
        const r = await h["assembly.add"]({ assembly: args[0] ?? "", ...(args[1] ? { item: args[1] } : {}), ...(typeof flags.qty === "string" ? { qty: Number(flags.qty) } : {}), ...(typeof flags.body === "string" ? { body: flags.body } : {}), ...(flags.supplied ? { supplied: true } : {}), by: needBy() });
        out(r, r.text);
        return 0;
      }
      case "assembly supplied": {
        const r = await h["assembly.supplied"]({ assembly: args[0] ?? "", instance: args[1] ?? "", supplied: args[2] !== "no", by: needBy() });
        out(r, r.text);
        return 0;
      }
      case "assembly mirror": {
        // zhinu niulang assembly mirror <assembly> <instance>… --normal 1,0,0 [--origin x,y,z] | --face <instance>:<face> [--copy same|opposite]
        const vec = (x: unknown) => (typeof x === "string" ? (x.split(",").map(Number) as [number, number, number]) : undefined);
        const face = typeof flags.face === "string" ? /^([^:]+):(.+)$/.exec(flags.face) : undefined;
        const normal = vec(flags.normal), origin = vec(flags.origin);
        if (!face && !normal) throw new Error("say the plane: --normal x,y,z [--origin x,y,z], or --face <instance>:<face>");
        const r = await h["assembly.mirror"]({ assembly: args[0] ?? "", instances: args.slice(1), plane: face ? { instance: face[1]!, ref: face[2]! } : { normal: normal!, ...(origin ? { origin } : {}) }, ...(flags.copy === "same" || flags.copy === "opposite" ? { copy: flags.copy } : {}), by: needBy() });
        out(r, r.text);
        return 0;
      }
      case "assembly remove": {
        const r = await h["assembly.remove"]({ assembly: args[0] ?? "", instance: args[1] ?? "", by: needBy() });
        out(r, r.text);
        return 0;
      }
      case "drive": {
        const n = (k: string) => (typeof flags[k] === "string" ? { [k]: Number(flags[k]) } : {});
        const r = await h.drive({ assembly: args[0] ?? "", ...(typeof flags.mate === "string" ? { mate: flags.mate } : {}), ...(typeof flags.instance === "string" ? { instance: flags.instance } : {}), ...n("motion"), ...n("value"), ...n("from"), ...n("to"), ...n("steps"), ...n("min"), ...n("max"), ...(flags.keep ? { keep: true, by: needBy() } : by ? { by } : {}) });
        out(r, formatDrive(r));
        return r.frames.every((f) => f.holds) ? 0 : 2;
      }
      case "mate suggest": {
        const r = await h["mate.suggest"]({ assembly: args[0] ?? "" });
        out(r, r.text);
        return 0;
      }
      case "draw read":
      case "draw keep": {
        // A drawing as JSON: { strokes: [[{x,y},…],…], camera: {position, target, up?, fov?}, size: [w, h], words? }
        // (a view ink space's strokes, camera and size), from --file.
        if (typeof flags.file !== "string") throw new Error(`draw ${sub} <kb> <item> --file <drawing.json>${sub === "keep" ? " [--reading 1|2|3] [--length <mm>] [--through]" : ""}`);
        const dr = JSON.parse(readFileSync(flags.file, "utf8"));
        const p = { item: args[0] ?? "", strokes: dr.strokes, camera: dr.camera, size: dr.size, ...(dr.words ? { words: dr.words } : {}) };
        if (sub === "read") { const r = await h["draw.read"](p); out(r, r.text); return 0; }
        const set = { ...(typeof flags.length === "string" ? { length: Number(flags.length) } : {}), ...(flags.through ? { type: "through-all" as const } : {}) };
        const r = await h["draw.keep"]({ ...p, ...(typeof flags.reading === "string" ? { reading: Number(flags.reading) } : {}), ...(Object.keys(set).length ? { set } : {}), by });
        out(r, `${r.reading.title}: added.\n${r.text}`);
        return 0;
      }
      case "sketch list": {
        const r = await h["sketch.list"]({ item: args[0] ?? "" });
        out(r, r.map((s) => `${s.id} (${s.title}): ${s.text}${s.proposed ? ` ${s.proposed} proposed values not kept yet.` : ""}`).join("\n") || "No sketches.");
        return 0;
      }
      case "sketch show": {
        const r = await h["sketch.get"]({ sketch: args[0] ?? "" });
        out(r, formatSketch(r));
        return 0;
      }
      case "sketch edit": {
        const text = typeof flags["ops-file"] === "string" ? readFileSync(flags["ops-file"], "utf8") : typeof flags.ops === "string" ? flags.ops : "";
        if (!args[0] || !text) throw new Error("sketch edit <kb> <sketch> --ops '<json>' (or --ops-file <file>)");
        const on = typeof flags.on === "string" ? flags.on : undefined;
        const support: SketchSupport | undefined = on ? (["XY", "XZ", "YZ"].includes(on) ? { kind: "datum", plane: on as "XY" } : { kind: "face", ref: on }) : undefined;
        const r = await h["sketch.edit"]({
          sketch: args[0], ops: JSON.parse(text), by: needBy(),
          ...(typeof flags.item === "string" ? { item: flags.item } : {}), ...(typeof flags.title === "string" ? { title: flags.title } : {}),
          ...(support ? { support } : {}), ...(flags["no-repad"] ? { repad: false } : {}),
        });
        out(r, formatSketch(r));
        return r.report.status === "over" || r.report.status === "failed" ? 1 : 0;
      }
      case "sketch solve": {
        if (typeof flags["sketch-file"] !== "string") throw new Error("sketch solve <kb> --sketch-file <file> [--ops '<json>']");
        const r = await h["sketch.solve"]({ sketch: JSON.parse(readFileSync(flags["sketch-file"], "utf8")), ...(typeof flags.ops === "string" ? { ops: JSON.parse(flags.ops) } : {}) });
        out(r, formatSketch(r));
        return 0;
      }
      case "kb check": {
        const { kb: opened } = await openNiulangKb(kb);
        const errors = opened.index.findings.filter((f) => f.severity === "error").length;
        out(opened.index.findings, formatCheck(opened.index, { all: !!flags.all }));
        return errors ? 1 : 0;
      }
      case "kb search": {
        const { kb: opened } = await openNiulangKb(kb);
        out(null, formatSearch(opened.index, args.join(" ")));
        return 0;
      }
      case "call": {
        const [method, params] = args;
        const r = await call(h, method ?? "", params ? JSON.parse(params) : {});
        console.log(JSON.stringify(r, null, 2));
        return 0;
      }
      default:
        console.log(usage);
        return 1;
    }
  } catch (e) {
    console.error((e as Error).message);
    return 1;
  } finally {
    engine?.close();
  }
}

/** A coupling's numbers on the command line: `--ratio 20:40`, `--lead 2`. */
function ratioFlag(flags: Record<string, unknown>): { ratio?: [number, number]; lead?: number } {
  const r = typeof flags.ratio === "string" ? flags.ratio.split(":").map(Number) : undefined;
  if (r && (r.length !== 2 || !r.every((x) => x > 0))) throw new Error("--ratio is two numbers, e.g. --ratio 20:40");
  return { ...(r ? { ratio: [r[0]!, r[1]!] } : {}), ...(typeof flags.lead === "string" ? { lead: Number(flags.lead) } : {}) };
}

/** A mate end on the command line: `<instance>/<ref>` or a point `x,y,z[@instance]` (hit-tested).
 *  A part inside a sub-assembly is `gearbox/gear-a/ref:bore` (0243): the ref then starts with ref:, hole: or face:. */
export function endArg(s: string): MateEndInput {
  const pt = /^(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)(?:@(.+))?$/.exec(s);
  if (pt) return { at: [Number(pt[1]), Number(pt[2]), Number(pt[3])] as Vec3, ...(pt[4] ? { instance: pt[4] } : {}) };
  const deep = /^(.+)\/((?:ref|hole|face):.+)$/.exec(s);
  if (deep) return { instance: deep[1]!, ref: deep[2]! };
  const i = s.indexOf("/");
  if (i <= 0) throw new Error(`"${s}" isn't an end: <instance>/<ref> (board/hole:P5) or x,y,z[@instance]`);
  return { instance: s.slice(0, i), ref: s.slice(i + 1) };
}

if (import.meta.main) {
  keepWasmCode(); // before any thread starts
  process.exitCode = await main(process.argv.slice(2));
}

/**
 * The STEP files a page may show (batch 41 m1): every `.step` / `.stp` in the knowledge base but its exports (files out,
 * `derived/exports/`, which no view draws) and this machine's `_kb/local` (backups, trash), as knowledge base paths.
 */
export function stepsToMesh(kb: string): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    let entries: Dirent[];
    try {
      entries = readdirSync(join(kb, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        // Not the old `_kb/trash` / `_kb/backups` either (batch 41 rn): no view shows them, and a mesh written there would
        // change a backup.
        if (e.name === ".git" || e.name === "node_modules" || e.name === "exports" || r === "_kb/local" || r === "_kb/trash" || r === "_kb/backups") continue;
        walk(r);
      } else if (/\.(step|stp)$/i.test(e.name) || (isMeshPath(e.name) && existsSync(join(kb, `${r}.json`)))) out.push(r); // an STL is a body only with its record
    }
  };
  walk("");
  return out.sort();
}
