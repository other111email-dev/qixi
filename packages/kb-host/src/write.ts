/**
 * Writes and link repair on disk (D0108 §6), and the measurements that let
 * Ben decide warn vs block from data (PLAN §10): every write appends one line
 * to `_kb/metrics/writes.jsonl` with what the checks found, whether it was
 * written, how long it took, and whether it was a retry after a problem.
 *
 * Only a Zhinü knowledge base (with _kb/kb.json) is ever written to.
 */
import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { adviceFor, buildIndex, diffKnowledge, hashText, fixLinksInText, isKnowledgePath, knowledgeWritePath, newFindings, planWrite, prepareNode, readKnowledgeFile, type Finding, type KnowledgeNode, type WriteRequest, type Writer } from "@zhinu/kb";
import { appendKnowledgeHistory, splitLegacyKnowledge } from "./knowledge-dir.ts";
import { adoptOpen, openKb, type OpenedKb, readConfig, readOwnership } from "./index.ts";
import { mayWriteRules } from "./rule-files.ts";
import { resolveUnitPath } from "./units-home.ts";
import { FileChanged, foldersStay, inTurn, sameAsSeen, see, type Seen, untilFresh, writesOf } from "./write-turn.ts";

export interface WriteResult {
  written: boolean;
  path?: string;
  id?: string;
  created?: boolean;
  mode: "warn" | "block";
  /** New problems this write brings (outside its home, stale quotes, contradictions, broken links, …). */
  problems: Finding[];
  /** One message for a person or an agent: what happened and how to fix each problem. */
  message: string;
}

/** Write metrics (D0111): this machine's, in `_kb/local/` (Qixi Q0005; `_kb/metrics/` before, still read). */
const METRICS = "_kb/local/metrics/writes.jsonl";
const LEGACY_METRICS = "_kb/metrics/writes.jsonl";
/** A write by the same writer to the same node within this time after a write with problems counts as a retry. */
const RETRY_WINDOW_MS = 15 * 60 * 1000;

export interface MetricLine {
  at: string;
  by: string;
  model?: string;
  id?: string;
  path?: string;
  mode: "warn" | "block";
  outcome: "written" | "refused-by-check" | "refused";
  codes: string[];
  ms: number;
  retry: boolean;
}

function readMetrics(root: string): MetricLine[] {
  const p = existsSync(join(root, METRICS)) ? join(root, METRICS) : join(root, LEGACY_METRICS);
  if (!existsSync(p)) return [];
  return readFileSync(p, "utf8").split("\n").filter(Boolean).flatMap((l) => {
    try {
      return [JSON.parse(l) as MetricLine];
    } catch {
      return [];
    }
  });
}

/**
 * The metric lines a retry check needs (batch 41 n3): those of the last RETRY_WINDOW_MS (a retry is a write within it
 * after one with problems; the latest line of a node, if it is inside the window, is among these, and one outside
 * never makes a retry). The log only grows (Ben's: 1.35 MB, ~30 lines more per feature edit), and every write parsed
 * all of it; now only its end is read, a larger piece at a time until a line older than the window (with a minute's
 * slack for another process's lines appended a little out of order) or the start of the file.
 */
function recentMetrics(root: string, now: Date): MetricLine[] {
  const p = existsSync(join(root, METRICS)) ? join(root, METRICS) : join(root, LEGACY_METRICS);
  let fd: number;
  try {
    fd = openSync(p, "r");
  } catch {
    return [];
  }
  try {
    const size = fstatSync(fd).size;
    const since = now.getTime() - RETRY_WINDOW_MS - 60_000;
    for (let want = 64 * 1024; ; want *= 4) {
      const n = Math.min(size, want);
      const buf = Buffer.alloc(n);
      readSync(fd, buf, 0, n, size - n);
      let text = buf.toString("utf8");
      if (n < size) text = text.slice(text.indexOf("\n") + 1); // a cut first line
      const lines = text.split("\n").filter(Boolean).flatMap((l) => {
        try {
          return [JSON.parse(l) as MetricLine];
        } catch {
          return [];
        }
      });
      if (n === size || (lines.length && Date.parse(lines[0]!.at) < since)) return lines.filter((m) => !(Date.parse(m.at) < since));
    }
  } finally {
    closeSync(fd);
  }
}

