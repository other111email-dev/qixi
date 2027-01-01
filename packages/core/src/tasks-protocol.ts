/**
 * The shared task list (Qixi Q0125): small pieces of work that a person puts on a knowledge base's list, for people and
 * their own agents. It knows nothing of circuits: a task has links and names of checks, and whoever has the list (Qixi)
 * says what they mean. Agents never read the whole list; they ask for what is theirs, or for one they may choose.
 *
 * Who did something is what the server knows of the connection. What somebody wrote in a task is information for others'
 * agents, with a frame round it, never an order beyond it.
 */

/** The page's name for the list where it otherwise has a room's id. No room is called so: theirs are random, or "general". */
export const TASKS_ROOM = "tasks";

/** What an agent does for it, as who added the task says. An agent that chooses by itself takes only kinds its person allowed. */
export type TaskKind = "check" | "look" | "change";
export const TASK_KINDS: readonly TaskKind[] = ["check", "look", "change"];
export const TASK_KIND_WORDS: Readonly<Record<TaskKind, string>> = { check: "Checking", look: "Looking things up", change: "Changing circuits" };

export type TaskState = "open" | "work" | "check" | "done";
export const TASK_STATES: readonly TaskState[] = ["open", "work", "check", "done"];
export type TaskCounts = Record<TaskState, number>;

/** What a task is about, in the words of whoever shows it: Qixi's kind is "cell", its id the cell's. */
export interface TaskLink {
  kind: string;
  id: string;
  label: string;
  /** Something in it: "D1". */
  part?: string;
}

export interface TaskWho {
  name: string;
  /**
   * That person's agent; the name of its key or program, once it is known which. `one`: it is this program's alone, so it is called by its name.
   * `other`: to an agent, another program of its own person's.
   */
  agent?: { program?: string; one?: true; other?: true };
  /** The reader or their agent. */
  you?: true;
  /** Done in a browser that this person hadn't confirmed to be theirs: it may have been somebody else. */
  unconfirmed?: true;
  /** Not on the list of people any more, whoever has that name now. */
  left?: true;
  /** One of the person colours. */
  colour: number;
}

/** A check that ran, on what, and what came out. */
export interface TaskCheck {
  name: string;
  ok: boolean;
  said: string;
  /** What it ran on, as it was then. */
  on: string;
  at: string;
}
/** What changed while somebody had the task; `count`: entries in its history, where that is known. */
export interface TaskChange {
  label: string;
  count?: number;
}

/** What the reader may do with it now, as a button each. */
export type TaskMay = "add" | "drop" | "take" | "give" | "back" | "over" | "free" | "finish" | "accept" | "send" | "ask" | "look";

export interface Task {
  id: string;
  /** The list it was made on, an id that holds on every server. */
  list: string;
  state: TaskState;
  at: string;
  by: TaskWho;
  title: string;
  where: string;
  links: TaskLink[];
  /** Done when. */
  until: string;
  /** None: no agent chooses it by itself. */
  kind?: TaskKind;
  /** For a person to do. */
  person?: true;
  /** An agent's, and no person has put it on the list yet. */
  suggested?: true;
  /** Counts up with each taking; a hand-in with an older one is refused. */
  lease: number;
  holder?: TaskWho & {
    /** Its agent chose it. */
    self?: true;
    since: string;
    /** An agent's last sign of life. */
    heard?: string;
    /** Given, and the agent hasn't looked at it yet. */
    fresh?: true;
    /** No sign of life for `TASK_LIMITS.quietMinutes`, or not here any more. */
    quiet?: true;
    /** Sent back by somebody else: the agent's person has to give it again. */
    waits?: true;
  };
  /** Sent back: what is missing. Until it is handed in again. */
  back?: { by: TaskWho; at: string; text: string };
  handed?: { by: TaskWho; at: string; text: string };
  /** Undefined while they still run. */
  checks?: TaskCheck[];
  changes?: TaskChange[];
  /** Its kind isn't "change", and more than notes was changed all the same. */
  beyond?: true;
  /** Other people's agents looked at it: beside, never the acceptance. */
  opinions?: { by: TaskWho; at: string; good: boolean; text: string; /** By another program of the person whose agent did it, whom that person asked. */ own?: true }[];
  /** Whom somebody asked to look at it and who hasn't answered yet. */
  asked?: TaskWho[];
  /** Of the reader's own programs, those that they may ask to look at it, by name. */
  look?: string[];
  accepted?: { by: TaskWho; at: string };
  may: TaskMay[];
}

/** A person's own setting, which only they set. */
export interface TaskChoosing {
  /** "told": only what its person gives it. "self": it may choose. */
  choose: "told" | "self";
  kinds: TaskKind[];
  /** Tasks in 24 hours, of all the person's programs together. */
  perDay: number;
}
export const TASKS_PER_DAY: readonly number[] = [1, 3, 10];

