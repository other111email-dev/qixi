/**
 * Technology files from the command line (D0410–D0413), no Zhinü session needed. The person running it is the actor:
 * keeping or rejecting proposals and recording a fab's review of an order are people's (D0016).
 *
 *   zhinu tech list <kb>                                   shipped and workspace technologies, when last checked
 *   zhinu tech show <kb> <id>                              the file (rules, cites, sources, proposals)
 *   zhinu tech copy <kb> <from> [--id new-id] [--name N]   copy into the workspace (technologies/, D0449)
 *   zhinu tech seed <kb>                                   make technologies/ with copies of the shipped ones (once; moves common/technologies/)
 *   zhinu tech import-kicad <kb> <id> <file.kicad_dru|.kicad_pro>... --name N [--target url]   from KiCad rules (D0411)
 *   zhinu tech refresh <kb> <id> [--path page.txt]          refresh check against the source (D0412; fetched when online)
 *   zhinu tech decide <kb> <id> <proposal> keep|reject [--note …]
 *   zhinu tech review <kb> <id> <rule> <order> passed|queried|failed [--text 0.1mm] [--note …]   a fab's review of an order (D0413)
 *   zhinu tech update <kb> <id> [--apply] [--force]        a seeded copy against Zhinü's newer version: the difference; --apply takes it (D0466)
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseTechLength } from "@zhinu/board";
import type { Actor } from "@zhinu/core";
import { ensureTechnologies, SEED_RECORD, setPdkInstall, TECH_DIR, technologiesLine, technologyHandlers } from "@zhinu/server/technology-host";
import { KB_LOCAL_TECHNOLOGIES } from "@zhinu/kb";

export const techUsage = [
  "  zhinu tech list <kb>                                   technologies (fab processes, PDKs) and when their rules were last checked (D0410)",
  "  zhinu tech show <kb> <id>                              a technology file: rules, quoted sources, proposals",
  "  zhinu tech copy <kb> <from> [--id new-id] [--name N]   copy one into the workspace (technologies/) to edit or add to",
  "  zhinu tech seed <kb>                                   give a knowledge base technologies/ with Zhinü's shipped ones (once, D0449)",
  "  zhinu tech import-kicad <kb> <id> <file.kicad_dru|.kicad_pro>... --name N [--target url]   a technology from KiCad rules (D0411)",
  "  zhinu tech refresh <kb> <id> [--path page.txt]          check the rules against their source again (D0412)",
  "  zhinu tech decide <kb> <id> <proposal> keep|reject [--note …]   keep or reject a proposed rule change",
  "  zhinu tech review <kb> <id> <rule> <order> passed|queried|failed [--text 0.1mm] [--note …]   record a fab's review of an order (D0413)",
  "  zhinu tech update <kb> <id> [--apply] [--force]        what Zhinü's newer version of a seeded copy changes; --apply takes it whole, --force also over edits made here (D0466)",
  "  zhinu tech pdk <kb> <id> [<path>]                       a technology's pinned PDK: where it is on this machine (sets it with a path; _kb/local/technologies.json, Qixi Q0010)",
].join("\n");

type Flags = { id?: string; name?: string; path?: string; note?: string; text?: string; target?: string; json?: boolean; apply?: boolean; force?: boolean };

export async function runTech(args: string[], flags: Flags, actor: () => Actor): Promise<number> {
  const [sub, kb, a, b, c, d] = args;
  if (!sub || !kb) throw new Error(`usage:\n${techUsage}`);
  const ws = resolve(kb);
  const h = technologyHandlers({ workspace: () => ws, direct: () => true, changed: () => {} });
  const me = () => ({ actor: actor() });
  const out = (x: unknown, text: string) => console.log(flags.json ? JSON.stringify(x, null, 2) : text);
  switch (sub) {
    case "list": {
      const r = await h["layout.technology.list"]({}, me());
      out(r, [
        ...r.technologies.map((t) => `${t.id.padEnd(22)} ${t.kind.padEnd(11)} ${t.where.padEnd(9)} ${t.rules} rules${t.openProposals ? `, ${t.openProposals} open proposals` : ""}  ${t.checked.line}${t.shipped?.differs ? `  (Zhinü ships ${t.shipped.newer ? `v${t.shipped.newer}` : "a changed version"}: zhinu tech update ${kb} ${t.id})` : ""}${t.pin ? `  pinned ${t.pin.name} @ ${t.pin.version}: ${t.pdk?.installed ? `installed at ${t.pdk.path}` : `not installed here (get it: ${t.pdk?.where}; then zhinu tech pdk ${kb} ${t.id} <path>)`}` : ""}`),
        ...(r.others ?? []).map((o) => `${o.id.padEnd(22)} ${o.kind.padEnd(11)} ${o.where.padEnd(9)} not for the layout (read by the tool that knows ${o.kind}, Qixi Q0010)`),
      ].join("\n"));
      return 0;
    }
    case "show": {
      if (!a) throw new Error(`usage:\n${techUsage}`);
      const r = await h["layout.technology.get"]({ id: a }, me());
      out(r, `${r.where === "kb" ? r.path : "Zhinü's shipped file"}. ${r.checked.line}\n${r.text}`);
      return 0;
    }
    case "pdk": {
      // Q0010: where this machine has a technology's pinned PDK (`_kb/local/technologies.json`); without a path, say it.
      if (!a) throw new Error(`usage:\n${techUsage}`);
      if (b) {
        const r = setPdkInstall(ws, a, resolve(b));
        out(r, `${a}: ${r.pdk.installed ? `PDK at ${r.pdk.path}` : `recorded ${resolve(b)}, but nothing is there (get it: ${r.pdk.where})`} (this machine only: ${KB_LOCAL_TECHNOLOGIES}).`);
      } else {
        const t = (await h["layout.technology.list"]({}, me())).technologies.find((x) => x.id === a);
        if (!t) throw new Error(`No technology "${a}"`);
        out(t, t.pin ? `${a}: pinned to ${t.pin.name} @ ${t.pin.version}; ${t.pdk?.installed ? `installed at ${t.pdk.path}` : `not installed here: get it at ${t.pdk?.where}, then zhinu tech pdk ${kb} ${a} <path>`}.` : `${a} isn't pinned to a PDK.`);
      }
      return 0;
    }
    case "seed": {
      const r = ensureTechnologies(ws);
      out(r, technologiesLine(r) ?? (existsSync(join(ws, "_kb", "kb.json")) ? `Nothing to do: this knowledge base was seeded already (once, ${SEED_RECORD}); zhinu tech copy adds one to ${TECH_DIR}/.` : `${kb} isn't a knowledge base (no _kb/kb.json): nothing seeded. zhinu kb init makes one.`));
      return 0;
    }
    case "copy": {
      if (!a) throw new Error(`usage:\n${techUsage}`);
      const r = await h["layout.technology.save"]({ from: a, ...(flags.id ? { id: flags.id } : {}), ...(flags.name ? { name: flags.name } : {}) }, me());
      out(r, `Saved ${r.technology.id} as ${r.path}.`);
      return 0;
    }
    case "import-kicad": {
      const files = args.slice(3);
      if (!a || !files.length || !flags.name) throw new Error(`usage:\n${techUsage}`);
      const dru = files.find((f) => f.endsWith(".kicad_dru")), pro = files.find((f) => f.endsWith(".kicad_pro"));
      const r = await h["layout.technology.importKicad"]({ id: a, name: flags.name, ...(dru ? { dru: { path: resolve(dru) } } : {}), ...(pro ? { pro: { path: resolve(pro) } } : {}), ...(flags.target ? { url: flags.target } : {}) }, me());
      out(r, `Saved ${r.technology.id} as ${r.path}: ${r.technology.rules} rules.${r.notCarried.length ? `\nStay KiCad rules:\n  ${r.notCarried.join("\n  ")}` : ""}`);
      return 0;
    }
    case "refresh": {
      if (!a) throw new Error(`usage:\n${techUsage}`);
      const r = await h["layout.technology.refresh"]({ id: a, ...(flags.path ? { text: readFileSync(resolve(flags.path), "utf8") } : {}) }, me());
      const lines = r.findings.filter((f) => f.status !== "same").map((f) => `  ${f.rule}: ${f.status}${f.now !== undefined ? ` ${f.have! / 1e6} → ${f.now / 1e6} mm` : ""}${f.line ? ` ("${f.line}")` : ""}`);
      out(r, `${r.findings.length} rules checked on ${r.checked}, ${r.findings.filter((f) => f.status === "same").length} the same.${lines.length ? `\n${lines.join("\n")}` : ""}${r.proposals.length ? `\n${r.proposals.length} change${r.proposals.length === 1 ? "" : "s"} applied (you ran it): ${r.proposals.map((p) => p.rule).join(", ")}` : ""}\nSaved in ${r.path}.`);
      return 0;
    }
    case "decide": {
      if (!a || !b || (c !== "keep" && c !== "reject")) throw new Error(`usage:\n${techUsage}`);
      const r = await h["layout.technology.decide"]({ id: a, proposal: b, keep: c === "keep", ...(flags.note ? { note: flags.note } : {}) }, me());
      out(r, `Proposal ${r.proposal.id} (${r.proposal.rule}) ${r.proposal.status}; ${r.path}.`);
      return 0;
    }
    case "review": {
      if (!a || !b || !c || (d !== "passed" && d !== "queried" && d !== "failed")) throw new Error(`usage:\n${techUsage}`);
      const r = await h["layout.technology.review"]({ id: a, rule: b, order: c, result: d, ...(flags.text ? { at: parseTechLength(flags.text, "--text") } : {}), ...(flags.note ? { note: flags.note } : {}) }, me());
      out(r, `Recorded: ${a} ${r.rule} ${d} on order ${c} (${r.reviews} review${r.reviews === 1 ? "" : "s"} of this rule); ${r.path}.`);
      return 0;
    }
    case "update": {
      if (!a) throw new Error(`usage:\n${techUsage}`);
      const r = await h["layout.technology.update"]({ id: a, ...(flags.apply ? { take: true } : {}), ...(flags.force ? { replaceEdits: true } : {}) }, me());
      out(r, flags.apply || !r.changes.length ? r.text : `${r.text.split(" Taking it would change:")[0]}\n${r.changes.map((x) => `  ${x.change.padEnd(8)} ${x.text}`).join("\n")}\nzhinu tech update ${kb} ${a} --apply${r.edited ? " --force" : ""} takes it.`);
      return 0;
    }
    default:
      throw new Error(`usage:\n${techUsage}`);
  }
}
