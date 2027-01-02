/**
 * When Zhinü and Niulang meet (batch 50 item 4, Qixi Q0090; Ben, 2026-12-26: they "can meet and interact during
 * handoffs, stuff that involves both sides"). Only when something really happened: a check or simulation that covers
 * both sides, or an agent going from one side to the other. Which event is one is in the two tables here and nowhere
 * else. A tool in neither (chats, files, the library, knowledge) belongs to no side and moves nobody.
 */
export type Side = "zhinu" | "niulang";

type Args = Readonly<Record<string, unknown>>;
/** What covers both sides by itself: who walks over (the one whose side asks), and with what in the call, when not always. */
export const COVERS_BOTH: Readonly<Record<string, { walks: Side; when?: (a: Args) => boolean }>> = {
  // Does the board fit its enclosure: his check, of her board.
  niulang_fit: { walks: "niulang" },
  // Her circuit's servo gets a joint of his assembly to turn. Without one the tool only lists, or lets go.
  servo_arm: { walks: "zhinu", when: (a) => !!a["assembly"] && !a["remove"] },
  // Her sensor senses what his heat simulation found; a fixed value, a slider or a curve is hers alone.
  sensor_source: { walks: "zhinu", when: (a) => !!a["heat"] },
  // A live run whose servos turn an assembly (not a tool: the run says so itself, LiveState.assemblies).
  "live-run-with-arm": { walks: "zhinu" },
};

/** Zhinü's own tools: work on the circuit, the layout, a simulation or the bench. Niulang's all start with `niulang_`, apart from the lookups below. */
export const ZHINU_TOOLS: ReadonlySet<string> = new Set([
  "place_part", "place_parts", "place_array", "place_library_part", "move_part", "delete_part", "set_field", "show_texts", "bind_part", "use_part",
  "draw_wire", "draw_bus", "add_net_wires", "add_label", "add_power", "connect", "connect_chain", "connect_bus", "no_connect",
  "check_cell", "check_readability", "get_net", "get_part", "trace_signal_path",
  "simulate", "sweep", "sim_setup_run", "sim_run_deck", "live_run", "live_input", "live_waveforms", "program_write", "program_build",
  "layout_start", "place_board", "place_by_schematic", "route_track", "autoroute", "assign_footprint", "run_drc", "get_layout",
  "lab_capture", "lab_read", "lab_supply_set", "lab_supply_output",
]);

/** Niulang's lists, library, notes and settings: like Zhinü's own of that kind, no side's work. */
export const NIULANG_LOOKUPS: ReadonlySet<string> = new Set(["niulang_cells", "niulang_items", "niulang_library_find", "niulang_library_uses", "niulang_note", "niulang_why", "niulang_engine"]);

/** A tool's own name: Claude Code reaches ours over MCP, as mcp__zhinu__simulate. */
const bare = (tool: string) => tool.replace(/^mcp__[a-z0-9-]+__/, "");

export function sideOfTool(tool: string): Side | undefined {
  const t = bare(tool);
  return NIULANG_LOOKUPS.has(t) ? undefined : t.startsWith("niulang_") ? "niulang" : ZHINU_TOOLS.has(t) ? "zhinu" : undefined;
}

/**
 * Follows one agent's tools, each once it has worked (one that failed is no handoff): who walks over to the other's
 * side, or undefined. `asked`: the person said something new, so what comes next isn't an agent going across.
 */
export function followHandoffs() {
  let side: Side | undefined;
  return {
    asked: () => void (side = undefined),
    side: () => side,
    worked(name: string, args?: unknown): Side | undefined {
      const now = sideOfTool(name), was = side, both = COVERS_BOTH[bare(name)];
      if (now) side = now;
      if (both && (both.when?.((args ?? {}) as Args) ?? true)) return both.walks;
      return now && was && now !== was ? was : undefined;
    },
  };
}

/** What a live run says of itself, as far as a handoff goes (LiveState in @zhinu/core). */
export interface ArmRun { id: string; /** How far it has been taken (s); the time shown can go back. */ reached: number; status: string; may?: string; assemblies?: readonly unknown[] }
/** A run already further than this when first heard of (s) didn't start now: the cell or the window was opened onto it. */
export const JUST_STARTED = 1;
/** Answers, for each state of a live run as it comes, whether it is this person's own run starting with an assembly its servos turn. Once per run. */
export function followArmRuns() {
  let id: string | undefined, over = false;
  return (s: ArmRun | null): boolean => {
    if (!s) return false;
    if (s.id !== id) (id = s.id), (over = s.reached > JUST_STARTED);
    if (over || s.may !== "own" || s.status !== "playing" || !s.assemblies?.length) return false;
    return (over = true);
  };
}

/** A meeting as the companions hear it: `walks` goes to the other, who waits. */
export interface Meeting { walks: Side }
export const HANDOFF_EVENT = "qixi-handoff";
export const signalHandoff = (walks: Side): void => void window.dispatchEvent(new CustomEvent<Meeting>(HANDOFF_EVENT, { detail: { walks } }));

/** At most one meeting starts in this long (ms), so an agent working on both sides doesn't send them back and forth. */
export const MEET_EVERY = 60_000;
/** How long a meeting lasts, the way over included (ms); then both go back to their windows. */
export const MEET_FOR = 12_000;

export interface Met { walks: Side; from: number; until: number }
/** The meeting after hearing `m` (pure; the clock is given). */
export const meet = (was: Met | undefined, m: Meeting, now: number): Met =>
  was && now - was.from < MEET_EVERY ? was : { walks: m.walks, from: now, until: now + MEET_FOR };