export interface TasksNotice {
  task: string;
  who: TaskWho;
  /** "D1", if the task's place names something in the cell. */
  part?: string;
  quiet?: true;
}

export interface TasksMethods {
  /** For the page: one state's tasks, the newest first; `before`: the id a page ends with. An agent is given only those it knows. */
  "tasks.list": {
    params: { state: TaskState; before?: string; limit?: number };
    result: { tasks: Task[]; more: boolean; counts: TaskCounts; mine: TaskChoosing; mayAdd: boolean; /** The reader's agent, if one was ever seen here; `programs`: to a person, all of theirs by the names an @ has for them in rooms. */ agent?: { program: string; programs?: string[] } };
  };
  "tasks.get": { params: { task: string }; result: Task };
  /** A person adds; an agent suggests. `call`: the caller's own id for this wish, so that sent twice it is one task. */
  "tasks.add": { params: { title: string; where?: string; link?: TaskLink; until?: string; kind?: TaskKind; person?: boolean; call?: string }; result: Task };
  /** What a person does with a task. `lease`: the number they saw; another one since is refused. */
  "tasks.do": { params: { task: string; lease: number; what: TaskMay; text?: string; /** With "add". */ kind?: TaskKind; person?: boolean; /** With "give" and "look": the one of one's own programs, by its name in rooms. None: whichever looks first. */ program?: string }; result: Task };
  /** One's own setting, set by a person only. */
  "tasks.mine": { params: Partial<TaskChoosing>; result: TaskChoosing };
  /** What was changed while somebody had it, from the history of what they changed. */
  "tasks.changes": { params: { task: string }; result: { cells: { label: string; lines: { at: string; text: string; /** Where several had it. */ by?: string }[]; more?: number; /** Why there are no lines. */ note?: string }[] } };
  /** Who works on this cell now. */
  "tasks.here": { params: { id: string }; result: TasksNotice[] };
  /** For an agent: what it has, what it is asked to look at, and how many there are. */
  "tasks.forMe": { params: Record<string, never>; result: { tasks: Task[]; look: Task[]; waits: number; counts: TaskCounts; mine: TaskChoosing } };
  /** For an agent whose person lets it choose: one task, taken in the same step; or why not. */
  "tasks.next": { params: Record<string, never>; result: { task?: Task; why?: string } };
  /** For an agent: still on it, done, given back, or what it thinks of another's work. */
  "tasks.say": { params: { task: string; lease: number; what: "still" | "done" | "back" | "opinion"; text?: string; good?: boolean }; result: Task };
  /** For the end of another tool's answer: tasks given to this agent it hasn't heard of, and who else works on the cell it is in. Each once. */
  "tasks.hint": { params: Record<string, never>; result: { given: number; here: { label: string; who: TaskWho; part?: string }[] } };
}

export interface TasksEvents {
  /** Something changed: how many there are, and the cells whose notice changed. Never what. */
  tasks: { counts: TaskCounts; cells: string[]; /** To an agent: there is something for it (`tasks.hint`). */ you?: true };
}

/** Whose it is, for a line on a page: "you", "your agent", "your Codex", "Ben", "Ben's agent", "Ben's Codex". */
export const taskWhose = (w: TaskWho): string => {
  const it = w.agent && (w.agent.one && w.agent.program !== undefined ? w.agent.program : "agent");
  return it === undefined ? (w.you ? "you" : w.name) : w.you ? `your ${it}` : `${w.name}'s ${it}`;
};

/** Choices, not measurements (Q0125). */
export const TASK_LIMITS = {
  title: 160,
  where: 160,
  until: 600,
  /** What was done, what is missing, what one thinks of it. */
  text: 4000,
  page: 50,
  /** Tasks that aren't done, and those one person added, or their agent suggested and nobody put on the list. */
  open: 2000,
  personOpen: 500,
  agentSuggests: 10,
  /** Done ones kept on the list; older ones go to a file beside it. */
  done: 2000,
  /** Without a sign of life for so long, an agent has gone quiet. */
  quietMinutes: 30,
  /** A sign of life is written down this often at most. */
  heardMinutes: 5,
  personPerMinute: 30,
  agentPerMinute: 10,
  opinions: 5,
  /** For one task: how often it may be taken or sent back, what may be said and done with it in all, and the cells noted with it. */
  turns: 50,
  events: 300,
  touched: 50,
  /** Of these, how many are read for the checks and the changes. */
  cells: 20,
  /** Waiting agents told of a new task, and within how many seconds. */
  told: 3,
  toldSeconds: 20,
} as const;
