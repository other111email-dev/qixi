/** Rooms linked with Discord (Q0340), for the program that has the bridge: the front, or the one Qixi. Loaded only where Discord is set up. */
import type { DiscordState } from "@zhinu/core";
import { DiscordBridge } from "./bridge.ts";
import { discordSettings } from "./settings.ts";
import type { BridgeSide, RoomsSide } from "./side.ts";

export type { BridgeSide, RoomsSide };

/** What the program has of it: a bridge that runs, or only the reason why there is none, for the owner. */
export interface Discord {
  /** A knowledge base's rooms are there; gives back what it may ask, and what to call when they go. */
  attach(kb: string, rooms: RoomsSide): { side: BridgeSide; gone(): void };
  forget(kb: string): void;
  linkedKbs(): string[];
  close(): void;
}

const none = (state: DiscordState): Discord => {
  const no = async (): Promise<never> => {
    throw new Error("Discord isn't connected to this Qixi");
  };
  return {
    attach: () => ({ side: { state: async () => state, code: no, me: no, unlink: async () => undefined, changed: async () => undefined, gone: async () => undefined, agents: async () => undefined }, gone: () => undefined }),
    forget: () => undefined, linkedKbs: () => [], close: () => undefined,
  };
};

/**
 * Connects if it is set up. Never throws and never waits: Qixi works the same without it. `dir`: the settings folder of the
 * program that has the bridge.
 */
export function startDiscord(o: { dir: string; origin: string; several: boolean; env?: Record<string, string | undefined>; log?: (line: string) => void; faster?: number }): Discord {
  const log = o.log ?? ((l: string) => console.log(l)), env = o.env ?? process.env;
  try {
    const s = discordSettings(env);
    if (!s) return none({ state: "off" });
    if ("wrong" in s) {
      log(`Qixi, Discord: ${s.wrong}`);
      return none({ state: "wrong", why: s.wrong });
    }
    const b = new DiscordBridge({ settings: s, dir: o.dir, origin: o.origin, several: o.several, log, ...(o.faster ? { faster: o.faster } : {}) });
    b.start();
    return { attach: (kb, rooms) => ({ gone: b.attach(kb, rooms), side: b.side(kb) }), forget: (kb) => b.forget(kb), linkedKbs: () => b.linkedKbs(), close: () => b.close() };
  } catch (e) {
    log(`Qixi, Discord: ${(e as Error).message}`);
    return none({ state: "wrong", why: (e as Error).message });
  }
}
