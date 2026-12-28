/**
 * A scope on somebody's own desk, in Lab through a Qixi server (Qixi Q0116). The person's browser tab holds the USB
 * device and carries single commands; the server's own driver decides what to ask. The tab has its own list of what may
 * pass (apps/zhinu/web/src/bench/bench-guard.ts), so nothing here is a promise about the instrument.
 *
 * These methods never touch the server's own instruments (`lab.*`, the owner's alone).
 */
import type { LabScopeSettings } from "./lab-protocol.ts";
import type { PlotData } from "./plot.ts";

/** One instrument that somebody shares now. Kept in memory only. */
export interface LabShared {
  id: string;
  /** "DSO2C10", from the instrument, cleaned. */
  model: string;
  firmware?: string;
  /** Who shares it. */
  by: string;
  since: string;
  channels: number;
  /** Whoever reads this may change its settings now. */
  mayChange: boolean;
  /** It is the reader's own, from this window or another of theirs. */
  mine?: true;
  /** Only for the connection that shares: who may, and the sharer's own id here. */
  access?: LabWhoMay;
  you?: string;
  /** A Fit was broken off (its window closed, its permission taken away): what it had changed, as it was before. Nothing puts it back by itself. */
  fitBroken?: LabScopeSettings;
  /** Nobody signs in to this Qixi, so there are no other people to choose. */
  alone?: true;
}

/** Whom the sharer lets see the instrument and change its settings, by people's ids here and never by name. Kept in memory with the share. */
export interface LabWhoMay {
  see: "me" | "everyone" | "people";
  /** Who sees it with "people". */
  people: string[];
  /** Who may change settings, among those who see it. */
  change: string[];
}
export interface LabPerson {
  id: string;
  name: string;
  /** May edit here; a viewer can't be let change settings. */
  edits: boolean;
}

/** Whose question or change it is, as the server says it. */
export interface LabAsker {
  id: string;
  name: string;
  /** Through their AI. */
  agent?: true;
  /** That AI is a program of their own on another computer, with their key (Q0081), not the chat here. */
  program?: true;
}

/** Settings that aren't what they were: who changed them, if it went through Qixi; `you`: the reader, elsewhere; neither: on the scope itself. */
export interface LabChanged {
  by?: string;
  you?: true;
  /** Nobody could say who, or whether it was on the scope itself. */
  unknown?: true;
}

/** What a trace says in numbers, worked out from the trace itself. */
export interface LabMeasured {
  channel: number;
  /** The signal goes past the screen there: low, high and height aren't what the signal does. */
  cutOff?: "top" | "bottom" | "top and bottom";
  /** Volts: the lowest and highest point, and the distance between them. */
  low?: number;
  high?: number;
  height?: number;
  /** Volts of a flat line (nothing but the scope's own noise): then no height and no frequency. */
  flat?: number;
  /** Hz; none when no steady wave of two periods or more is on the screen. */
  frequency?: number;
}

/** That a channel was cut off, and how much of it; how to draw it is on its trace in `plot` (`cut`). */
export interface LabCut {
  channel: number;
  /** How much of the whole trace was cut off, 0 to 1. */
  share: number;
}

export interface LabSharedFrame {
  /** Counts up; ask for the one after it. */
  n: number;
  at: string;
  /** Thinned for the screen: the lowest and highest point of each step stay. */
  plot: PlotData;
  settings: LabScopeSettings;
  measured: LabMeasured[];
  /** The channels that were cut off, if any. */
  cut?: LabCut[];
}

/** One question or setting for the tab that shares, over the event `labAsk`. */
export interface LabAsk {
  share: string;
  ask: number;
  /** "write": no answer comes; "text", "bytes": one answer; "alive": only whether the tab is there. */
  kind: "write" | "text" | "bytes" | "alive";
  cmd: string;
  timeoutMs: number;
  /** With a setting: who changes it. The tab passes it only for people on its own list. */
  who?: LabAsker;
}

export interface LabSharedMethods {
  "lab.shared.list": { params: Record<string, never>; result: LabShared[] };
  /** Share the instrument this connection holds (a person's own page). Resolves once the server's driver knows it. */
  "lab.shared.start": { params: Record<string, never>; result: LabShared };
  /** The answer to a `labAsk`, from the connection that was asked. */
  "lab.shared.answer": { params: { share: string; ask: number; text?: string; bytes?: string; error?: string }; result: null };
  /** From the connection that shares: who sees it and who may change settings, from now on. The answer is what holds. */
  "lab.shared.access": { params: { id: string; access: LabWhoMay }; result: LabWhoMay };
  /** For the connection that shares: the other people here, to choose from. */
  "lab.shared.people": { params: { id: string }; result: LabPerson[] };
  /** From the connection that shares. `why`: a sentence for those who watch. */
  "lab.shared.stop": { params: { id: string; why?: "stopped" | "unplugged" | "no answer" }; result: null };
  /** The newest trace after `after`, read at most twice a second however many watch, and only when somebody asks. */
  "lab.shared.frame": { params: { id: string; after?: number }; result: LabSharedFrame };
  "lab.shared.settings": { params: { id: string }; result: LabScopeSettings };
  /** Change settings: the person who shares, or others who may edit whom the sharer chose, and the AI of each of them. */
  "lab.shared.setup": {
    /** `fit`: a step of the Fit begun with `token`. With `was`, nothing is changed when the scope has other settings than these by now. */
    params: { id: string; settings: LabScopeSettings; fit?: { token: string; was?: LabScopeSettings } };
    result: { settings: LabScopeSettings; /** Frames after this one were read with them. */ n: number; /** Somebody changed them meanwhile, so nothing was done. */ changed?: LabChanged };
  };
  /** Begin (`on`) or end fitting the scope to its signal: one at a time for each instrument. The settings now, and with `was`, whether somebody changed them. */
  "lab.shared.fit": { params: { id: string; token: string; on: boolean; was?: LabScopeSettings }; result: { settings: LabScopeSettings; changed?: LabChanged } };
  /** Read a full trace and keep it as a CSV in `lab/captures/shared/` (in a folder of whoever keeps it, unless everybody sees the scope), with whose scope it was and its settings. */
  "lab.shared.capture": { params: { id: string }; result: { path: string; plot: PlotData; measured: LabMeasured[]; text: string } };
}
