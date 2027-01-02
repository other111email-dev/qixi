/**
 * What the front and a knowledge base's process say to each other (Q0112), on the line that Node opens between a program and one it started.
 * The key and the people go this way, not by the environment, which the programs a process starts can read.
 * Nothing the front says lets anybody into another knowledge base (Q0144): `PeopleHere` says what there is.
 */
import type { Carrier } from "@zhinu/server/between";
import type { PeopleHere } from "@zhinu/server/behind-front";
import type { BridgeWord, SideWord } from "@zhinu/server/discord-side";
import type { NoticeFact } from "@zhinu/server/notices";
import type { LeftForGood } from "@zhinu/server/leave-for-good";
import type { Busy } from "./processes.ts";

/** To the process. `begin` comes first and once. */
export type ToKb =
  | { say: "begin"; id: string; key: string; people: PeopleHere; /** MB of the disk that stay free: the front knows how large all of them are. */ freeMb?: string; /** Nobody is left in it (Q0400): instead of serving, it empties its folders and ends. */ empty?: true }
  | { say: "people"; n: number; people: PeopleHere }
  | { say: "busy"; n: number }
  /** Somebody's account is deleted (Q0400): what is kept for them alone goes. Answered when it is gone. */
  | { say: "leave"; n: number; who: LeftForGood }
  /** What was deleted long enough before `now` is erased (Q0590); only ever said to somebody's private one. */
  | { say: "trash"; n: number; now: string }
  /** Rooms linked with Discord (Q0340): the bridge is in the front, the rooms are here. `discordSays` answers a `discordAsks`. */
  | { say: "discord"; n: number; do: SideWord; with: unknown }
  | { say: "discordSays"; n: number; is?: unknown; refused?: string }
  /** A project to or from another knowledge base (Q0118): the front has asked who may. */
  | { [D in keyof Carrier]: { say: "carry"; n: number; do: D; with: Parameters<Carrier[D]>[0] } }[keyof Carrier];
/** From the process: `answer` to a message with that `n`; `notice` and `answering` for people's notifications (Q0260), at any time. */
export type FromKb = { say: "discordAsks"; n: number; do: BridgeWord; with: unknown } | { say: "notice"; of: NoticeFact } | { say: "answering"; person: string; count: number } | { say: "ready"; port: number } | { say: "failed"; why: string } | { say: "answer"; n: number; busy?: Busy; carried?: unknown; left?: true; trash?: { erased: number; next?: string }; refused?: string };

/** Set for a process that has a front. */
export const BEHIND = "QIXI_BEHIND_FRONT";
/** The folder where it and the front meet, for one that systemd started (Q0144): two Unix sockets, `line` and `http`. */
export const SOCKETS = "QIXI_KB_SOCKETS";
