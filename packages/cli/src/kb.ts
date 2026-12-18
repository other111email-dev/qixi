/**
 * `zhinu kb …`: the knowledge base engine from the command line (D0108, D0109).
 * Read-only on the knowledge base's own files; the index goes to _kb/index/
 * in a Zhinü knowledge base, or to a cache outside any other folder.
 */
import { installLayoutFootprintSource } from "@zhinu/server/layout-store";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { KB_GUIDE, newKbFiles, sortFindings, summarize } from "@zhinu/kb";
import { datasheetRecordFindings, cellIdFindings, leftoverWhiteboardFindings, testbenchFindings, writeTestbenchesReadmes, modelNotReportedFindings, drawingsLeftBehindFindings, fixLinks, formatAbout, formatCheck, formatSearch, formatShow, gitSetup, initKb, jsonlFindings, listConflicts, migrateCellFiles, migrateChatLayout, migrateKbV6, migrateKbV7, migrateKbV8, migrateKbV9, migrateKbV10, migrateKbV11, migrateKbV12, migrateKbV13, migrateKbV14, migrateKbV15, migrateKbV16, migrateKbV17, migrateKbV18, migrateKbV19, migrateKbV20, migrateKbV21, knowledgeKindFindings, viewKnowledgeFindings, migrateRootLayout, migrateToProjects, resolveConflictInFile, writeMetrics, writeNode } from "@zhinu/kb-host";
import { fileURLToPath } from "node:url";
import { mergeDriverMain } from "./kb-merge-driver.ts";
import { openZhinuKb } from "@zhinu/kb-zhinu";
import type { Writer } from "@zhinu/kb";
import { isJsonlFile, jsonlToMarkdown } from "@zhinu/core";

export const kbUsage = `usage:
  zhinu kb index     <dir>                 build or update the index; print a summary
  zhinu kb check     <dir> [--all] [--json] links, mentions, READMEs, ids (exit 1 on errors)
  zhinu kb show      <dir> <ref>           a node or subject: links, what points at it
  zhinu kb show      <file> --md           a .jsonl file as readable Markdown (knowledge by subject, history as a
                                           timeline, others as a table; the viewer's Preview, batch 31 f9); reads only
  zhinu kb about     <dir> <subject>       everything about a part, net, unit, …, by kind
  zhinu kb backlinks <dir> <ref>           same as show (what points at it is included)
  zhinu kb search    <dir> <text>          nodes and subjects by id, title, alias or path
  zhinu kb write     <dir> <path> --node '<json>' [--body <text> | --body-file <file>] [--agent <model id>] [--actor <name>]
                                           add or update one node, checked first (warn or block: _kb/ownership.md)
  zhinu kb fix-links <dir> [--apply]       update link paths that went out of date
  zhinu kb metrics   <dir>                 what the write checks found and cost (for warn vs block)
  zhinu kb init      <dir> [--name NAME]   start a knowledge base (never overwrites files)
  zhinu kb migrate   <dir> [--dry-run] [--json]  bring a knowledge base up to date, once each: items from products/ into
                                           projects (D0364, v2; the untouched products/ kept in _kb/backups/), then the
                                           root layout (D0459, D0460, v3: units/ → production/units/, ink and
                                           whiteboards → chat/, backups → _kb/backups/), …, then v6 (Qixi Q0005,
                                           Q0006, Q0008: _kb/local/, project slugs and READMEs, the cell layout with
                                           views/<view>/, units with their cells, .gitignore, AGENTS.md); nothing is deleted
                                           then v7 (Qixi Q0011: .gitattributes; the .jsonl view and knowledge files), then v8 (Q0016: views/simulation), then v9 (Q0020: views/models), then v10 (Q0021: the config view), then v11 (Q0023: the datasheet view), then v12 (Q0024: a cell's ink in chat/ink/, comments as knowledge), then v13 (Q0026: sheet text as notes), then v14 (Q0027: library cells' ownership homes), then v15 (Niulang 0231: drawings in views/drawing/), then v16 (Niulang 0234: a library cell's stored STEP in views/3d/imported/), then v17 (Q0031: whiteboards in their cells' views/whiteboard/), then v18 (Q0036: the datasheet as records), then v19 (Q0037: one knowledge home per cell), then v20 (Q0042: the knowledge folder by kind, probes, knowledge history)
  zhinu kb git-setup <dir>                 in a git clone of the knowledge base: write .gitattributes and register the
                                           qixi merge driver (.jsonl files merged object by object, Q0011)
  zhinu kb merge-driver <base> <ours> <theirs> [<path>]   what git runs (%O %A %B %P); conflicts become records
  zhinu kb conflicts <dir> [<folder>] [--json]            open conflict records a merge left
  zhinu kb resolve-conflict <dir> <file> <id> --take before|after   keep yours (before) or take theirs (after)
  zhinu kb guide                           how ids, about, links and the index work
<ref> is a node id, a path relative to <dir>, a subject (net:…, unit:0042) or a name (VIN).`;

