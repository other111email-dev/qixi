/** One knowledge base's rooms, as the tests of the Discord bridge have them (Q0340, Q0460). */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { AccessLevel } from "@zhinu/core";
import { Rooms, type RoomsWho } from "../rooms/rooms.ts";
import { SafetyStore } from "../safety/store.ts";
import type { DiscordBridge } from "./bridge.ts";
import type { RoomsSide, ShownLink } from "./side.ts";

export const ORIGIN = "https://qixi.example.com";
export const PEOPLE: Record<string, RoomsWho> = {
  mei: { name: "Mei", person: "p-mei", level: "owner" }, bao: { name: "Bao", person: "p-bao", level: "editor" }, lan: { name: "Lan", person: "p-lan", level: "viewer" },
  codex: { name: "Bao", person: "p-bao", level: "editor", program: "Codex" }, claude: { name: "Mei", person: "p-mei", level: "owner", program: "Claude Code" },
};

/** One knowledge base's rooms, and people who call them. */
export function base(id: string, top: string) {
  const kb = join(top, id, "kb"), settings = join(top, id, "settings");
  mkdirSync(kb, { recursive: true });
  mkdirSync(settings, { recursive: true });
  let shown: { on: boolean; links: readonly ShownLink[] } = { on: false, links: [] };
  const called: string[] = [], people = () => ["mei", "bao", "lan"].flatMap((k) => (PEOPLE[k] ? [PEOPLE[k]!] : [])) as (RoomsWho & { level: AccessLevel })[];
  const it = { kb, called, bridge: undefined as DiscordBridge | undefined, get shown() { return shown; }, gone: () => undefined as void, side: undefined as unknown as RoomsSide, stop: false, /** Everybody said OK to every agent (Q0420). */ agreed: true, safety: new SafetyStore(settings), fresh: false };
  const make = () => new Rooms({
    settings, general: id === "shared", kb: () => kb, who: (c) => PEOPLE[c], people, accepted: () => true, agreed: () => it.agreed, blocked: (w, by) => it.safety.blocked({ name: w.name, id: w.person! }, by), connected: () => [],
    isNew: () => it.fresh, tell: () => undefined, called: (to) => void called.push(to.name), discord: () => shown, bridge: () => it.bridge?.side(id), cell: (c) => ({ "amp-1": "Amp *one*" })[c],
  });
  let rooms = make();
  it.side = { ...Object.fromEntries((["may", "linked", "out", "file", "sent", "put", "edit", "remove", "known", "note", "cell", "me", "whoIs", "open", "reported", "takeBack"] as const).map((w) => [w, async (o: never) => {
    if (it.stop) throw new Error("not now");
    return (rooms.discord()[w] as (o: never) => Promise<unknown>)(o);
  }])), show: async (s: typeof shown) => void (shown = s) } as unknown as RoomsSide;
  const call = (who: string, m: string, p: object = {}) => Promise.resolve().then(() => (rooms.handlers() as unknown as Record<string, (p: object, c: object) => unknown>)[m]!(p, { id: who, actor: { kind: "human", id: PEOPLE[who]!.name } }));
  return Object.assign(it, {
    call: call as (who: string, m: string, p?: object) => Promise<any>,
    said: async (room: string, who = "mei") => ((await call(who, "rooms.read", { room, limit: 200 })) as { messages: any[] }).messages,
    attach: () => void (it.gone = it.bridge!.attach(id, it.side)),
    /** Its process ends and a new one starts. */
    again: () => (it.gone(), (rooms = make())),
  });
}
export type Base = ReturnType<typeof base>;
