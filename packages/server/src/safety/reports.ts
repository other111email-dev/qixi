/**
 * Reports to the server admins (Qixi Q0420): `<config>/reports.json` (0600), and `<config>/reports/` with copies of the files of
 * reported messages, so what was reported stays as it was also when it is taken back. Where people sign in only; on a server
 * with several knowledge bases the front has them.
 *
 * A report is about a message in a room, a person, or an answer of an AI with exactly what its person chose to send. An admin
 * is never shown one about themselves. They end by themselves (REPORT_LIMITS), so nobody has to think of it.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { REPORT_LIMITS as MOST, REPORT_REASONS, type ReportReason } from "@zhinu/core";
import { z } from "zod";
import { writeSecret } from "../access/accounts.ts";
import { LEFT } from "./store.ts";

const Who = z.object({ name: z.string(), person: z.string().optional() });
const FileKept = z.object({ name: z.string(), size: z.number(), kind: z.enum(["markdown", "text", "image", "other"]), kept: z.literal(true).optional() });
const About = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("message"), kb: z.string(), kbName: z.string().optional(), room: z.string(), title: z.string(), message: z.string(), by: Who, agent: z.string().optional(), /** The writer's number at Discord. */ discord: z.string().optional(), at: z.string(), text: z.string(), files: z.array(FileKept) }),
  z.object({ kind: z.literal("person"), by: Who }),
  z.object({ kind: z.literal("answer"), ai: z.string(), text: z.string(), question: z.string().optional() }),
]);
export type KeptAbout = z.infer<typeof About>;
const Report = z.object({
  id: z.string(), at: z.string(), by: Who, reason: z.enum(REPORT_REASONS.map((r) => r.id) as [ReportReason, ...ReportReason[]]), words: z.string().optional(), about: About,
  removed: z.object({ at: z.string(), by: z.string() }).optional(), done: z.object({ at: z.string(), by: z.string() }).optional(),
});
export type KeptReport = z.infer<typeof Report>;
const File = z.object({ schemaVersion: z.literal(1), reports: z.array(Report) });

const DAY = 86_400_000;
/** When it is deleted: some days after it was done, and at the latest a year after it came. */
export const endsAt = (r: Pick<KeptReport, "at" | "done">): number => Math.min(Date.parse(r.at) + MOST.mostDays * DAY, r.done ? Date.parse(r.done.at) + MOST.doneDays * DAY : Infinity);

export class Reports {
  private readonly dir: string;
  private readonly now: () => number;
  private data: KeptReport[] = [];

  constructor(dir: string, now: () => number = Date.now) {
    this.dir = dir;
    this.now = now;
    const file = join(dir, "reports.json");
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
      throw e;
    }
    try {
      this.data = File.parse(JSON.parse(text)).reports;
    } catch {
      const aside = `${file}.set-aside-${now()}`;
      renameSync(file, aside);
      console.error(`Qixi: reports.json isn't one this Qixi understands, so it is kept as ${aside}, and the list of reports starts anew`);
    }
  }
  private folder = (): string => join(this.dir, "reports");
  private fileOf = (id: string, n: number): string => join(this.folder(), `${id}-${n}`);
  private write(next: KeptReport[]): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    writeSecret(join(this.dir, "reports.json"), { schemaVersion: 1, reports: next } satisfies z.infer<typeof File>);
    this.data = next;
    // Also what a crash left between a report's files and its line.
    const have = new Set(next.map((r) => r.id));
    try {
      for (const f of readdirSync(this.folder())) if (!have.has(f.slice(0, 36))) rmSync(join(this.folder(), f), { force: true });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
  }

  /** What is over goes. Asked at every look, and by the server from time to time. */
  tidy(): void {
    const now = this.now(), left = this.data.filter((r) => endsAt(r) > now);
    if (left.length < this.data.length) this.write(left);
  }
  list(): readonly KeptReport[] {
    this.tidy();
    return this.data;
  }

  private readonly sending = new Set<string>();
  /** One report of a person at a time, from the first look at the message until it is kept: many at once would each read their files before one counts. */
  async oneAtATime<T>(person: string, send: () => Promise<T>): Promise<T> {
    if (this.sending.has(person)) throw new Error("Your last report is still being sent. Try again in a moment");
    this.sending.add(person);
    try {
      return await send();
    } finally {
      this.sending.delete(person);
    }
  }
  /** Whether this person may send one more now; else throws why not. */
  mayAdd(person: string, about: KeptAbout): void {
    const all = this.list(), now = this.now(), own = all.filter((r) => r.by.person === person), since = (ms: number) => own.filter((r) => Date.parse(r.at) > now - ms).length;
    const same = (r: KeptReport) => !r.done && (about.kind === "message" ? r.about.kind === "message" && r.about.message === about.message && r.about.kb === about.kb : about.kind === "person" ? r.about.kind === "person" && r.about.by.person === about.by.person : r.about.kind === "answer" && r.about.text === about.text);
    if (own.some(same)) throw new Error("You reported this already, and the server admins haven't marked it as done yet");
    if (since(DAY / 24) >= MOST.hour) throw new Error(`That is ${MOST.hour} reports in an hour, the most one person may send. Try again later`);
    if (since(DAY) >= MOST.day) throw new Error(`That is ${MOST.day} reports in a day, the most one person may send. Try again tomorrow`);
    if (all.length >= MOST.most) throw new Error("There are too many reports on this server just now: its admins have to look at them first");
  }
  add(r: { by: { name: string; person: string }; reason: ReportReason; words?: string | undefined; about: KeptAbout }, files: (Uint8Array | undefined)[] = []): KeptReport {
    this.mayAdd(r.by.person, r.about);
    const id = randomUUID();
    if (files.some(Boolean)) mkdirSync(this.folder(), { recursive: true, mode: 0o700 });
    files.forEach((b, n) => b && writeFileSync(this.fileOf(id, n), b, { mode: 0o600 }));
    const made: KeptReport = { id, at: new Date(this.now()).toISOString(), by: r.by, reason: r.reason, ...(r.words ? { words: r.words } : {}), about: r.about };
    this.write([...this.data, made]);
    return made;
  }
  file(id: string, n: number): Uint8Array {
    return readFileSync(this.fileOf(id, n));
  }
  change(id: string, f: (r: KeptReport) => void): void {
    this.write(this.data.map((r) => {
      if (r.id !== id) return r;
      const x = structuredClone(r);
      f(x);
      return x;
    }));
  }

  /**
   * For people who are gone from the server: what they sent loses their name and their own words, and an answer of their chat goes whole,
   * since that was only theirs. What others reported about them stays until it is over, or leaving would undo a report.
   */
  forget(...ids: string[]): void {
    const gone = (w: { person?: string | undefined }) => w.person !== undefined && ids.includes(w.person);
    if (this.data.some((r) => gone(r.by))) this.write(this.data.flatMap((r) => (!gone(r.by) ? [r] : r.about.kind === "answer" ? [] : [(({ words: _words, ...x }) => ({ ...x, by: { name: LEFT } }))(r)])));
  }
}
