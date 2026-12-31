/**
 * What this server keeps of the AIs in rooms (Q0220), in `<settings>/rooms/ais.json` (0600): where they are paused, what became of calls,
 * and when each person's answered in the last hour. Beside the people's settings and not in the knowledge base: the AIs behind them are this
 * server's and its people's. No key is in it, nor a word that was written.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { emptyState, type State, type Store } from "@zhinu/rooms-core";
import { alone, stampOf, write } from "./store.ts";

const VERSION = 1;

export class MembersStore implements Store {
  private readonly file: string;
  private state = emptyState();
  private stamp = "";
  constructor(settings: string) {
    this.file = join(settings, "rooms", "ais.json");
  }
  get(): Readonly<State> {
    const stamp = stampOf(this.file);
    if (stamp !== this.stamp) {
      this.state = existsSync(this.file) ? read(this.file) : emptyState();
      this.stamp = stamp;
    }
    return this.state;
  }
  change<T>(run: (s: State) => T): T {
    return alone(dirname(this.file), () => {
      const next = structuredClone(this.get()) as State, r = run(next);
      write(this.file, `${JSON.stringify({ schemaVersion: VERSION, ...next }, null, 1)}\n`);
      this.state = next;
      this.stamp = stampOf(this.file);
      return r;
    });
  }
}

/** One that can't be read counts nobody's answers, so nothing answers then. */
function read(file: string): State {
  let raw: Partial<State> & { schemaVersion?: number } = {};
  try {
    raw = JSON.parse(readFileSync(file, "utf8")) as typeof raw;
  } catch {
    /* said below */
  }
  if (raw.schemaVersion !== VERSION || !Array.isArray(raw.turns)) throw new Error("What the AIs in rooms did can't be read (rooms/ais.json, broken or by another version of Qixi), so none answers");
  const { schemaVersion: _v, ...s } = raw;
  return { ...emptyState(), ...s };
}
