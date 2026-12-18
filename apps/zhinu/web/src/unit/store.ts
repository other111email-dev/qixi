/**
 * The current unit in this page (D0070), shared by the chip, the panel and
 * the wedge listener. Live: the session server runs the adapters and pushes
 * "unit" events (the chat agent gets the same context). Offline (the phone
 * app, no server): only what the barcode itself says, parsed in the page.
 */
import { mergeContext, parseScan, type SessionClient, type Symbology, type UnitContext, type UnitCorrection } from "@zhinu/core";
import { asBuiltStore } from "./asbuilt.ts";
import { installWedge } from "./scanner.ts";

type Via = "wedge" | "camera" | "typed";

class UnitStore {
  ctx: UnitContext | null = null;
  error: string | undefined;
  busy = false;
  /** Bumped on every scan, so the chip can flash. */
  scans = 0;
  private client?: SessionClient;
  /** Offline: the person's corrections to the current unit. */
  private local: UnitCorrection[] = [];
  private off?: () => void;
  private subs = new Set<() => void>();

  subscribe(f: () => void) {
    this.subs.add(f);
    return () => void this.subs.delete(f);
  }

  private set(p: Partial<Pick<UnitStore, "ctx" | "error" | "busy" | "scans">>) {
    Object.assign(this, p);
    for (const f of this.subs) f();
  }

  attach(client: SessionClient | undefined) {
    asBuiltStore.attach(client);
    if (client === this.client) return;
    this.off?.();
    this.client = client;
    if (!client) return;
    this.off = client.on("unit", (ctx) => this.set({ ctx }));
    client.call("unit.get", {}).then((ctx) => ctx && this.set({ ctx }), () => undefined);
  }

  async scan(raw: string, via: Via, symbology?: Symbology) {
    const text = raw.trim();
    if (!text) return;
    this.set({ busy: true, error: undefined });
    try {
      if (this.client) this.set({ ctx: await this.client.call("unit.scan", { raw: text, via, ...(symbology ? { symbology } : {}) }) });
      else {
        const at = new Date().toISOString();
        const p = parseScan(text, at);
        const ctx = mergeContext({ raw: text, at, via, ...(symbology ? { symbology } : {}) }, p.id, p.patch ? [p.patch] : []);
        this.local = [];
        ctx.warnings.push("Offline: only what the barcode says (lookups run on the Qixi server).");
        this.set({ ctx });
      }
      this.set({ scans: this.scans + 1 });
      // The traveler names a unit record? Show its as-built overlay and open its log (D0119).
      if (this.client) void asBuiltStore.scan(text);
    } catch (e) {
      this.set({ error: (e as Error).message });
    } finally {
      this.set({ busy: false });
    }
  }

  async correct(patch: UnitCorrection) {
    if (!this.client) {
      if (!this.ctx) return;
      // Offline: merge the correction in the page.
      const prev = this.ctx;
      const at = new Date().toISOString();
      this.local.push(patch);
      const p = parseScan(prev.scanned.raw, prev.scanned.at);
      const ctx = mergeContext(prev.scanned, p.id, [...this.local.map((c) => ({ ...c, source: { adapter: "manual", origin: "human" as const, at } })), ...(p.patch ? [p.patch] : [])]);
      this.set({ ctx: { ...ctx, warnings: prev.warnings } });
      return;
    }
    try {
      this.set({ ctx: await this.client.call("unit.correct", { patch }), error: undefined });
    } catch (e) {
      this.set({ error: (e as Error).message });
    }
  }

  async setProfile(profile: { level?: string; preferences?: Record<string, string> }) {
    if (!this.client) return;
    try {
      await this.client.call("unit.profile.set", { profile });
    } catch (e) {
      this.set({ error: (e as Error).message });
    }
  }

  async clear() {
    if (this.client) await this.client.call("unit.clear", {}).catch(() => undefined);
    this.set({ ctx: null, error: undefined });
  }
}

export const unitStore = new UnitStore();

// Scanners work anywhere in the app, from the start (installed before any hotkey listener).
if (typeof window !== "undefined") installWedge(window, (text) => void unitStore.scan(text, "wedge"));