/** A unit's path by its serial; a knowledge file's path → the file of the record's kind (Qixi Q0042). */
const writePath = (root: string, req: WriteRequest) => {
  const p = knowledgeWritePath(resolveUnitPath(root, req.path), req.node.kind);
  // A folder not split yet (kbSchemaVersion 19) is split first, so the record isn't in two files (Q0042).
  if (isKnowledgePath(p)) splitLegacyKnowledge(dirname(join(root, p)));
  return p;
};

/**
 * A knowledge file written through the engine logs each changed record in its folder's history (Qixi Q0042): the
 * record before (`was`, the file's text before) against after. Best effort: a history that can't be written never
 * undoes the write (said on stderr).
 */
function logKnowledge(root: string, path: string, was: string | undefined, now: string, writer: Writer): void {
  if (!isKnowledgePath(path)) return;
  try {
    const read = (t: string | undefined): KnowledgeNode[] => (t === undefined ? [] : readKnowledgeFile(t, { fill: false, conflicts: true }).nodes);
    const changes = diffKnowledge(read(was), read(now), { by: writer.model ?? writer.id });
    if (changes.length) appendKnowledgeHistory(dirname(join(root, path)), changes);
  } catch (e) {
    console.error(`knowledge history of ${path} not written: ${(e as Error).message}`);
  }
}

/** Append one line to the write metrics (also used for agents' knowledge writes inside a Zhinü session). */
export function recordWrite(root: string, line: MetricLine) {
  mkdirSync(join(root, "_kb", "local", "metrics"), { recursive: true });
  appendFileSync(join(root, METRICS), JSON.stringify(line) + "\n");
}

function writeAtomic(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, text);
  renameSync(`${path}.tmp`, path);
}

export type OpenFn = typeof openKb;

type WriteOpts = { now?: () => Date; open?: OpenFn };

/** Writes to one knowledge base go one after another (write-turn.ts). */
export async function writeNode(rootArg: string, req: WriteRequest, writer: Writer, opts: WriteOpts = {}): Promise<WriteResult> {
  mayWriteRules(req.path);
  const stay = foldersStay(rootArg, [req.path]);
  return inTurn(writesOf(rootArg), () => untilFresh(() => writeOne(rootArg, req, writer, opts, stay)));
}

