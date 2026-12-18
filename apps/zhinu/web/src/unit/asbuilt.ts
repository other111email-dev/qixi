/**
 * The unit whose as-built layer is drawn (D0119), shared by the chat's
 * `/unit` command, the unit chip / scanner, the schematic and the board view.
 * Selecting a unit (`/unit SN`, a scan, "which units have this bodge?") fetches its
 * rework in effect placed on the design; the views draw it as an overlay
 * group. Nothing here changes the design: rework is the unit's data.
 */
import type { AsBuiltMark, SessionClient, UnitType } from "@zhinu/core";
import { runInChat } from "../chat-queue.ts";

export interface UnknownScan {
  serial: string;
  raw: string;
}

class AsBuiltStore {
  serial: string | undefined;
  /** The overlay's toggle (the unit stays selected when hidden). */
  show = true;
  marks: AsBuiltMark[] = [];
  /** The design the marks were placed on, and a warning when it isn't the unit's. */
  design = "";
  note: string | undefined;
  /** The mark in the log the person pointed at (legend row or board marker). */
  focus: string | undefined;
  /** A scan named a serial that has no record: offered for creation. */
  unknown: UnknownScan | undefined;
  /** Bumped when a scan or a click wants the unit's record shown: the chat answers `/unit SN` (D0148). */
  opened = 0;
  private client?: SessionClient;
  private off?: () => void;
  private subs = new Set<() => void>();

  subscribe(f: () => void) {
    this.subs.add(f);
    return () => void this.subs.delete(f);
  }
  private set(p: Partial<Omit<AsBuiltStore, "subscribe" | "attach" | "select" | "scan" | "create" | "refresh" | "toggle" | "pointAt" | "set">>) {
    const before = this.opened;
    Object.assign(this, p);
    // Someone wants the unit's record shown: the chat opens and answers `/unit SN` from its files (D0148, no
    // Units window). An unknown serial gets the same answer, which offers to create it.
    const shown = this.unknown?.serial ?? this.serial;
    if (this.opened !== before && shown && typeof window !== "undefined") runInChat(`/unit ${shown}`);
    for (const f of this.subs) f();
  }

  attach(client: SessionClient | undefined) {
    if (client === this.client) return;
    this.off?.();
    this.client = client;
    if (client) this.off = client.on("units", () => void this.refresh());
  }

  /** Select a unit (undefined: none). */
  select(serial: string | undefined, opts: { open?: boolean } = {}) {
    if (serial === this.serial && !opts.open) return;
    this.set({ serial, marks: serial === this.serial ? this.marks : [], note: undefined, focus: undefined, unknown: undefined, ...(opts.open ? { opened: this.opened + 1 } : {}) });
    void this.refresh();
  }

  async refresh() {
    const serial = this.serial;
    if (!serial || !this.client) return;
    try {
      const r = await this.client.call("units.asBuilt", { serial });
      if (this.serial === serial) this.set({ marks: r.marks, design: r.design, note: r.designMismatch });
    } catch (e) {
      if (this.serial === serial) this.set({ marks: [], note: (e as Error).message });
    }
  }

  toggle(show = !this.show) {
    this.set({ show });
  }

  /** A mark was clicked: show its entry in the unit's log. */
  pointAt(id: string | undefined, open = true) {
    this.set({ focus: id, ...(open && id ? { opened: this.opened + 1 } : {}) });
  }

  /**
   * A scanned traveler: find its unit, select it, show its record. Quiet when the text isn't a unit (D0070's
   * context scan has already run); a serial that looks like this workspace's is offered for creation.
   * `explicit`: a person typed it into a unit field, so say when nothing was found.
   */
  async scan(raw: string, explicit = false) {
    if (!this.client) return;
    const toast = (detail: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail }));
    try {
      const r = await this.client.call("units.scan", { raw, ...(explicit ? { explicit } : {}) });
      if (r.resolution.found) this.select(r.resolution.serial, { open: true });
      else if (r.resolution.creatable && r.resolution.serial) this.set({ unknown: { serial: r.resolution.serial, raw }, opened: this.opened + 1 });
      else if (explicit) toast(r.message);
    } catch (e) {
      // No workspace on this server, or nothing usable: the scan still set the unit context (D0070).
      if (explicit) toast((e as Error).message);
    }
  }

  /** Create the unknown scanned unit from the open design. */
  async create(type: UnitType) {
    const u = this.unknown;
    if (!u || !this.client) return;
    try {
      const r = await this.client.call("units.create", { type, serial: u.serial });
      window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: r.message }));
      this.set({ unknown: undefined });
      this.select(r.serial, { open: true });
    } catch (e) {
      window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: (e as Error).message }));
    }
  }
}

export const asBuiltStore = new AsBuiltStore();