function gitUser(): string | undefined {
  try {
    return execFileSync("git", ["config", "user.name"], { encoding: "utf8" }).trim() || undefined;
  } catch {
    return undefined;
  }
}

/** Who is writing (D0016): an agent if --agent or ZHINU_AGENT_MODEL says so (on behalf of the person), else the person. */
function writer(flags: KbFlags): Writer | string {
  const person = flags.actor ?? process.env.ZHINU_HUMAN ?? gitUser();
  const model = flags.agent ?? process.env.ZHINU_AGENT_MODEL;
  if (model) return { kind: "agent", id: model, model, ...(process.env.ZHINU_AGENT_PROVIDER ? { provider: process.env.ZHINU_AGENT_PROVIDER } : {}), ...(person ? { onBehalfOf: person } : {}) };
  if (person) return { kind: "human", id: person };
  return "can't tell who is writing: pass --actor <name> (a person) or --agent <model id> (an AI), or set git config user.name";
}

export interface KbFlags { take?: string; "dry-run"?: boolean; json?: boolean; all?: boolean; name?: string; node?: string; body?: string; "body-file"?: string; agent?: string; actor?: string; apply?: boolean; md?: boolean; "fix-readmes"?: boolean }

export async function runKb(args: string[], flags: KbFlags): Promise<number> {
  const [sub, dir, ...rest] = args;
  // A file as readable Markdown (batch 31 f9, Q0017): the text viewer's Preview, for power users and outside agents.
  // Reads the file only: the knowledge base isn't opened (nothing is indexed or written).
  if (sub === "show" && flags.md && dir) {
    let text: string;
    try {
      text = readFileSync(resolve(dir), "utf8");
    } catch (e) {
      console.error(`zhinu: ${(e as Error).message}`);
      return 1;
    }
    const path = resolve(dir).split(/[\\/]/).join("/");
    console.log(isJsonlFile(path) ? jsonlToMarkdown(path, text).trimEnd() : text.trimEnd());
    return 0;
  }
  if (sub === "guide") {
    console.log(KB_GUIDE);
    return 0;
  }
  // Qixi Q0011: git's merge driver (its arguments are files, not a knowledge base).
  if (sub === "merge-driver") return mergeDriverMain(args.slice(1));
  if (sub === "git-setup" && dir) {
    try {
      const r = gitSetup(resolve(dir), { script: fileURLToPath(new URL("./kb-merge-driver.ts", import.meta.url)) });
      console.log(`${r.gitattributes.written ? "Wrote" : "Kept"} ${r.gitattributes.path}; registered the qixi merge driver in ${r.repo}/.git/config:\n  ${r.driver}`);
      return 0;
    } catch (e) {
      console.error(`zhinu: ${(e as Error).message}`);
      return 1;
    }
  }
  if (sub === "conflicts" && dir) {
    const list = listConflicts(resolve(dir), rest[0] ?? "");
    if (flags.json) console.log(JSON.stringify(list, null, 2));
    else if (!list.length) console.log("No open conflicts.");
    else for (const c of list) console.log(`${c.file}  ${c.id}: ${c.fields.map((f) => `${f.path.join(".") || "(whole object)"}: before ${JSON.stringify(f.ours) ?? "(none)"}, after ${JSON.stringify(f.theirs) ?? "(none)"}`).join("; ")}`);
    return 0;
  }
  if (sub === "resolve-conflict" && dir) {
    const [file, id] = rest;
    const take = flags.take === "before" || flags.take === "ours" ? "ours" : flags.take === "after" || flags.take === "theirs" ? "theirs" : undefined;
    if (!file || !id || !take) {
      console.error("usage: zhinu kb resolve-conflict <dir> <file> <id> --take before|after");
      return 1;
    }
    try {
      resolveConflictInFile(resolve(dir), file, id, take);
      console.log(`${id}: ${take === "ours" ? "kept yours (before)" : "took theirs (after)"} in ${file}.`);
      return 0;
    } catch (e) {
      console.error(`zhinu: ${(e as Error).message}`);
      return 1;
    }
  }
  if (!sub || !dir) {
    console.log(kbUsage);
    return sub ? 1 : 0;
  }
  if (sub === "init") {
    const name = flags.name ?? basename(resolve(dir));
    const written = initKb(dir, newKbFiles(name));
    console.log(written.length ? `Started knowledge base "${name}" in ${dir}: ${written.join(", ")}` : `${dir} already has every starter file; nothing written.`);
    return 0;
  }
  if (sub === "write") {
    const [path] = rest;
    if (!path || !flags.node) {
      console.log(kbUsage);
      return 1;
    }
    let node: unknown;
    try {
      node = JSON.parse(flags.node);
    } catch (e) {
      console.error(`--node isn't valid JSON: ${(e as Error).message}`);
      return 1;
    }
    if (!node || typeof node !== "object" || Array.isArray(node)) {
      console.error("--node must be a JSON object");
      return 1;
    }
    const w = writer(flags);
    if (typeof w === "string") {
      console.error(w);
      return 1;
    }
    const body = flags["body-file"] ? readFileSync(flags["body-file"], "utf8") : flags.body;
    const r = await writeNode(dir, { path, node: node as Record<string, unknown>, ...(body !== undefined ? { body } : {}) }, w, { open: openZhinuKb });
    if (flags.json) console.log(JSON.stringify(r, null, 2));
    else console.log(r.message);
    return r.written ? 0 : 1;
  }
  if (sub === "fix-links") {
    const r = await fixLinks(dir, { apply: !!flags.apply, open: openZhinuKb });
    console.log(r.message);
    return 0;
  }
  if (sub === "migrate") {
    const w = writer(flags);
    const by = typeof w === "string" ? "zhinu kb migrate" : w.id;
    const r = migrateToProjects(resolve(dir), { dryRun: !!flags["dry-run"], by });
    // The root layout runs after projects (it needs kbSchemaVersion 2); in a dry run of a v1 base it waits for that.
    const l = migrateRootLayout(resolve(dir), { dryRun: !!flags["dry-run"], by });
    // Cell files (D0467) after the root layout (kbSchemaVersion 3).
    const c = migrateCellFiles(resolve(dir), { dryRun: !!flags["dry-run"], by });
    // Then each cell's chats and whiteboards into chat/ (D0468; after the cell files, so a dry run of an older base waits).
    const ch = migrateChatLayout(resolve(dir), { dryRun: !!flags["dry-run"], by });
    // Then batch 27 night A's (Qixi Q0005, Q0006, Q0008; kbSchemaVersion 6), after the chat layout.
    const v6 = migrateKbV6(resolve(dir), { dryRun: !!flags["dry-run"], by });
    // Then batch 27 night B's (Qixi Q0011; kbSchemaVersion 7), after v6.
    installLayoutFootprintSource(); // F2 (e17): the layout step compares footprint copies with KiCad's library
    const v7 = migrateKbV7(resolve(dir), { dryRun: !!flags["dry-run"], by });
    // Then batch 31's (Qixi Q0016; kbSchemaVersion 8: views/spice → views/simulation, the one run shape), after v7.
    const v8 = migrateKbV8(resolve(dir), { dryRun: !!flags["dry-run"], by });
    // Then batch 32's (Qixi Q0020; kbSchemaVersion 9: model entries in views/models/), after v8.
    const v9 = migrateKbV9(resolve(dir), { dryRun: !!flags["dry-run"], by });
    // Then batch 32 g9's (Qixi Q0021; kbSchemaVersion 10: table.jsonl → the config view), after v9.
    const v10 = migrateKbV10(resolve(dir), { dryRun: !!flags["dry-run"], by });
    // Then batch 33 m1's (Qixi Q0023; kbSchemaVersion 11: the datasheet view), after v10.
    const v11 = migrateKbV11(resolve(dir), { dryRun: !!flags["dry-run"], by });
    // Then batch 33 m2's (Qixi Q0024; kbSchemaVersion 12: a cell's ink → chat/ink/, comments → knowledge nodes), after v11.
    const v12 = migrateKbV12(resolve(dir), { dryRun: !!flags["dry-run"], by });
    // Then batch 33 m3's (Qixi Q0026; kbSchemaVersion 13: sheet text → note knowledge nodes), after v12.
    const v13 = migrateKbV13(resolve(dir), { dryRun: !!flags["dry-run"], by });
    // Then batch 34 k2's (Qixi Q0027; kbSchemaVersion 14: library cells' ownership homes), after v13.
    const v14 = migrateKbV14(resolve(dir), { dryRun: !!flags["dry-run"], by });
    // Then batch 34 d2's (Niulang 0231; kbSchemaVersion 15: drawings in their own view, views/drawing/), after v14.
    const v15 = migrateKbV15(resolve(dir), { dryRun: !!flags["dry-run"], by });
    // Then batch 35 v1's (Niulang 0234; kbSchemaVersion 16: a library cell's stored STEP into the cell), after v15.
    const v16 = migrateKbV16(resolve(dir), { dryRun: !!flags["dry-run"], by });
    // Then batch 35 t8's (Qixi Q0031; kbSchemaVersion 17: whiteboards into their cells' views/whiteboard/), after v16.
    const v17 = migrateKbV17(resolve(dir), { dryRun: !!flags["dry-run"], by });
    // Then batch 37 X1's (Qixi Q0036; kbSchemaVersion 18: the datasheet as records; family.json, table.jsonl dissolved), after v17.
    const v18 = migrateKbV18(resolve(dir), { dryRun: !!flags["dry-run"], by });
    // Then batch 37 H1's (Qixi Q0037; kbSchemaVersion 19: one knowledge home per cell), after X1's v18.
    const v19 = migrateKbV19(resolve(dir), { dryRun: !!flags["dry-run"], by });
    // Then batch 38 b7's (Qixi Q0042; kbSchemaVersion 20: the knowledge folder by kind), after H1's v19.
    const v20 = migrateKbV20(resolve(dir), { dryRun: !!flags["dry-run"], by });
    // Then batch 38 b10's (Qixi Q0045; kbSchemaVersion 21: one libraries/testbenches/ folder), after b7's v20.
    const v21 = migrateKbV21(resolve(dir), { dryRun: !!flags["dry-run"], by });
    if (flags.json) console.log(JSON.stringify({ projects: r, rootLayout: l, cellFiles: c, chatLayout: ch, v6, v7, v8, v9, v10, v11, v12, v13, v14, v15, v16, v17, v18, v19, v20, v21 }, null, 2));
    else if (r.already) console.log(`${dir} is already in projects (kbSchemaVersion ${r.to}); nothing to do.`);
    else {
      console.log(`${flags["dry-run"] ? "Would move" : "Moved"} ${r.moved.length} item(s) into ${r.projects.length} project(s), kbSchemaVersion ${r.from} → ${r.to}:`);
      for (const p of r.projects) console.log(`  projects/${p.folder}/  "${p.title}": ${p.items.join(", ")}`);
      console.log(`${flags["dry-run"] ? "Would update" : "Updated"} ${r.rewritten.length} file(s) that named an old folder${r.rewritten.length ? `: ${r.rewritten.join(", ")}` : ""}.`);
      if (r.backup) console.log(`The untouched products/ is in ${r.backup}/; the record is ${r.record}.`);
    }
    if (!flags.json) {
      if (l.already) console.log(`${dir} has the root layout (kbSchemaVersion ${l.to}); nothing to do.`);
      else {
        console.log(`Root layout, kbSchemaVersion ${l.from} → ${l.to}: ${flags["dry-run"] ? "would move" : "moved"} ${l.moved.length}:`);
        for (const m of l.moved) console.log(`  ${m.from} → ${m.to}${m.renamed ? " (name taken)" : ""}`);
        if (l.rewritten.length) console.log(`${flags["dry-run"] ? "Would update" : "Updated"} ${l.rewritten.length} file(s) that named units/: ${l.rewritten.join(", ")}.`);
        if (l.made.length) console.log(`${flags["dry-run"] ? "Would make" : "Made"}: ${l.made.join(", ")}.`);
        if (l.resumed) console.log("An interrupted run's plan was finished first.");
        if (l.record) console.log(`The record is ${l.record}.`);
      }
      if (l.clashes.length) console.log(`Left where they are (the name is taken at the new place, or the file changed since the plan): ${l.clashes.join(", ")}.`);
      if (c.already) console.log(`${dir} has cell files (kbSchemaVersion ${c.to}); nothing to do.`);
      else {
        console.log(`Cell files, kbSchemaVersion ${c.from} → ${c.to}: ${flags["dry-run"] ? "would rename" : "renamed"} ${c.renamed.length} item.json → cell.json${c.renamed.length ? `: ${c.renamed.map((d) => d || ".").join(", ")}` : ""}.`);
        if (c.rewritten.length) console.log(`${flags["dry-run"] ? "Would update" : "Updated"}: ${c.rewritten.join(", ")}.`);
        if (c.record) console.log(`The record is ${c.record}.`);
      }
      if (c.clashes.length) console.log(`Left as they are (an item.json beside a different cell.json): ${c.clashes.join(", ")}.`);
      if (ch.already) console.log(`${dir} keeps every cell's chats and whiteboards in chat/ (kbSchemaVersion ${ch.to}); nothing to do.`);
      else {
        const n = (o: Record<string, number>) => Object.entries(o).map(([k, v]) => `${k} ${v}`).join(", ") || "none";
        console.log(`Chat layout, kbSchemaVersion ${ch.from} → ${ch.to}: ${flags["dry-run"] ? "would move" : "moved"} ${ch.moved.length} file(s) into chat/ (chats: ${n(ch.chats)}; whiteboards: ${n(ch.whiteboards)}):`);
        for (const m of ch.moved) console.log(`  ${m.from} → ${m.to}${m.renamed === "unreadable" ? " (unreadable: kept with the backups)" : m.renamed ? " (name taken)" : ""}`);
        if (ch.rewritten.length) console.log(`${flags["dry-run"] ? "Would write" : "Wrote"}: ${ch.rewritten.join(", ")}.`);
        if (ch.resumed) console.log("An interrupted run's plan was finished first.");
        if (ch.record) console.log(`The record is ${ch.record}.`);
      }
      if (v6.already) console.log(`${dir} has the v6 layout (kbSchemaVersion ${v6.to}); nothing to do.`);
      else {
        console.log(`v6 layout, kbSchemaVersion ${v6.from} → ${v6.to}: ${flags["dry-run"] ? "would move" : "moved"} ${v6.moved.length}, ${flags["dry-run"] ? "would write" : "wrote"} ${new Set(v6.rewritten).size} file(s):`);
        for (const st of v6.steps) console.log(`  ${st.id}: ${st.moves} moved, ${st.edits} written${st.resumed ? " (an interrupted run finished first)" : ""}`);
        for (const n of v6.notes) console.log(`  note: ${n}`);
        if (v6.left.length) console.log(`Left where they are: ${v6.left.join(", ")}.`);
        if (v6.record) console.log(`The record is ${v6.record}.`);
      }
      if (ch.left.length) console.log(`Left where they are: ${ch.left.join(", ")}.`);
      if (v7.already) console.log(`${dir} has the v7 files (kbSchemaVersion ${v7.to}); nothing to do.`);
      else {
        console.log(`v7 files, kbSchemaVersion ${v7.from} → ${v7.to}: ${flags["dry-run"] ? "would move" : "moved"} ${v7.moved.length}, ${flags["dry-run"] ? "would write" : "wrote"} ${new Set(v7.rewritten).size} file(s):`);
        for (const st of v7.steps) console.log(`  ${st.id}: ${st.moves} moved, ${st.edits} written${st.resumed ? " (an interrupted run finished first)" : ""}`);
        for (const n of v7.notes) console.log(`  note: ${n}`);
        if (v7.left.length) console.log(`Left where they are: ${v7.left.join(", ")}.`);
        if (v7.record) console.log(`The record is ${v7.record}.`);
      }
      if (v8.already) console.log(`${dir} has the simulation view (kbSchemaVersion ${v8.to}); nothing to do.`);
      else {
        console.log(`Simulation view, kbSchemaVersion ${v8.from} → ${v8.to}: ${flags["dry-run"] ? "would move" : "moved"} ${v8.moved.length}, ${flags["dry-run"] ? "would write" : "wrote"} ${new Set(v8.rewritten).size} file(s):`);
        for (const st of v8.steps) console.log(`  ${st.id}: ${st.moves} moved, ${st.edits} written${st.resumed ? " (an interrupted run finished first)" : ""}`);
        for (const n of v8.notes) console.log(`  note: ${n}`);
        if (v8.left.length) console.log(`Left where they are: ${v8.left.join(", ")}.`);
        if (v8.record) console.log(`The record is ${v8.record}.`);
      }
      if (v9.already) console.log(`${dir} has the model view (kbSchemaVersion ${v9.to}); nothing to do.`);
      else {
        console.log(`Model view, kbSchemaVersion ${v9.from} → ${v9.to}: ${flags["dry-run"] ? "would move" : "moved"} ${v9.moved.length} (to the backups), ${flags["dry-run"] ? "would write" : "wrote"} ${new Set(v9.rewritten).size} file(s):`);
        for (const st of v9.steps) console.log(`  ${st.id}: ${st.moves} moved, ${st.edits} written${st.resumed ? " (an interrupted run finished first)" : ""}`);
        for (const n of v9.notes) console.log(`  note: ${n}`);
        if (v9.left.length) console.log(`Left where they are: ${v9.left.join(", ")}.`);
        if (v9.record) console.log(`The record is ${v9.record}.`);
      }
      if (v10.already) console.log(`${dir} has the config view (kbSchemaVersion ${v10.to}); nothing to do.`);
      else {
        console.log(`Config view, kbSchemaVersion ${v10.from} → ${v10.to}: ${flags["dry-run"] ? "would move" : "moved"} ${v10.moved.length} (to the backups), ${flags["dry-run"] ? "would write" : "wrote"} ${new Set(v10.rewritten).size} file(s):`);
        for (const st of v10.steps) console.log(`  ${st.id}: ${st.moves} moved, ${st.edits} written${st.resumed ? " (an interrupted run finished first)" : ""}`);
        for (const n of v10.notes) console.log(`  note: ${n}`);
        if (v10.left.length) console.log(`Left where they are: ${v10.left.join(", ")}.`);
        if (v10.record) console.log(`The record is ${v10.record}.`);
      }
      if (v11.already) console.log(`${dir} has the datasheet view (kbSchemaVersion ${v11.to}); nothing to do.`);
      else {
        console.log(`Datasheet view, kbSchemaVersion ${v11.from} → ${v11.to}: ${flags["dry-run"] ? "would move" : "moved"} ${v11.moved.length}, ${flags["dry-run"] ? "would write" : "wrote"} ${new Set(v11.rewritten).size} file(s):`);
        for (const st of v11.steps) console.log(`  ${st.id}: ${st.moves} moved, ${st.edits} written${st.resumed ? " (an interrupted run finished first)" : ""}`);
        for (const n of v11.notes) console.log(`  note: ${n}`);
        if (v11.left.length) console.log(`Left where they are: ${v11.left.join(", ")}.`);
        if (v11.record) console.log(`The record is ${v11.record}.`);
      }
      if (v12.already) console.log(`${dir} keeps ink in chat/ink/ and comments as knowledge (kbSchemaVersion ${v12.to}); nothing to do.`);
      else {
        console.log(`Ink and comments, kbSchemaVersion ${v12.from} → ${v12.to}: ${flags["dry-run"] ? "would move" : "moved"} ${v12.moved.length}, ${flags["dry-run"] ? "would write" : "wrote"} ${new Set(v12.rewritten).size} file(s):`);
        for (const st of v12.steps) console.log(`  ${st.id}: ${st.moves} moved, ${st.edits} written${st.resumed ? " (an interrupted run finished first)" : ""}`);
        for (const n of v12.notes) console.log(`  note: ${n}`);
        if (v12.left.length) console.log(`Left where they are: ${v12.left.join(", ")}.`);
        if (v12.record) console.log(`The record is ${v12.record}.`);
      }
      if (v13.already) console.log(`${dir} keeps sheet text as notes in the knowledge (kbSchemaVersion ${v13.to}); nothing to do.`);
      else {
        console.log(`Sheet text as notes, kbSchemaVersion ${v13.from} → ${v13.to}: ${flags["dry-run"] ? "would write" : "wrote"} ${new Set(v13.rewritten).size} file(s):`);
        for (const st of v13.steps) console.log(`  ${st.id}: ${st.edits} written${st.resumed ? " (an interrupted run finished first)" : ""}`);
        for (const n of v13.notes) console.log(`  note: ${n}`);
        if (v13.left.length) console.log(`Left where they are: ${v13.left.join(", ")}.`);
        if (v13.record) console.log(`The record is ${v13.record}.`);
      }
      if (v14.already) console.log(`${dir} has the library cells' ownership homes (kbSchemaVersion ${v14.to}); nothing to do.`);
      else {
        console.log(`Ownership homes for library cells, kbSchemaVersion ${v14.from} → ${v14.to}: ${flags["dry-run"] ? "would write" : "wrote"} ${new Set(v14.rewritten).size} file(s):`);
        for (const n of v14.notes) console.log(`  note: ${n}`);
        if (v14.left.length) console.log(`Left where they are: ${v14.left.join(", ")}.`);
        if (v14.record) console.log(`The record is ${v14.record}.`);
      }
      if (v15.already) console.log(`${dir} keeps its drawings in their own view (kbSchemaVersion ${v15.to}); nothing to do.`);
      else {
        console.log(`Drawings into views/drawing/, kbSchemaVersion ${v15.from} → ${v15.to}: ${flags["dry-run"] ? "would move" : "moved"} ${v15.moved.length}, ${flags["dry-run"] ? "would write" : "wrote"} ${new Set(v15.rewritten).size} file(s):`);
        for (const n of v15.notes) console.log(`  note: ${n}`);
        if (v15.left.length) console.log(`Left where they are: ${v15.left.join(", ")}.`);
        if (v15.record) console.log(`The record is ${v15.record}.`);
      }
      if (v16.already) console.log(`${dir} keeps library cells' stored STEPs in their cells (kbSchemaVersion ${v16.to}); nothing to do.`);
      else {
        console.log(`Library cells' STEPs into views/3d/imported/, kbSchemaVersion ${v16.from} → ${v16.to}: ${flags["dry-run"] ? "would move" : "moved"} ${v16.moved.length}, ${flags["dry-run"] ? "would write" : "wrote"} ${new Set(v16.rewritten).size} file(s):`);
        for (const n of v16.notes) console.log(`  note: ${n}`);
        if (v16.left.length) console.log(`Left where they are: ${v16.left.join(", ")}.`);
        if (v16.record) console.log(`The record is ${v16.record}.`);
      }
      if (v17.already) console.log(`${dir} keeps whiteboards in their cells (kbSchemaVersion ${v17.to}); nothing to do.`);
      else {
        console.log(`Whiteboards into their cells' views/whiteboard/, kbSchemaVersion ${v17.from} → ${v17.to}: ${flags["dry-run"] ? "would move" : "moved"} ${v17.moved.length}, ${flags["dry-run"] ? "would write" : "wrote"} ${new Set(v17.rewritten).size} file(s):`);
        for (const b of v17.boards) console.log(`  ${b.file} ("${b.name}"${b.item ? `, ${b.item}` : ""}): ${b.to === "cell" ? `→ ${b.at}` : b.to === "trash" ? `→ the trash (${b.at})` : "left where it is"}; ${b.why}`);
        if (v17.left.length) console.log(`Left where they are: ${v17.left.join(", ")}.`);
        if (v17.record) console.log(`The record is ${v17.record}.`);
      }
      if (v18.already) console.log(`${dir} keeps datasheets as records (kbSchemaVersion ${v18.to}); nothing to do.`);
      else {
        console.log(`Datasheets as records, kbSchemaVersion ${v18.from} → ${v18.to}: ${v18.converted.length} view(s), ${flags["dry-run"] ? "would move" : "moved"} ${v18.moved.length}, ${flags["dry-run"] ? "would write" : "wrote"} ${new Set(v18.rewritten).size} file(s):`);
        for (const n of v18.notes) console.log(`  ${n}`);
        if (v18.left.length) console.log(`Left where they are: ${v18.left.join(", ")}.`);
        if (v18.record) console.log(`The record is ${v18.record}.`);
      }
      if (v19.already) console.log(`${dir} keeps each cell's knowledge in one home (kbSchemaVersion ${v19.to}); nothing to do.`);
      else {
        console.log(`One knowledge home per cell, kbSchemaVersion ${v19.from} → ${v19.to}: ${flags["dry-run"] ? "would move" : "moved"} ${v19.moved.length}, ${flags["dry-run"] ? "would write" : "wrote"} ${new Set(v19.rewritten).size} file(s):`);
        for (const n of v19.notes) console.log(`  ${n}`);
        if (v19.left.length) console.log(`Left where they are: ${v19.left.join(", ")}.`);
        if (v19.record) console.log(`The record is ${v19.record}.`);
      }
      if (v20.already) console.log(`${dir} keeps each knowledge folder by kind (kbSchemaVersion ${v20.to}); nothing to do.`);
      else {
        console.log(`The knowledge folder by kind, kbSchemaVersion ${v20.from} → ${v20.to}: ${flags["dry-run"] ? "would move" : "moved"} ${v20.moved.length}, ${flags["dry-run"] ? "would write" : "wrote"} ${new Set(v20.rewritten).size} file(s):`);
        for (const n of v20.notes) console.log(`  ${n}`);
        if (v20.left.length) console.log(`Left where they are: ${v20.left.join(", ")}.`);
        if (v20.record) console.log(`The record is ${v20.record}.`);
      }
    }
    return 0;
  }
  if (sub === "metrics") {
    console.log(writeMetrics(resolve(dir)));
    return 0;
  }
  const kb = await openZhinuKb(dir);
  const { index } = kb;
  const ref = rest.join(" ");
  switch (sub) {
    case "index": {
      const s = summarize(index);
      console.log(`${s.files} files (${kb.reread} read, the rest unchanged), ${s.nodes} nodes, ${index.edges.length} edges → ${kb.indexDir}`);
      return 0;
    }
    case "check": {
      // Cells by id (Qixi Q0007): every duplicate cell id, whatever gave it (README, cell.json, folder name, library cells).
      const cellIds = cellIdFindings(resolve(dir));
      // The .jsonl files (Qixi Q0011): not written the canonical way, or holding a merge's open conflicts.
      const jsonl = jsonlFindings(resolve(dir));
      // Testbenches (Qixi Q0045): errors for a cell in libraries/testbenches/ without testbench metadata, a testbench in
      // another library, a library bench testing what isn't a library part; the two READMEs (--fix-readmes writes them).
      if (flags["fix-readmes"]) for (const w of writeTestbenchesReadmes(resolve(dir))) console.log(`wrote ${w}`);
      const benches = testbenchFindings(resolve(dir));
      // Library entries an agent wrote without its model id (batch 33 c8).
      const models = [...modelNotReportedFindings(resolve(dir)), ...drawingsLeftBehindFindings(resolve(dir))]; // and drawings kb v15 left (batch 35 r1)
      // Whiteboards the v17 migration found no cell for (Qixi Q0031): still in chat/whiteboards/, the person's to place.
      const boards = leftoverWhiteboardFindings(resolve(dir));
      // Knowledge still under a view, a derived/ directly under a cell (Qixi Q0037, kbSchemaVersion 19).
      boards.push(...(viewKnowledgeFindings(resolve(dir)) as unknown as typeof boards));
      boards.push(...(knowledgeKindFindings(resolve(dir)) as unknown as typeof boards)); // Q0042: leftover knowledge.jsonl, wrong file, past ~1,000 records
      // Datasheet records (Qixi Q0036): unreadable lines, new quantity / condition words (allowed, flagged), missing data files.
      const sheets = datasheetRecordFindings(resolve(dir));
      if (flags.json) console.log(JSON.stringify({ summary: summarize(index), findings: [...sortFindings(index.findings), ...cellIds, ...jsonl, ...benches, ...models, ...boards, ...sheets] }, null, 2));
      else console.log([formatCheck(index, { all: !!flags.all }), ...cellIds.map((f) => `  error ${f.code}  ${f.path}: ${f.message}`), ...jsonl.map((f) => `  warning ${f.code}  ${f.path}: ${f.message}`), ...benches.map((f) => `  ${f.severity} ${f.code}  ${f.path}: ${f.message}`), ...models.map((f) => `  warning ${f.code}  ${f.path}: ${f.message}`), ...boards.map((f) => `  warning ${f.code}  ${f.path}: ${f.message}`), ...sheets.filter((f) => flags.all || f.severity === "warning").map((f) => `  ${f.severity} ${f.code}  ${f.path}: ${f.message}`)].join("\n"));
      return index.findings.some((f) => f.severity === "error") || cellIds.length || benches.some((f) => f.severity === "error") ? 1 : 0;
    }
    case "show":
    case "backlinks":
      if (!ref) break;
      console.log(formatShow(index, ref));
      return 0;
    case "about":
      if (!ref) break;
      console.log(formatAbout(index, ref));
      return 0;
    case "search":
      if (!ref) break;
      console.log(formatSearch(index, ref));
      return 0;
  }
  console.log(kbUsage);
  return 1;
}
