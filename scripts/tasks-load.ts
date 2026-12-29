/**
 * How the shared task list (Qixi Q0125) stands many agents: stand-ins without a model, each a person's program with its
 * own key on its own connection, against a throwaway server on this computer. What it says is about this computer, now.
 *
 *   node scripts/tasks-load.ts [--agents 10]        10, 100, 1000
 *
 * It measures how long a taking takes when all ask at the same moment, the server's memory for each connected agent,
 * whether a task was given twice, and, when the server is ended in the middle of it, whether one that it had said yes to is lost.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { cpus, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { connectSession, type SessionClient } from "../packages/core/src/index.ts";

const of = (name: string) => { const i = process.argv.indexOf(name); return i < 0 ? undefined : process.argv[i + 1]; };
const N = Number(of("--agents") ?? 10), dir = of("--serve");

if (dir) {
  // The server's own process, so that its memory is its own.
  const { serve, Gate, AccessStore } = await import(pathToFileURL(join(import.meta.dirname, "../packages/server/src/index.ts")).href);
  const store = new AccessStore(), people = Array.from({ length: N + 1 }, (_, i) => {
    const name = `P${i}`;
    const token = store.redeem(store.invite({ person: name, level: i ? "editor" : "owner", by: "load" }).code, "").token;
    return { token, key: i ? store.addProgram(name, "Stand-in").key : "" };
  });
  const http = await serve(0, { fixtures: join(import.meta.dirname, "../fixtures/kicad") }, { gate: new Gate({ signIn: true, store }), workspace: process.env.ZHINU_KB });
  process.on("message", (m) => m === "memory" && (global.gc?.(), process.send!({ rss: process.memoryUsage().rss })));
  process.send!({ port: (http.address() as AddressInfo).port, people });
} else {
  if (!Number.isInteger(N) || N < 1 || N > 5000) throw new Error("--agents: a number from 1 to 5000");
  const tmp = mkdtempSync(join(tmpdir(), "qixi-tasks-load-")), open: SessionClient[] = [];
  let server: ChildProcess | undefined;
  try {
    const started = await new Promise<{ port: number; people: { token: string; key: string }[] }>((ok, no) => {
      server = spawn(process.execPath, ["--expose-gc", import.meta.filename, "--serve", tmp, "--agents", String(N)], { env: { ...process.env, ZHINU_KB: join(tmp, "kb"), ZHINU_CONFIG_DIR: join(tmp, "config"), ZHINU_FEATURES: "rooms" }, stdio: ["ignore", "ignore", "pipe", "ipc"] });
      let said = "";
      server.stderr!.on("data", (d) => (said = (said + d).slice(-4000)));
      server.once("message", (m) => ok(m as never));
      server.once("exit", (c) => no(new Error(`the server ended (${c}): ${said}`)));
    });
    const { port, people } = started, base = `127.0.0.1:${port}`;
    const connect = async (headers: Record<string, string>, id: string, kind: "human" | "agent") => {
      const Socket = class extends WebSocket { constructor(url: string) { super(url, { headers } as never); } };
      const c = await connectSession(`ws://${base}/rpc`, (kind === "human" ? { kind, id } : { kind, id, model: "stand-in", provider: "none" }) as never, Socket as never, 60_000);
      open.push(c);
      return c;
    };
    const memory = () => new Promise<number>((ok) => { server!.once("message", (m) => ok((m as { rss: number }).rss)); server!.send("memory"); });
    const person = (i: number) => connect({ cookie: `qixi_device_${port}=${people[i]!.token}`, origin: `http://${base}` }, `P${i}`, "human");
    const some = async <T>(n: number, at: number, run: (i: number) => Promise<T>) => { const out: T[] = []; for (let i = 0; i < n; i += at) out.push(...(await Promise.all(Array.from({ length: Math.min(at, n - i) }, (_, k) => run(i + k))))); return out; };

    // Tasks from many people, as one person may add only so many in a minute; and each lets their agent choose.
    const tasks = Math.min(2000, N * 2);
    let added = 0;
    await some(N, 20, async (i) => {
      const p = await person(i + 1);
      await p.call("tasks.mine", { choose: "self", kinds: ["look"], perDay: 10 });
      for (let k = 0; k < 2 && added < tasks; k++) { added++; await p.call("tasks.add", { title: `Task ${i}-${k}`, kind: "look" }); }
      open.splice(open.indexOf(p), 1);
      p.close();
    });
    await new Promise((r) => setTimeout(r, 1500));
    const before = await memory(), agents = await some(N, 20, (i) => connect({ authorization: `Bearer ${people[i + 1]!.key}` }, `a${i}`, "agent"));
    await new Promise((r) => setTimeout(r, 1500));
    const after = await memory();

    const round = () => Promise.all(agents.map(async (a) => { const t = performance.now(); try { const r = await a.call("tasks.next", {}); return { ms: performance.now() - t, task: r.task, why: r.why }; } catch (e) { return { ms: performance.now() - t, task: undefined, why: (e as Error).message }; } }));
    const first = await round(), had = first.flatMap((r) => (r.task ? [r.task] : [])), ms = first.map((r) => r.ms).sort((x, y) => x - y), pick = (q: number) => Math.round(ms[Math.min(ms.length - 1, Math.floor(ms.length * q))]!);
    await Promise.all(agents.map((a, i) => (first[i]!.task ? a.call("tasks.say", { task: first[i]!.task!.id, lease: first[i]!.task!.lease, what: "done", text: "x" }) : undefined)));
    // Again, and the server is ended at once in the middle: what it had said yes to has to be in the file.
    const again = round();
    await new Promise((r) => setTimeout(r, Math.max(5, pick(0.5) / 2)));
    const gone = new Promise((ok) => server!.once("exit", ok));
    server!.kill("SIGKILL"); // the child this script started, by its handle
    await gone;
    const second = (await Promise.race([again, new Promise<Awaited<typeof again>>((ok) => setTimeout(() => ok([]), 65_000))])).flatMap((r) => (r.task ? [r.task] : []));
    const kept = readFileSync(join(tmp, "kb/chat/tasks/log.jsonl"), "utf8").split("\n").flatMap((l) => { try { return JSON.parse(l) as { did: string; task: string; lease?: number }[]; } catch { return []; } }).filter((e) => e.did === "taken").map((e) => e.task);
    console.log(JSON.stringify({
      agents: N, tasks: added, processors: cpus().length, node: process.version,
      "taking at the same moment, ms": { median: pick(0.5), "95 of 100": pick(0.95), slowest: Math.round(ms.at(-1)!) },
      "got one": had.length, "given twice": had.length - new Set(had.map((t) => t.id)).size, "why not": [...new Set(first.flatMap((r) => (r.task ? [] : [r.why])))].slice(0, 3),
      "server's memory, MB": { before: Math.round(before / 1e6), "with the agents": Math.round(after / 1e6), "for each, kB": Math.round((after - before) / 1000 / N) },
      "ended in the middle": { "said yes to": second.length, lost: second.filter((t) => !kept.includes(t.id)).length, "in the file twice": kept.length - new Set(kept).size },
    }, null, 2));
  } finally {
    for (const c of open) c.close();
    if (server && server.exitCode === null && server.signalCode === null) server.kill("SIGKILL");
    rmSync(tmp, { recursive: true, force: true });
  }
  process.exit(0);
}