/** `writeNode` within its turn. */
async function writeOne(rootArg: string, reqIn: WriteRequest, writer: Writer, opts: WriteOpts, stay: () => void): Promise<WriteResult> {
  stay();
  // A unit's files by its serial (`production/units/<serial>/…`) go to its cell's folder (Qixi Q0008).
  const req = { ...reqIn, path: writePath(rootArg, reqIn) };
  const open = opts.open ?? openKb;
  const t0 = performance.now();
  const now = (opts.now ?? (() => new Date()))();
  const before = await open(rootArg);
  stay(); // moved during that open
  const mode = before.index.ownership?.mode ?? "warn";
  const by = writer.id;
  const id = typeof req.node.id === "string" ? req.node.id : undefined;
  const metric = (outcome: MetricLine["outcome"], codes: string[], path?: string): MetricLine => {
    const prior = recentMetrics(before.root, now).reverse().find((m) => m.by === by && m.id === id);
    const retry = !!prior && prior.codes.length > 0 && now.getTime() - Date.parse(prior.at) < RETRY_WINDOW_MS;
    return { at: now.toISOString(), by, ...(writer.model ? { model: writer.model } : {}), ...(id ? { id } : {}), ...(path ? { path } : {}), mode, outcome, codes, ms: Math.round(performance.now() - t0), retry };
  };
  if (!before.kb) {
    return { written: false, mode, problems: [], message: `${rootArg} isn't a Zhinü knowledge base (no _kb/kb.json), so nothing is written to it. Start one with \`zhinu kb init\`.` };
  }

  const node = prepareNode(before.index, req, writer, now.toISOString());
  const seen: Seen = new Map();
  const current = see(before.root, seen, req.path);
  const plan = planWrite(before.index, req, node, current);
  if (!plan.ok) {
    recordWrite(before.root, metric("refused", ["invalid-write"]));
    return { written: false, mode, problems: [], message: `Not written: ${plan.reason}.` };
  }
  see(before.root, seen, plan.path);

  if (mode === "warn") {
    // One open with the new text, then written and kept as the open (batch 41 n3): no second index of everything after.
    const out: WriteResult[] = [];
    await writeChecked(before, new Map([[plan.path, plan.text]]), [{ i: 0, path: plan.path, id: plan.id, created: plan.created }], out, writer, { now, t0, count: 1, seen, ...(opts.open ? { open: opts.open } : {}) });
    return out[0]!;
  }
  const after = await open(before.root, { override: { path: plan.path, text: plan.text } });
  const problems = newFindings(before.index.findings, after.index.findings, plan.id, plan.path);
  const codes = problems.map((p) => p.code);
  const advice = problems.map((p) => `- ${p.severity}: ${adviceFor(p)}`).join("\n");

  if (mode === "block" && problems.length) {
    recordWrite(before.root, metric("refused-by-check", codes, plan.path));
    return { written: false, path: plan.path, id: plan.id, mode, problems, message: `Not written (this knowledge base is in block mode). Fix these and write again:\n${advice}` };
  }
  sameAsSeen(before.root, seen);
  writeAtomic(join(before.root, plan.path), plan.text);
  logKnowledge(before.root, plan.path, current, plan.text, writer);
  await open(before.root); // refresh the saved index
  recordWrite(before.root, metric("written", codes, plan.path));
  const head = `${plan.created ? "Created" : "Updated"} ${plan.id} in ${plan.path}.`;
  return { written: true, path: plan.path, id: plan.id, created: plan.created, mode, problems, message: problems.length ? `${head} Written, but it brings ${problems.length} problem(s) (warn mode); please fix:\n${advice}` : head };
}

/**
 * A write of a file that is one node of its own and points at nothing (ink, Qixi Q0107): checked by itself, without
 * opening the knowledge base. A pen stroke's save opened, indexed and saved the index of everything (3 s and more on
 * Ben's), and every other call waited for it.
 *
 * What holds as in `writeNode`: who, when and unverified are stamped, the file's own checks and its home in the
 * ownership table are run (on an index of this one file), the write is in the metrics, and nothing is written over
 * unseen: `from` is the file's text the node was made from (undefined: no file), and if it is another by now this throws
 * `FileChanged` (`untilFresh` makes the node again). What is left to the next open, which reads the file since its stamp
 * is new: the saved index, and whether another file carries the same id (the caller looks for that, `kb check` says it).
 *
 * It takes no turn with the other writes: they change other files, and a full write to this one looks again before it
 * writes, too. In block mode, or when the node links, quotes, claims or is about anything, it is `writeNode`.
 */
