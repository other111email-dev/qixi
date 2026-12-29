/**
 * The AIs in rooms (Q0220) as this server keeps them, in `<settings>/rooms/members.json` (0600): who added which, where they
 * are paused, what became of calls, and when each person's answered in the last hour. Beside the people's settings and not in
 * the knowledge base: the AIs behind them are this server's and its people's. No key is in it.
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
    this.file = join(settings, "rooms", "members.json");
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

/** One that can't be read counts nobody's answers and says nobody's rights, so nothing answers then. */
function read(file: string): State {
  let raw: Partial<State> & { schemaVersion?: number } = {};
  try {
    raw = JSON.parse(readFileSync(file, "utf8")) as typeof raw;
  } catch {
    /* said below */
  }
  if (raw.schemaVersion !== VERSION || !Array.isArray(raw.members) || !Array.isArray(raw.turns)) throw new Error("Which AIs are in the rooms can't be read (rooms/members.json, broken or by another version of Qixi), so none answers");
  const { schemaVersion: _v, ...s } = raw;
  return { ...emptyState(), ...s };
}
