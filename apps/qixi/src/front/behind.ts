/** A knowledge base's process, as seen from inside it (Q0112): its line to the front. Used by server-main.ts. */
import type { Carrier } from "@zhinu/server/between";
import { type BridgeSide, overLine, type RoomsSide } from "@zhinu/server/discord-side";
import type { NoticeSink } from "@zhinu/server/notices";
import type { LeftForGood } from "@zhinu/server/leave-for-good";
import type { ServerMode } from "@zhinu/server/server-mode";
import type { Erased } from "@zhinu/server/trash-days";
import { chmodSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { BEHIND, type FromKb, SOCKETS, type ToKb } from "./line.ts";
import { type Line, lineOver } from "./socket-line.ts";
import { KB_ID_ENV } from "@zhinu/server/several";
import { SHARED } from "./kbs.ts";
import type { Busy } from "./processes.ts";

type Begin = Extract<ToKb, { say: "begin" }>;
export interface Behind {
  begin: Begin;
  /** It can't serve, and why, in words for the person who opens it: no folder or other inside of the server in them. */
  failed(why: string): Promise<void>;
  /** The gate that asks for the front's key; from now on the front's word on who belongs here counts. */
  gate(server: ServerMode): Promise<import("@zhinu/server/behind-front").GateBehindFront>;
  /** It serves: whether something is going on in it, for the front to ask before it stops this process; and what carries a project (Q0118). */
  serves(port: number, busy: () => Busy, carrier: Carrier, leave: (who: LeftForGood) => void, eraseTrash: (now: Date) => Promise<Erased>): void;
  /** For people's notifications (Q0260): the front has their browsers, this process none. */
  notices: NoticeSink;
  /** The bridge to Discord (Q0340), which is the front's; `rooms`: what it does here. */
  discord: BridgeSide;
  rooms(side: RoomsSide): void;
}

/** For the person: what it says, unless that is the system's own word or has a place on this computer in it. */
const words = (e: Error) => ("code" in e || /(^|[\s("'])\/\w/.test(e.message) ? "That didn't work. Whoever runs this server finds why in Qixi's log" : e.message);

type ToFront = Line<FromKb, ToKb> & { gone(then: () => void): void };
/** Node's own line, to the front that started this process. */
const ownLine = (): ToFront => ({
  send: (m) => new Promise((ok) => (process.connected ? process.send!(m, undefined, {}, () => ok()) : ok())),
  on: (h) => void process.on("message", (m) => h(m as ToKb)),
  gone: (then) => void process.on("disconnect", then),
});
/** A server's socket in this process's own folder, for the front, which is in the folder's group. */
export async function socketAt(path: string, listen: (path: string) => Promise<unknown>): Promise<void> {
  rmSync(path, { force: true });
  await listen(path);
  chmodSync(path, 0o660);
}
/** Chosen: longer than the front tries (unit.ts). */
const ALONE_MS = 120_000;
/** The front's, that comes to this process: the first is the one, and there is no second. */
async function lineAt(dir: string): Promise<ToFront> {
  const server = createServer();
  // Started, and the front has gone meanwhile: nobody will come.
  const alone = setTimeout(() => (console.error("Qixi: no front came to this process, so it ends"), process.exit(1)), ALONE_MS);
  const first = new Promise<ToFront>((ok) => server.once("connection", (s) => {
    clearTimeout(alone);
    server.close();
    ok({ ...lineOver<FromKb, ToKb>(s, Infinity), gone: (then) => void s.on("close", then) });
  }));
  await socketAt(join(dir, "line"), (path) => new Promise<void>((ok, no) => void server.once("error", no).listen(path, () => ok())));
  return first;
}

/** Waits for the front's first words. Without a front (somebody set the variable by hand) it says so and ends. */
export async function behindFront(): Promise<Behind> {
  delete process.env[BEHIND];
  const sockets = process.env[SOCKETS];
  delete process.env[SOCKETS];
  if (!sockets && !process.send) throw new Error(`${BEHIND} is set by the front process (QIXI_SEVERAL_KBS=1), never by hand`);
  // Told to stop more than once (systemd tells every process, then the front does, then its line breaks): while it saves,
  // a second signal without a listener would end it at once. Before it serves there is nothing to save.
  let busy: (() => Busy) | undefined;
  /** Asked by the front. Something that can't be told is work: stopping might lose it, and the question must not. */
  const busyNow = (): Busy => {
    try {
      if (busy) return busy();
    } catch (e) {
      console.error(`Qixi: whether work goes on couldn't be told: ${(e as Error).message}`);
    }
    return { work: true, waits: false };
  };
  process.on("SIGTERM", () => void (busy ?? process.exit(143)));
  // Settles when it is on its way; a front that is gone hears nothing.
  const line = sockets ? await lineAt(sockets) : ownLine();
  // The front is gone, however it ended: save and end, as for the system's own stop.
  line.gone(() => process.kill(process.pid, "SIGTERM"));
  const tell = (m: FromKb) => line.send(m);
  const begin = await new Promise<Begin>((ok) => line.on((m) => void (m.say === "begin" && ok(m))));
  if (sockets && begin.id !== process.env[KB_ID_ENV]) throw new Error("The front speaks of another knowledge base than this one");
  const asked = new Map<number, { ok(is: unknown): void; no(e: Error): void }>();
  let asks = 0;
  line.on((m) => {
    if (m.say !== "discordSays") return;
    const a = asked.get(m.n);
    asked.delete(m.n);
    if (m.refused !== undefined) a?.no(new Error(m.refused));
    else a?.ok(m.is);
  });
  return {
    begin,
    discord: overLine<BridgeSide>((word, o) => new Promise((ok, no) => {
      const n = ++asks;
      asked.set(n, { ok, no });
      void tell({ say: "discordAsks", n, do: word as keyof BridgeSide, with: o });
    })),
    rooms(side) {
      line.on((m) => {
        if (m.say !== "discord") return;
        void (side[m.do] as (o: unknown) => Promise<unknown>)(m.with).then((carried) => tell({ say: "answer", n: m.n, carried }), (e: Error) => {
          console.error(`Qixi, Discord: ${m.do}: ${e.message}`);
          return tell({ say: "answer", n: m.n, refused: words(e) });
        });
      });
    },
    failed: (why) => tell({ say: "failed", why }),
    notices: { tell: (of) => void tell({ say: "notice", of }), answering: (person, count) => void tell({ say: "answering", person, count }) },
    serves(port, isBusy, carrier, leave, eraseTrash) {
      busy = isBusy;
      line.on((m) => {
        if (m.say === "leave") {
          try {
            leave(m.who);
            void tell({ say: "answer", n: m.n, left: true });
          } catch (e) {
            console.error(`Qixi: what somebody left whose account is deleted: ${(e as Error).message}`);
            void tell({ say: "answer", n: m.n, refused: words(e as Error) });
          }
          return;
        }
        if (m.say === "trash") {
          void eraseTrash(new Date(m.now)).then((trash) => tell({ say: "answer", n: m.n, trash }), (e: Error) => {
            console.error(`Qixi: erasing what was deleted long ago: ${e.message}`);
            return tell({ say: "answer", n: m.n, refused: words(e) });
          });
          return;
        }
        if (m.say !== "carry") return;
        void (carrier[m.do] as (o: unknown) => Promise<unknown>)(m.with).then((carried) => {
          // The front, in the folder's group, takes it from there.
          if (sockets && m.do === "send") chmodSync(m.with.file, 0o640);
          return tell({ say: "answer", n: m.n, carried });
        }, (e: Error) => {
          console.error(`Qixi: ${m.do} a project: ${e.message}`);
          return tell({ say: "answer", n: m.n, refused: words(e) });
        });
      });
      void tell({ say: "ready", port });
    },
    async gate(server) {
      const { GateBehindFront } = await import("@zhinu/server/behind-front");
      const g = new GateBehindFront({ server, key: begin.key, prefix: begin.id === SHARED ? "" : `/k/${begin.id}` });
      g.setPeople(begin.people);
      line.on((m) => {
        if (m.say === "people") {
          g.setPeople(m.people);
          void tell({ say: "answer", n: m.n });
        } else if (m.say === "busy") void tell({ say: "answer", n: m.n, busy: busyNow() });
      });
      return g;
    },
  };
}
