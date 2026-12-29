/**
 * Session methods for the resistance, inductance and capacitance of the layout's copper (D0535), the "parasitics"
 * add-on; packages/server/src/parasitics.ts. Kept per net in the layout view's `derived/parasitics/nets.json`
 * (worked out from the layout, so rebuildable), each with who asked, when, what was assumed and what worked it out.
 */
import type { NetParasitics, SideBySide } from "@zhinu/board/parasitics";

/** A program Zhinü looked for: its version when it is there. */
export interface ParasiticsPrograms { fasterhenry?: string; fastercap?: string }

export interface ParasiticsNet {
  /** The net's name on the layout. */
  net: string;
  /** Undefined: never worked out. */
  result?: NetParasitics;
  /** The copper on or near the net has changed since. */
  outOfDate?: boolean;
  /** The pours are older than the layout: what to do, in words. */
  pours?: string;
  /** What was kept can't be read, in words. */
  damaged?: string;
  /** Being worked out now. */
  running?: boolean;
  /** What is being worked out now and how long that still takes, in words. */
  now?: string;
  /** Why there will be no capacitance, known without working anything out, in words. */
  noCapacitance?: string;
  /** Why it can't be, in words (no layout, no copper of this net on it). */
  cannot?: string;
  programs: ParasiticsPrograms;
  /** How to get what isn't on this computer, in words. */
  missing?: string;
  /** What the numbers don't cover, a sentence each. */
  limits: string[];
}

export interface ParasiticsMethods {
  /** What is known of one net; works nothing out. */
  "parasitics.net": { params: { net: string }; result: ParasiticsNet };
  /** Every net worked out so far, and the layout's nets. */
  "parasitics.list": { params: Record<string, never>; result: { nets: string[]; results: { net: string; outOfDate: boolean }[] } };
  /**
   * Work nets out (all of the layout's when none are named), one after another, each a job that can be stopped.
   * `er`: the dielectric constant where the technology doesn't say one.
   */
  "parasitics.run": { params: { nets?: string[]; er?: number }; result: { done: string[]; failed: { net: string; why: string }[] } };
  /** Where two nets run nearest each other on the layout. */
  "parasitics.beside": { params: { net: string; other: string }; result: SideBySide & { net: string; other: string } };
}

export interface ParasiticsEvents {
  /** Something was worked out, or started or stopped being: windows read `parasitics.net` again. */
  parasitics: { designId: string };
}
