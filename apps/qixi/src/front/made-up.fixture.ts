/**
 * For tests and measurements only: a front process with a made-up answer to who belongs where, read from a file
 * (`MADE_UP`: `{"<knowledge base>": [{"id", "level"}]}`). The product never loads this. Prints one line of JSON when it listens.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { AccessStore } from "@zhinu/server/access";
import { Gate } from "@zhinu/server/gate";
import { serverMode } from "@zhinu/server/server-mode";
import { severalSettings } from "./front-main.ts";
import { peopleIn, startFront } from "./front.ts";
import { type KbEntry, KbList } from "./kbs.ts";
import { type KbProcess, startProcess } from "./spawn.ts";

const s = severalSettings(process.env), server = { ...serverMode()!, rulesLater: true as const }; // nobody is asked to agree first
const who = (kb: KbEntry) => (JSON.parse(readFileSync(process.env["MADE_UP"]!, "utf8")) as Record<string, { id: string; level: "owner" | "editor" | "viewer" }[]>)[kb.id] ?? [];
const gate = new Gate({ server, store: new AccessStore(s.config) });
const front = await startFront({
  server, who, kbs: new KbList(s), sleepMs: Number(process.env["SLEEP_MS"] ?? s.sleepMs), max: s.max, lookMs: Number(process.env["LOOK_MS"] ?? 30_000), port: Number(process.env["QIXI_PORT"]),
  dist: { zhinu: process.env["QIXI_DIST_ZHINU"]!, niulang: process.env["QIXI_DIST_NIULANG"]! },
  gate,
  start: startProcess({ program: resolve(import.meta.dirname, "../main.ts"), people: (kb) => peopleIn(gate, kb, who(kb)) }),
});
process.on("SIGTERM", () => void front.close().then(() => process.exit(143)));
process.on("SIGUSR2", () => process.stdout.write(`${JSON.stringify({ awake: front.processes.awake().map((a) => ({ id: a.kb.id, pid: (a.running as KbProcess).pid, users: a.users })) })}\n`));
process.stdout.write(`${JSON.stringify({ port: front.port })}\n`);