export async function writeNodeAlone(root: string, req: WriteRequest, writer: Writer, from: string | undefined, opts: WriteOpts = {}): Promise<WriteResult> {
  mayWriteRules(req.path);
  const t0 = performance.now();
  const now = (opts.now ?? (() => new Date()))();
  const seen: Seen = new Map();
  if (see(root, seen, req.path) !== from) throw new FileChanged(req.path);
  const kb = readConfig(root);
  const { ownership } = readOwnership(root);
  if (!kb || ownership?.mode === "block") return writeNode(root, req, writer, opts);
  const indexOf = (text: string | undefined) => buildIndex(text === undefined ? [] : [{ path: req.path, size: text.length, stamp: hashText(text) }], async () => text!, { kb, ...(ownership ? { ownership } : {}) });
  const before = await indexOf(from);
  const node = prepareNode(before, req, writer, now.toISOString());
  const plan = planWrite(before, req, node, from);
  const metric = (outcome: MetricLine["outcome"], codes: string[]) => {
    const id = typeof req.node.id === "string" ? req.node.id : undefined;
    const prior = recentMetrics(root, now).reverse().find((m) => m.by === writer.id && m.id === id);
    const retry = !!prior && prior.codes.length > 0 && now.getTime() - Date.parse(prior.at) < RETRY_WINDOW_MS;
    recordWrite(root, { at: now.toISOString(), by: writer.id, ...(writer.model ? { model: writer.model } : {}), ...(id ? { id } : {}), ...(plan.ok ? { path: plan.path } : {}), mode: "warn", outcome, codes, ms: Math.round(performance.now() - t0), retry });
  };
  if (!plan.ok) {
    metric("refused", ["invalid-write"]);
    return { written: false, mode: "warn", problems: [], message: `Not written: ${plan.reason}.` };
  }
  const after = await indexOf(plan.text);
  if (Object.values(after.nodes).some((n) => n.about.length || n.is.length || n.links.length || n.quotes?.length || n.supersedes?.length || n.claims)) return writeNode(root, req, writer, opts);
  const problems = newFindings(before.findings, after.findings, plan.id, plan.path);
  sameAsSeen(root, seen); // from here to the rename nothing waits
  writeAtomic(join(root, plan.path), plan.text);
  metric("written", problems.map((p) => p.code));
  const head = `${plan.created ? "Created" : "Updated"} ${plan.id} in ${plan.path}.`;
  return { written: true, path: plan.path, id: plan.id, created: plan.created, mode: "warn", problems, message: problems.length ? `${head} Written, but it brings ${problems.length} problem(s) (warn mode); please fix:\n${problems.map((p) => `- ${p.severity}: ${adviceFor(p)}`).join("\n")}` : head };
}

/**
 * Several writes by one writer as one (Niulang D0113): the same checks, provenance and metrics as `writeNode`
 * for each node, but the knowledge base is opened once before, once per changed file to check it, and once
 * after, instead of three times per node (a rebuild writes dozens of refs into one refs.json). Nodes are
 * written in order; one written later to the same file sees the earlier ones. In block mode each node is
 * written on its own (`writeNode`), so a refused one never takes the others with it.
 */
export async function writeNodes(rootArg: string, reqs: readonly WriteRequest[], writer: Writer, opts: WriteOpts = {}): Promise<WriteResult[]> {
  if (!reqs.length) return [];
  if (reqs.length === 1) return [await writeNode(rootArg, reqs[0]!, writer, opts)];
  for (const r of reqs) mayWriteRules(r.path);
  const stay = foldersStay(rootArg, reqs.map((r) => r.path));
  return inTurn(writesOf(rootArg), async () => {
    const all = await untilFresh(() => writeSeveral(rootArg, reqs, writer, opts, stay));
    if (all) return all;
    const out: WriteResult[] = [];
    for (const r of reqs) out.push(await untilFresh(() => writeOne(rootArg, r, writer, opts, stay)));
    return out;
  });
}

/** `writeNodes` within its turn; undefined in block mode (or no knowledge base): each is written on its own then. */
async function writeSeveral(rootArg: string, reqsIn: readonly WriteRequest[], writer: Writer, opts: WriteOpts, stay: () => void): Promise<WriteResult[] | undefined> {
  stay();
  const reqs = reqsIn.map((r) => ({ ...r, path: writePath(rootArg, r) }));
  const open = opts.open ?? openKb;
  const t0 = performance.now();
  const now = (opts.now ?? (() => new Date()))();
  const before = await open(rootArg);
  stay(); // moved during that open
  const mode = before.index.ownership?.mode ?? "warn";
  if (mode === "block" || !before.kb) return undefined;
  const by = writer.id;
  const metrics = recentMetrics(before.root, now).reverse();
  const metric = (id: string | undefined, outcome: MetricLine["outcome"], codes: string[], path?: string): MetricLine => {
    const prior = metrics.find((m) => m.by === by && m.id === id);
    const retry = !!prior && prior.codes.length > 0 && now.getTime() - Date.parse(prior.at) < RETRY_WINDOW_MS;
    return { at: now.toISOString(), by, ...(writer.model ? { model: writer.model } : {}), ...(id ? { id } : {}), ...(path ? { path } : {}), mode, outcome, codes, ms: Math.round((performance.now() - t0) / reqs.length), retry };
  };
  const texts = new Map<string, string | undefined>();
  const seen: Seen = new Map();
  const refused: MetricLine[] = []; // recorded once written: a batch planned again isn't counted twice
  const planned: { i: number; path: string; id: string; created: boolean }[] = [];
  const out: WriteResult[] = new Array(reqs.length);
  reqs.forEach((req, i) => {
    const node = prepareNode(before.index, req, writer, now.toISOString());
    let plan = planWrite(before.index, req, node, see(before.root, seen, req.path));
    if (plan.ok && texts.has(plan.path)) plan = planWrite(before.index, req, node, texts.get(plan.path)); // after the batch's earlier nodes in that file
    if (!plan.ok) {
      refused.push(metric(typeof req.node.id === "string" ? req.node.id : undefined, "refused", ["invalid-write"]));
      out[i] = { written: false, mode, problems: [], message: `Not written: ${plan.reason}.` };
      return;
    }
    see(before.root, seen, plan.path);
    const created = !texts.has(plan.path) && plan.created;
    texts.set(plan.path, plan.text);
    planned.push({ i, path: plan.path, id: plan.id, created });
  });
  await writeChecked(before, texts as Map<string, string>, planned, out, writer, { now, t0, count: reqs.length, seen, ...(opts.open ? { open: opts.open } : {}), metrics });
  for (const m of refused) recordWrite(before.root, m);
  return out;
}

/** A node planned into a file of a batch (`writeChecked`): its place in the answers, file, id, whether it is new. */
export interface PlannedWrite { i: number; path: string; id: string; created: boolean }

/**
 * Check a planned batch of file texts and write them (batch 41 n3; warn mode only: nothing is refused for a problem).
 * One open with every file overridden says what the batch brings (before: one open per file, so a node in one file
 * linking to one made in another file of the same batch was reported as a broken link), the files are written, and
 * that open becomes the kept one (`adoptOpen`) instead of indexing everything again; if the tree changed meanwhile,
 * it is opened again as before. `extra`: files written with the batch that hold no planned node (a view's build
 * results). `beforeWrite`: called for each file about to change. `seen`: the files as the texts were planned from; if one
 * changed since, nothing is written (`FileChanged`: `untilFresh` plans again). Each planned node's answer is put in `out`, and each
 * is recorded in the write metrics.
 */
export async function writeChecked(before: OpenedKb, texts: ReadonlyMap<string, string>, planned: readonly PlannedWrite[], out: WriteResult[], writer: Writer, o: { now: Date; t0: number; count: number; seen?: Seen; open?: OpenFn; extra?: ReadonlyMap<string, string>; beforeWrite?: (path: string) => void; metrics?: MetricLine[] }): Promise<void> {
  const open = o.open ?? openKb;
  const mode = before.index.ownership?.mode ?? "warn";
  const all = new Map([...texts, ...(o.extra ?? [])]);
  for (const path of all.keys()) mayWriteRules(path); // before the first is written
  const after = all.size ? await open(before.root, { overrides: [...all].map(([path, text]) => ({ path, text })) }) : before;
  for (const x of planned) {
    const problems = newFindings(before.index.findings, after.index.findings, x.id, x.path);
    const advice = problems.map((p) => `- ${p.severity}: ${adviceFor(p)}`).join("\n");
    const head = `${x.created ? "Created" : "Updated"} ${x.id} in ${x.path}.`;
    out[x.i] = { written: true, path: x.path, id: x.id, created: x.created, mode, problems, message: problems.length ? `${head} Written, but it brings ${problems.length} problem(s) (warn mode); please fix:\n${advice}` : head };
  }
  if (o.seen) sameAsSeen(before.root, o.seen); // from here to the last file nothing waits
  for (const [path, text] of all) {
    const abs = join(before.root, path);
    const was = existsSync(abs) ? readFileSync(abs, "utf8") : undefined;
    if (was !== text) {
      o.beforeWrite?.(path);
      writeAtomic(abs, text);
    }
    if (texts.has(path)) logKnowledge(before.root, path, was, text, writer);
  }
  if (after === before || !adoptOpen(after)) await open(before.root); // refresh the saved index
  const by = writer.id;
  const metrics = o.metrics ?? recentMetrics(before.root, o.now).reverse();
  for (const x of planned) {
    const prior = metrics.find((m) => m.by === by && m.id === x.id);
    const retry = !!prior && prior.codes.length > 0 && o.now.getTime() - Date.parse(prior.at) < RETRY_WINDOW_MS;
    recordWrite(before.root, { at: o.now.toISOString(), by, ...(writer.model ? { model: writer.model } : {}), id: x.id, path: x.path, mode, outcome: "written", codes: out[x.i]!.problems.map((p) => p.code), ms: Math.round((performance.now() - o.t0) / Math.max(1, o.count)), retry });
  }
}

/** Rewrite link paths that went out of date (the ids still resolve). Without `apply`, only says what would change. */
export async function fixLinks(rootArg: string, opts: { apply?: boolean; open?: OpenFn } = {}): Promise<{ changes: { path: string; fixed: number }[]; message: string }> {
  const open = opts.open ?? openKb;
  const kb = await open(rootArg);
  const byFile = new Map<string, { id: string; raw: string; fix: string }[]>();
  for (const e of kb.index.edges) {
    if (e.status !== "stale-hint" || !e.raw || !e.fix || !e.to) continue;
    const from = kb.index.nodes[e.from];
    if (!from) continue;
    const file = from.sidecar ?? from.path;
    byFile.set(file, [...(byFile.get(file) ?? []), { id: e.to, raw: e.raw, fix: e.fix }]);
  }
  const changes: { path: string; fixed: number }[] = [];
  for (const [file, fixes] of byFile) {
    const abs = join(kb.root, file);
    const r = fixLinksInText(file, readFileSync(abs, "utf8"), fixes);
    if (!r.fixed) continue;
    changes.push({ path: file, fixed: r.fixed });
    if (opts.apply) {
      if (!kb.kb) return { changes: [], message: `${rootArg} isn't a Zhinü knowledge base (no _kb/kb.json); nothing is changed in it. Run without --apply to see the fixes.` };
      writeAtomic(abs, r.text);
    }
  }
  if (opts.apply && changes.length) await open(kb.root);
  const total = changes.reduce((n, c) => n + c.fixed, 0);
  const list = changes.map((c) => `  ${c.path}: ${c.fixed}`).join("\n");
  const message = !changes.length ? "No link paths to fix." : opts.apply ? `Fixed ${total} link path(s):\n${list}` : `Would fix ${total} link path(s) (run with --apply):\n${list}`;
  return { changes, message };
}

/** What the write checks cost so far: the numbers for the warn-vs-block decision (PLAN §10). */
export function writeMetrics(rootArg: string): string {
  const lines = readMetrics(rootArg);
  if (!lines.length) return "No writes through the engine yet.";
  const count = (f: (m: MetricLine) => boolean) => lines.filter(f).length;
  const codes = new Map<string, number>();
  for (const m of lines) for (const c of m.codes) codes.set(c, (codes.get(c) ?? 0) + 1);
  const ms = lines.map((m) => m.ms).sort((a, b) => a - b);
  const withProblems = count((m) => m.codes.length > 0 && m.outcome !== "refused");
  const writers = new Set(lines.map((m) => m.model ?? m.by));
  return [
    `${lines.length} writes (${lines[0]!.at.slice(0, 10)} to ${lines.at(-1)!.at.slice(0, 10)}) by ${writers.size} writer(s): ${[...writers].join(", ")}`,
    `written ${count((m) => m.outcome === "written")}, refused by a check ${count((m) => m.outcome === "refused-by-check")}, refused as invalid ${count((m) => m.outcome === "refused")}`,
    `writes with problems ${withProblems} (${Math.round((100 * withProblems) / lines.length)} %), retries after a problem ${count((m) => m.retry)}`,
    `check time: median ${ms[Math.floor(ms.length / 2)]} ms, slowest ${ms.at(-1)} ms`,
    `problems by kind: ${[...codes].sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c} ${n}`).join(", ") || "none"}`,
  ].join("\n");
}
